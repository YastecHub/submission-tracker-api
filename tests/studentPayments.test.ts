import test from 'node:test';
import assert from 'node:assert/strict';
import { studentPayments } from '../src/modules/paymentEvents/domain/studentPayments';
import { PICNIC_LEGACY_EVENT_ID, PICNIC_PAYMENT_EVENT_ID } from '../src/modules/paymentEvents/domain/picnic';
import { PaymentEventService } from '../src/modules/paymentEvents/application/paymentEventService';

const now = new Date('2026-11-04T12:00:00Z');
const day = 86_400_000;
const event = (id: string, inDays: number, extra: Record<string, unknown> = {}) => ({
  id, slug: `${id}-slug`, title: `Payment ${id}`, description: null, amount: '2000.00',
  deadline: new Date(now.getTime() + inDays * day), hasTickets: false, isClosed: false, ...extra,
});
const receipt = (eventId: string, status: 'pending' | 'confirmed' | 'rejected', ev = event(eventId, -10), note: string | null = null) => ({
  id: `r-${eventId}`, eventId, status, note, submittedAt: new Date(now.getTime() - day), event: ev,
});

test('open payments to pay come first (soonest deadline first), then sent ones, then past receipts', () => {
  const open = [event('a', 5), event('b', 1), event('c', 3)];
  const mine = [receipt('c', 'pending', open[2]), receipt('old', 'confirmed')];
  const result = studentPayments(open, mine, now);
  assert.deepEqual(result.payments.map((p) => [p.id, p.status, p.isOpen]), [
    ['b', 'to_pay', true], ['a', 'to_pay', true], ['c', 'pending', true], ['old', 'confirmed', false],
  ]);
  assert.equal(result.toPayCount, 2);
  assert.equal(result.payments[0].amount, '2000.00');
});

test('closed or past-deadline payments are not offered, a rejection keeps its note', () => {
  const result = studentPayments(
    [event('closed', 5, { isClosed: true }), event('late', -1), event('x', 2)],
    [receipt('x', 'rejected', event('x', 2), 'Amount was ₦1,500')],
    now,
  );
  assert.deepEqual(result.payments.map((p) => p.id), ['x']);
  assert.equal(result.payments[0].status, 'rejected');
  assert.equal(result.payments[0].receipt?.note, 'Amount was ₦1,500');
  assert.equal(result.toPayCount, 0);
});

test('a confirmed payment on the old picnic event counts for the new one', () => {
  const result = studentPayments([event(PICNIC_PAYMENT_EVENT_ID, 3)], [receipt(PICNIC_LEGACY_EVENT_ID, 'confirmed')], now);
  assert.deepEqual(result.payments.map((p) => [p.id, p.status]), [[PICNIC_PAYMENT_EVENT_ID, 'confirmed']]);
});

test('service looks up the student by upper-case matric number', async () => {
  let asked = '';
  const repo = { openForStudents: async () => [event('a', 2)], receiptsForStudent: async (m: string) => { asked = m; return []; } };
  const service = new PaymentEventService(repo as never, { broadcastToStudents: async () => undefined } as never);
  const result = await service.forStudent({ matricNumber: ' 251106026a ' }, now);
  assert.equal(asked, '251106026A');
  assert.equal(result.toPayCount, 1);
});
