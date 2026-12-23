import test from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { summarizePayments } from '../src/modules/transactions/domain/ledgerPayments';
import { TransactionService } from '../src/modules/transactions/application/transactionService';

const money = (n: number) => new Prisma.Decimal(n);
const today = () => new Date().toISOString();
const PAYMENTS = [{ id: 'pch', title: 'PCH manual' }, { id: 'picnic', title: 'Picnic' }];

/** The ledger in memory. `from` is the payment an entry belongs to (null: other money). */
function setup(entries: Array<{ id: string; type: 'credit' | 'debit'; amount: number; from: string | null }>) {
  const rows: any[] = entries.map(({ from, ...entry }) => ({ description: 'Old', isDeleted: false, receiptId: null, proofPublicId: null, category: null, paymentEventId: from, ...entry, amount: money(entry.amount) }));
  const full = (row: any) => ({ ...row, paymentEvent: PAYMENTS.find((payment) => payment.id === row.paymentEventId) ?? null });
  const repo = {
    findById: async (id: string) => rows.find((row) => row.id === id) ?? null,
    findPayment: async (id: string) => PAYMENTS.find((payment) => payment.id === id) ?? null,
    paymentBalance: async (id: string, excludeId?: string) => rows
      .filter((row) => !row.isDeleted && (row.paymentEventId ?? 'other') === id && row.id !== excludeId)
      .reduce((sum, row) => (row.type === 'credit' ? sum.plus(row.amount) : sum.minus(row.amount)), money(0)),
    oneAtATime: async (work: (db: any) => Promise<unknown>) => work(undefined),
    create: async (data: any) => { const row = { id: `t${rows.length}`, isDeleted: false, receiptId: null, ...data }; rows.push(row); return full(row); },
    update: async (id: string, data: any) => full(Object.assign(rows.find((row) => row.id === id), data)),
  };
  return { rows, service: new TransactionService(repo as any) };
}

const start = () => setup([
  { id: 'a', type: 'credit', amount: 10_000, from: 'pch' },
  { id: 'b', type: 'credit', amount: 3_000, from: 'picnic' },
  { id: 'old', type: 'debit', amount: 500, from: null },
]);

test('summary: one line per payment, payments with no money yet included, and it adds up', () => {
  const summary = summarizePayments([
    { eventId: 'pch', type: 'credit', amount: money(10_000), entries: 5 },
    { eventId: 'pch', type: 'debit', amount: money(2_500), entries: 1 },
    { eventId: null, type: 'debit', amount: money(100), entries: 1 },
  ], PAYMENTS);
  assert.deepEqual(summary, [
    { id: 'pch', title: 'PCH manual', moneyIn: '10000', moneyOut: '2500', balance: '7500', entries: 6 },
    { id: 'picnic', title: 'Picnic', moneyIn: '0', moneyOut: '0', balance: '0', entries: 0 },
    { id: 'other', title: 'Other money', moneyIn: '0', moneyOut: '100', balance: '-100', entries: 1 },
  ]);
  assert.equal(summarizePayments([], PAYMENTS).length, 2, 'other money only shows when there is some');
});

test('money out comes from the chosen payment, never more than it has left, and says which one', async () => {
  const { service, rows } = start();
  const take = (amount: string, payment?: string) => service.create({ type: 'debit', amount, payment, description: 'Drinks', occurredAt: today() }, undefined, 'u1');
  await assert.rejects(take('3001', 'picnic'), /Picnic only has ₦3,000 left, so ₦3,001 can't be taken from it/);
  await assert.rejects(take('100'), /Choose the payment to take the money from/);
  await assert.rejects(take('100', 'gone'), /no longer exists/);
  await assert.rejects(take('100', 'other'), /no money left in Other money/);
  assert.equal(rows.length, 3);
  const saved = await take('3000', 'picnic');
  assert.equal(saved.paymentEventId, 'picnic');
  assert.equal(saved.paymentEventTitle, 'Picnic');
  await assert.rejects(take('1', 'picnic'), /no money left in Picnic/);
  await take('10000', 'pch');
});

test('editing money out counts its own amount, and old withdrawals can be linked to a payment', async () => {
  const { service } = start();
  const spent = await service.create({ type: 'debit', amount: '2000', payment: 'picnic', description: 'Rice', occurredAt: today() }, undefined, 'u1');
  await service.update(spent.id, { amount: '3000' }, undefined);
  await assert.rejects(service.update(spent.id, { amount: '3000.01' }, undefined), /only has ₦3,000/);
  await assert.rejects(service.update(spent.id, { payment: '' }, undefined), /Choose a payment/);
  await service.update('old', { type: 'debit', amount: '500', payment: 'other', description: 'Printing notes' }, undefined);
  const linked = await service.update('old', { payment: 'pch' }, undefined);
  assert.equal(linked.paymentEventTitle, 'PCH manual');
});
