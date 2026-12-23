import test from 'node:test';
import assert from 'node:assert/strict';
import { PaymentReceiptService } from '../src/modules/paymentReceipts/application/paymentReceiptService';

const rep = { id: 'u1', name: 'Rep', email: 'cr@x.test', role: 'cr' as const };
const ID = '70361dcb-1111-4222-8333-444455556666';

function setup() {
  const ticket: any = { id: ID, status: 'confirmed', isClaimed: false, fullName: 'A', matricNumber: '1', event: { hasTickets: true } };
  const repo = {
    // Like the database: the full id must match exactly, hyphens included.
    findTicketById: async (id: string) => (id === ID ? { ...ticket } : null),
    findTicketByShortCode: async (code: string) => (ID.startsWith(code.toLowerCase()) ? { ...ticket } : null),
    claim: async (_id: string, claimedBy: string) => { Object.assign(ticket, { isClaimed: true, claimedBy, claimedAt: new Date() }); return { count: 1 }; },
    findById: async () => ({ ...ticket }),
  };
  return new PaymentReceiptService(repo as any);
}

test('scanning the ticket QR (the full receipt id) collects the ticket, once', async () => {
  const service = setup();
  assert.equal((await service.claim(ID, rep)).alreadyClaimed, false);
  assert.equal((await service.claim(` ${ID.toUpperCase()} `, rep)).alreadyClaimed, true);
});

test('the typed claim code still works, and unknown codes are refused', async () => {
  assert.equal((await setup().claim('7036-1DCB', rep)).alreadyClaimed, false);
  assert.equal((await setup().claim('70361dcb', rep)).alreadyClaimed, false);
  await assert.rejects(setup().claim('ffff-ffff', rep), /Ticket not found/);
  await assert.rejects(setup().claim('70361dcb-0000-4222-8333-444455556666', rep), /Ticket not found/);
});
