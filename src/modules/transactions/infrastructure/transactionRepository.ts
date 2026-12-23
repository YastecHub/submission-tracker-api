import { Prisma } from '@prisma/client';
import prisma from '../../../lib/prisma';
import { OTHER_MONEY, type PaymentTotalRow } from '../domain/ledgerPayments';

export type TransactionWithRelations = Prisma.TransactionGetPayload<{
  include: {
    recorder: { select: { name: true; role: true } };
    receipt: { include: { event: { select: { id: true; slug: true; title: true } } } };
    paymentEvent: { select: { id: true; slug: true; title: true } };
  };
}>;

/** Entries that belong to one payment (or to none of them, for "other"). */
export function belongsToPayment(id: string): Prisma.TransactionWhereInput {
  return id === OTHER_MONEY
    ? { receiptId: null, paymentEventId: null }
    : { OR: [{ receipt: { is: { eventId: id } } }, { receiptId: null, paymentEventId: id }] };
}

export class TransactionRepository {
  findPage(where: Prisma.TransactionWhereInput, skip: number, take: number) {
    return prisma.transaction.findMany({
      where,
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
      skip,
      take,
      include: { recorder: { select: { name: true, role: true } }, receipt: { include: { event: { select: { id: true, slug: true, title: true } } } }, paymentEvent: { select: { id: true, slug: true, title: true } } },
    });
  }

  aggregateCredits(where: Prisma.TransactionWhereInput) {
    return prisma.transaction.aggregate({ _sum: { amount: true }, where: { ...where, type: 'credit' } });
  }

  aggregateDebits(where: Prisma.TransactionWhereInput) {
    return prisma.transaction.aggregate({ _sum: { amount: true }, where: { ...where, type: 'debit' } });
  }

  count(where: Prisma.TransactionWhereInput) {
    return prisma.transaction.count({ where });
  }

  findSubmissionNameByMatric(matricNumber: string) {
    return prisma.submission.findFirst({ where: { matricNumber }, select: { fullName: true }, orderBy: { submittedAt: 'desc' } });
  }

  findReceiptNameByMatric(matricNumber: string) {
    return prisma.paymentReceipt.findFirst({ where: { matricNumber }, select: { fullName: true }, orderBy: { submittedAt: 'desc' } });
  }

  create(data: Prisma.TransactionUncheckedCreateInput, db: Prisma.TransactionClient = prisma) {
    return db.transaction.create({
      data,
      include: { recorder: { select: { name: true, role: true } }, receipt: { include: { event: { select: { id: true, slug: true, title: true } } } }, paymentEvent: { select: { id: true, slug: true, title: true } } },
    });
  }

  findById(id: string) {
    return prisma.transaction.findUnique({ where: { id } });
  }

  update(id: string, data: Prisma.TransactionUncheckedUpdateInput, db: Prisma.TransactionClient = prisma) {
    return db.transaction.update({
      where: { id },
      data,
      include: { recorder: { select: { name: true, role: true } }, receipt: { include: { event: { select: { id: true, slug: true, title: true } } } }, paymentEvent: { select: { id: true, slug: true, title: true } } },
    });
  }

  /** Money in and out per payment, over the whole ledger. */
  paymentTotals(): Promise<PaymentTotalRow[]> {
    return prisma.$queryRaw<PaymentTotalRow[]>`
      SELECT CASE WHEN entry."receiptId" IS NULL THEN entry."paymentEventId" ELSE receipt."eventId" END AS "eventId",
             entry."type"::text AS "type", SUM(entry."amount") AS "amount", COUNT(*)::int AS "entries"
      FROM "Transaction" AS entry
      LEFT JOIN "PaymentReceipt" AS receipt ON receipt."id" = entry."receiptId"
      WHERE entry."isDeleted" = false
      GROUP BY 1, 2`;
  }

  /** Payments to list, newest first: the active ones, plus deleted ones that still have money recorded. */
  ledgerPayments(withMoney: string[]) {
    return prisma.paymentEvent.findMany({
      where: { OR: [{ isDeleted: false }, { id: { in: withMoney } }] },
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true },
    });
  }

  findPayment(id: string) {
    return prisma.paymentEvent.findUnique({ where: { id }, select: { id: true, title: true } });
  }

  /** What is left in a payment, leaving out one entry (the one being edited). */
  async paymentBalance(id: string, excludeId?: string, db: Prisma.TransactionClient = prisma): Promise<Prisma.Decimal> {
    const where: Prisma.TransactionWhereInput = { isDeleted: false, ...belongsToPayment(id), ...(excludeId ? { id: { not: excludeId } } : {}) };
    const moneyIn = await db.transaction.aggregate({ _sum: { amount: true }, where: { ...where, type: 'credit' } });
    const moneyOut = await db.transaction.aggregate({ _sum: { amount: true }, where: { ...where, type: 'debit' } });
    return (moneyIn._sum.amount ?? new Prisma.Decimal(0)).minus(moneyOut._sum.amount ?? 0);
  }

  /** Runs money-out writes one at a time, so two reps can't both spend the last of a payment. */
  oneAtATime<T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ledger-money-out'))`;
      return work(tx);
    }, { maxWait: 10_000, timeout: 20_000 });
  }

  softDelete(id: string) {
    return prisma.transaction.update({ where: { id }, data: { isDeleted: true } });
  }
}

export const transactionRepository = new TransactionRepository();
