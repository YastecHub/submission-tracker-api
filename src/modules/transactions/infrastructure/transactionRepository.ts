import { Prisma } from '@prisma/client';
import prisma from '../../../lib/prisma';

export type TransactionWithRelations = Prisma.TransactionGetPayload<{
  include: {
    recorder: { select: { name: true; role: true } };
    receipt: { include: { event: { select: { id: true; slug: true; title: true } } } };
  };
}>;

export class TransactionRepository {
  findPage(where: Prisma.TransactionWhereInput, skip: number, take: number) {
    return prisma.transaction.findMany({
      where,
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
      skip,
      take,
      include: { recorder: { select: { name: true, role: true } }, receipt: { include: { event: { select: { id: true, slug: true, title: true } } } } },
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
      include: { recorder: { select: { name: true, role: true } }, receipt: { include: { event: { select: { id: true, slug: true, title: true } } } } },
    });
  }

  findById(id: string) {
    return prisma.transaction.findUnique({ where: { id } });
  }

  update(id: string, data: Prisma.TransactionUpdateInput, db: Prisma.TransactionClient = prisma) {
    return db.transaction.update({
      where: { id },
      data,
      include: { recorder: { select: { name: true, role: true } }, receipt: { include: { event: { select: { id: true, slug: true, title: true } } } } },
    });
  }

  /** Money in and out per category, over the whole ledger. */
  categoryTotals() {
    return prisma.transaction.groupBy({ by: ['category', 'type'], where: { isDeleted: false }, _sum: { amount: true } });
  }

  async paymentCategories(): Promise<string[]> {
    const rows = await prisma.paymentEvent.findMany({ where: { isDeleted: false }, distinct: ['category'], select: { category: true } });
    return rows.map((row) => row.category);
  }

  /** The spelling already in use for this category ("dues" becomes "Dues"), or the name itself if it is new. */
  async categoryName(name: string): Promise<string> {
    const category = { equals: name, mode: Prisma.QueryMode.insensitive };
    const known = (await prisma.paymentEvent.findFirst({ where: { isDeleted: false, category }, select: { category: true } }))
      ?? (await prisma.transaction.findFirst({ where: { isDeleted: false, category }, select: { category: true } }));
    return known?.category ?? name;
  }

  /** What is left in a category, leaving out one entry (the one being edited). */
  async categoryBalance(name: string, excludeId?: string, db: Prisma.TransactionClient = prisma): Promise<Prisma.Decimal> {
    const where = {
      isDeleted: false,
      category: { equals: name, mode: Prisma.QueryMode.insensitive },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    };
    const moneyIn = await db.transaction.aggregate({ _sum: { amount: true }, where: { ...where, type: 'credit' } });
    const moneyOut = await db.transaction.aggregate({ _sum: { amount: true }, where: { ...where, type: 'debit' } });
    return (moneyIn._sum.amount ?? new Prisma.Decimal(0)).minus(moneyOut._sum.amount ?? 0);
  }

  /** Runs money-out writes one at a time, so two reps can't both spend the last of a category. */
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
