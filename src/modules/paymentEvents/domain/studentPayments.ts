import { PICNIC_LEGACY_EVENT_ID, PICNIC_PAYMENT_EVENT_ID } from './picnic';

/** What a student sees for one payment: open ones to pay, and the ones they already sent. */
export type StudentPaymentStatus = 'to_pay' | 'pending' | 'confirmed' | 'rejected';

export interface StudentPaymentEventRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  amount: { toString(): string } | string;
  deadline: Date;
  hasTickets: boolean;
  isClosed: boolean;
}

export interface StudentReceiptRow {
  id: string;
  eventId: string;
  status: 'pending' | 'confirmed' | 'rejected';
  note: string | null;
  submittedAt: Date;
  event: StudentPaymentEventRow;
}

export interface StudentPayment {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  amount: string;
  deadline: string;
  hasTickets: boolean;
  isOpen: boolean;
  status: StudentPaymentStatus;
  receipt: { id: string; status: StudentReceiptRow['status']; note: string | null; submittedAt: string } | null;
}

const PAST_LIMIT = 20;

export function isOpenForPayment(event: Pick<StudentPaymentEventRow, 'isClosed' | 'deadline'>, now: Date) {
  return !event.isClosed && event.deadline.getTime() > now.getTime();
}

function toPayment(event: StudentPaymentEventRow, receipt: StudentReceiptRow | undefined, now: Date): StudentPayment {
  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    description: event.description,
    amount: event.amount.toString(),
    deadline: event.deadline.toISOString(),
    hasTickets: event.hasTickets,
    isOpen: isOpenForPayment(event, now),
    status: receipt ? receipt.status : 'to_pay',
    receipt: receipt ? { id: receipt.id, status: receipt.status, note: receipt.note, submittedAt: receipt.submittedAt.toISOString() } : null,
  };
}

/**
 * Open payments first (the ones still to pay, soonest deadline first), then the student's
 * own receipts for payments that have closed, newest first.
 */
export function studentPayments(openEvents: StudentPaymentEventRow[], myReceipts: StudentReceiptRow[], now: Date) {
  const byEvent = new Map<string, StudentReceiptRow>();
  for (const receipt of myReceipts) if (!byEvent.has(receipt.eventId)) byEvent.set(receipt.eventId, receipt);
  // The picnic was moved to a new payment; a confirmed payment on the old one still counts.
  const legacyPicnic = byEvent.get(PICNIC_LEGACY_EVENT_ID);
  if (!byEvent.has(PICNIC_PAYMENT_EVENT_ID) && legacyPicnic?.status === 'confirmed') byEvent.set(PICNIC_PAYMENT_EVENT_ID, legacyPicnic);

  const open = openEvents
    .filter((event) => isOpenForPayment(event, now))
    .map((event) => toPayment(event, byEvent.get(event.id), now))
    .sort((a, b) => Number(a.status !== 'to_pay') - Number(b.status !== 'to_pay') || a.deadline.localeCompare(b.deadline));
  const openIds = new Set(open.map((payment) => payment.id));
  const past = myReceipts
    .filter((receipt) => !openIds.has(receipt.eventId) && !(receipt.eventId === PICNIC_LEGACY_EVENT_ID && openIds.has(PICNIC_PAYMENT_EVENT_ID)))
    .slice(0, PAST_LIMIT)
    .map((receipt) => toPayment(receipt.event, receipt, now));
  return { payments: [...open, ...past], toPayCount: open.filter((payment) => payment.status === 'to_pay').length };
}
