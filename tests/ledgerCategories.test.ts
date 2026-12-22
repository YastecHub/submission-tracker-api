import test from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { normalizeCategory, summarizeCategories } from '../src/modules/transactions/domain/ledgerCategories';
import { TransactionService } from '../src/modules/transactions/application/transactionService';
import { PaymentEventService } from '../src/modules/paymentEvents/application/paymentEventService';

const money = (n: number) => new Prisma.Decimal(n);
const today = () => new Date().toISOString();

/** The ledger in memory. */
function setup(entries: Array<{ id: string; type: 'credit' | 'debit'; amount: number; category: string | null }>) {
  const rows: any[] = entries.map((entry) => ({ description: 'Old', isDeleted: false, receiptId: null, proofPublicId: null, ...entry, amount: money(entry.amount) }));
  const same = (a: string | null, b: string | null) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
  const repo = {
    findById: async (id: string) => rows.find((row) => row.id === id) ?? null,
    categoryName: async (name: string) => rows.find((row) => same(row.category, name))?.category ?? name,
    categoryBalance: async (name: string, excludeId?: string) => rows
      .filter((row) => !row.isDeleted && same(row.category, name) && row.id !== excludeId)
      .reduce((sum, row) => (row.type === 'credit' ? sum.plus(row.amount) : sum.minus(row.amount)), money(0)),
    oneAtATime: async (work: (db: any) => Promise<unknown>) => work(undefined),
    create: async (data: any) => { const row = { id: `t${rows.length}`, isDeleted: false, receiptId: null, ...data }; rows.push(row); return row; },
    update: async (id: string, data: any) => Object.assign(rows.find((row) => row.id === id), data),
  };
  return { rows, service: new TransactionService(repo as any) };
}

const start = () => setup([
  { id: 'dues', type: 'credit', amount: 10_000, category: 'Dues' },
  { id: 'picnic', type: 'credit', amount: 3_000, category: 'Picnic' },
  { id: 'old', type: 'debit', amount: 500, category: 'Printing' },
]);

test('category names are tidied, and bad ones refused', () => {
  assert.equal(normalizeCategory('  PCH   manual '), 'PCH manual');
  assert.equal(normalizeCategory(''), null);
  assert.throws(() => normalizeCategory('x'.repeat(51)), /too long/);
  assert.throws(() => normalizeCategory('100%'), /only have letters/);
  assert.throws(() => normalizeCategory('uncategorised'), /Choose a category/);
});

test('summary: one line per category, capitals merged, empty payment categories shown, and it adds up', () => {
  const summary = summarizeCategories([
    { category: 'Dues', type: 'credit', _sum: { amount: money(10_000) } },
    { category: 'dues', type: 'debit', _sum: { amount: money(2_500) } },
    { category: null, type: 'debit', _sum: { amount: money(100) } },
  ], ['Dues', 'Picnic']);
  assert.deepEqual(summary, [
    { name: 'Dues', moneyIn: '10000', moneyOut: '2500', balance: '7500' },
    { name: 'Picnic', moneyIn: '0', moneyOut: '0', balance: '0' },
    { name: 'Uncategorised', moneyIn: '0', moneyOut: '100', balance: '-100' },
  ]);
});

test('money out comes from the chosen category and never more than it holds', async () => {
  const { service, rows } = start();
  const take = (amount: string, category?: string) => service.create({ type: 'debit', amount, category, description: 'Drinks', occurredAt: today() }, undefined, 'u1');
  await assert.rejects(take('3001', 'Picnic'), /Picnic only has ₦3,000 left, so ₦3,001 can't be taken from it/);
  await assert.rejects(take('100'), /Choose the category to take the money from/);
  await assert.rejects(take('100', 'Nothing here'), /no money left in Nothing here/);
  assert.equal(rows.length, 3);
  const saved = await take('3000', 'picnic');
  assert.equal(saved.category, 'Picnic');
  await assert.rejects(take('1', 'Picnic'), /no money left in Picnic/);
  await take('10000', 'Dues');
});

test('editing money out counts its own amount as available, and old entries can still be corrected', async () => {
  const { service } = start();
  const spent = await service.create({ type: 'debit', amount: '2000', category: 'Picnic', description: 'Rice', occurredAt: today() }, undefined, 'u1');
  await service.update(spent.id, { amount: '3000' }, undefined);
  await assert.rejects(service.update(spent.id, { amount: '3000.01' }, undefined), /only has ₦3,000/);
  await assert.rejects(service.update(spent.id, { category: '' }, undefined), /Choose a category/);
  await service.update(spent.id, { category: 'Dues' }, undefined);
  // "Printing" never had money in; its wording can change, and it can be moved to where the money came from.
  await service.update('old', { type: 'debit', amount: '500', category: 'Printing', description: 'Printing notes' }, undefined);
  const moved = await service.update('old', { category: 'Dues' }, undefined);
  assert.equal(moved.category, 'Dues');
});

test('payments: a new one gets its category, and editing uses the spelling already in the ledger', async () => {
  const event: any = { id: 'e1', slug: 's', title: 'Picnic', description: null, amount: money(5), category: 'Dues', hasTickets: false };
  const saved: any[] = [];
  const repo = { findManageableById: async () => event, update: async (_id: string, data: any) => { saved.push(data); return { ...event, ...data }; } };
  const pushes: unknown[] = [];
  const service = new PaymentEventService(repo as any, { broadcastToStudents: async (message: any) => { pushes.push(message); return 1; } }, { categoryName: async (name) => (name.toLowerCase() === 'picnic' ? 'Picnic' : name) });
  await service.update('e1', { category: 'PICNIC' });
  assert.deepEqual(saved, [{ category: 'Picnic' }]);
  assert.equal(pushes.length, 0, 'students are not notified');
  await assert.rejects(service.update('e1', { category: ' ' }), /Choose a category/);
});
