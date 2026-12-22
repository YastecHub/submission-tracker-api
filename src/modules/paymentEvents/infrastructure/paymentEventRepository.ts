import { Prisma } from '@prisma/client';
import prisma from '../../../lib/prisma';

const STUDENT_EVENT_SELECT = {
  id: true, slug: true, title: true, description: true, amount: true, deadline: true, hasTickets: true, isClosed: true,
} satisfies Prisma.PaymentEventSelect;

export class PaymentEventRepository {
  findPage(params: { skip: number; take: number }) {
    return prisma.paymentEvent.findMany({
      where: { isDeleted: false },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { receipts: true } } },
      skip: params.skip,
      take: params.take,
    });
  }

  countActive() {
    return prisma.paymentEvent.count({ where: { isDeleted: false } });
  }

  receiptStatusCounts(eventIds: string[]) {
    if (eventIds.length === 0) return Promise.resolve([]);
    return prisma.paymentReceipt.groupBy({
      by: ['eventId', 'status'],
      where: { eventId: { in: eventIds } },
      _count: { id: true },
    });
  }

  async confirmedDistinctMatricCount(eventIds: string[]) {
    if (eventIds.length === 0) return 0;
    const rows = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
      SELECT COUNT(DISTINCT "matricNumber")::bigint AS "count"
      FROM "PaymentReceipt"
      WHERE "eventId" IN (${Prisma.join(eventIds)})
        AND "status" = 'confirmed'
    `);
    return Number(rows[0]?.count ?? 0);
  }

  create(data: {
    slug: string;
    title: string;
    description: string | null;
    amount: Prisma.Decimal;
    accountNumber: string;
    accountName: string;
    bankName: string;
    deadline: Date;
    category: string;
    hasTickets: boolean;
    createdBy: string;
  }) {
    return prisma.paymentEvent.create({ data });
  }

  findPublicBySlug(slug: string) {
    return prisma.paymentEvent.findUnique({
      where: { slug },
      select: {
        id: true,
        slug: true,
        title: true,
        description: true,
        amount: true,
        accountNumber: true,
        accountName: true,
        bankName: true,
        deadline: true,
        hasTickets: true,
        isClosed: true,
        isDeleted: true,
      },
    });
  }

  findActiveById(id: string) {
    return prisma.paymentEvent.findFirst({
      where: { id, isDeleted: false },
      include: { _count: { select: { receipts: true } } },
    });
  }

  /** Every class rep (CR, ACR, Fin Sec, Dev) can manage every active payment event. */
  findManageableById(id: string) {
    return prisma.paymentEvent.findFirst({ where: { id, isDeleted: false } });
  }

  receiptCounts(eventId: string) {
    return Promise.all([
      prisma.paymentReceipt.count({ where: { eventId, status: 'confirmed' } }),
      prisma.paymentReceipt.count({ where: { eventId, status: 'rejected' } }),
      prisma.paymentReceipt.count({ where: { eventId, status: 'pending' } }),
    ]);
  }

  update(id: string, data: Prisma.PaymentEventUpdateInput) {
    const { category } = data;
    if (typeof category !== 'string') return prisma.paymentEvent.update({ where: { id }, data });
    // The money already collected moves to the new category with the payment.
    return prisma.$transaction(async (tx) => {
      const event = await tx.paymentEvent.update({ where: { id }, data });
      await tx.transaction.updateMany({ where: { receipt: { eventId: id } }, data: { category } });
      return event;
    }, { maxWait: 10_000, timeout: 20_000 });
  }

  confirmedReceiptsWithoutTickets(eventId: string) {
    return prisma.paymentReceipt.findMany({
      where: { eventId, status: 'confirmed', ticketQrCode: null },
      select: { id: true },
    });
  }

  updateReceiptTicketQrCode(receiptId: string, ticketQrCode: string) {
    return prisma.paymentReceipt.update({ where: { id: receiptId }, data: { ticketQrCode } });
  }

  updateCloseState(id: string, isClosed: boolean) {
    return prisma.paymentEvent.update({ where: { id }, data: { isClosed } });
  }

  extend(id: string, deadline: Date) {
    return prisma.paymentEvent.update({ where: { id }, data: { deadline, isClosed: false } });
  }

  softDelete(id: string) {
    return prisma.paymentEvent.update({ where: { id }, data: { isDeleted: true } });
  }

  /** Payments students can still pay, for the student portal. */
  openForStudents(now: Date) {
    return prisma.paymentEvent.findMany({
      where: { isDeleted: false, isClosed: false, deadline: { gt: now } },
      orderBy: { deadline: 'asc' },
      take: 50,
      select: STUDENT_EVENT_SELECT,
    });
  }

  /** One student's receipts (newest first), with the payment each belongs to. */
  receiptsForStudent(matricNumber: string) {
    return prisma.paymentReceipt.findMany({
      where: { matricNumber, event: { isDeleted: false } },
      orderBy: { submittedAt: 'desc' },
      take: 60,
      select: { id: true, eventId: true, status: true, note: true, submittedAt: true, event: { select: STUDENT_EVENT_SELECT } },
    });
  }
}

export const paymentEventRepository = new PaymentEventRepository();
