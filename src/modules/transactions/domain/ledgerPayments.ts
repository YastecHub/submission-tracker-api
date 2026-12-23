import { Prisma, type TransactionType } from '@prisma/client';

/**
 * Class money is kept per payment: confirmed receipts add to their payment, and money out is
 * taken from one payment, never more than it has left. Money that belongs to no payment is
 * "Other money".
 */
export const OTHER_MONEY = 'other';
export const OTHER_MONEY_TITLE = 'Other money';

export interface PaymentTotalRow {
  eventId: string | null;
  type: TransactionType;
  amount: Prisma.Decimal | string | number;
  entries: number;
}

export interface LedgerPayment {
  /** The payment's id, or "other". */
  id: string;
  title: string;
  moneyIn: string;
  moneyOut: string;
  balance: string;
  entries: number;
}

/** One line per payment (in the order given), with what came in, went out and is left. */
export function summarizePayments(rows: PaymentTotalRow[], payments: Array<{ id: string; title: string }>): LedgerPayment[] {
  const line = (id: string, title: string): LedgerPayment => {
    const mine = rows.filter((row) => (row.eventId ?? OTHER_MONEY) === id);
    const sum = (type: TransactionType) => mine.filter((row) => row.type === type).reduce((total, row) => total.plus(row.amount), new Prisma.Decimal(0));
    const moneyIn = sum('credit');
    const moneyOut = sum('debit');
    return {
      id, title, moneyIn: moneyIn.toString(), moneyOut: moneyOut.toString(), balance: moneyIn.minus(moneyOut).toString(),
      entries: mine.reduce((total, row) => total + row.entries, 0),
    };
  };
  const lines = payments.map((payment) => line(payment.id, payment.title));
  return rows.some((row) => row.eventId === null) ? [...lines, line(OTHER_MONEY, OTHER_MONEY_TITLE)] : lines;
}
