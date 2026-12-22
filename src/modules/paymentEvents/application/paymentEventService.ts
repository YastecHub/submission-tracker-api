import { Prisma } from '@prisma/client';
import { uniquePaymentSlug } from '../../../utils/slugGenerator';
import { generateQR } from '../../../utils/qrGenerator';
import { badRequest, notFound } from '../../../shared/errors/AppError';
import { paymentEventRepository, PaymentEventRepository } from '../infrastructure/paymentEventRepository';
import { PICNIC_LEGACY_EVENT_ID, PICNIC_PAYMENT_EVENT_ID } from '../domain/picnic';
import { pushNotificationService, type PushNotificationService } from '../../notifications/pushNotificationService';
import { paymentEventChanges } from '../domain/paymentEventChanges';
import { studentPayments } from '../domain/studentPayments';
import { cacheDeletePrefix } from '../../../utils/cache';
import { DEFAULT_CATEGORY, normalizeCategory } from '../../transactions/domain/ledgerCategories';
import { transactionRepository, type TransactionRepository } from '../../transactions/infrastructure/transactionRepository';

export class PaymentEventService {
  constructor(
    private readonly repository: PaymentEventRepository,
    private readonly notifier: Pick<PushNotificationService, 'broadcastToStudents'> = pushNotificationService,
    private readonly ledger: Pick<TransactionRepository, 'categoryName'> = transactionRepository,
  ) {}

  /** A payment's category, using the spelling already in the ledger. */
  private async category(value: unknown): Promise<string | null> {
    let name: string | null;
    try {
      name = normalizeCategory(value);
    } catch (error) {
      throw badRequest((error as Error).message);
    }
    return name && this.ledger.categoryName(name);
  }

  async list(query: { page?: string; limit?: string }) {
    const page = Math.max(1, parseInt(query.page ?? '') || 1);
    const limit = Math.min(50, Math.max(1, parseInt(query.limit ?? '') || 20));
    const skip = (page - 1) * limit;

    const [events, total] = await Promise.all([
      this.repository.findPage({ skip, take: limit }),
      this.repository.countActive(),
    ]);

    const eventIds = events.map((event) => event.id);
    const [statusGroups, combinedPicnicConfirmed] = await Promise.all([
      this.repository.receiptStatusCounts(eventIds),
      eventIds.includes(PICNIC_PAYMENT_EVENT_ID)
        ? this.repository.confirmedDistinctMatricCount([PICNIC_PAYMENT_EVENT_ID, PICNIC_LEGACY_EVENT_ID])
        : Promise.resolve(null),
    ]);

    const statusMap = new Map<string, { confirmed: number; rejected: number; pending: number }>();
    for (const group of statusGroups) {
      if (!statusMap.has(group.eventId)) statusMap.set(group.eventId, { confirmed: 0, rejected: 0, pending: 0 });
      const entry = statusMap.get(group.eventId)!;
      if (group.status === 'confirmed') entry.confirmed = group._count.id;
      if (group.status === 'rejected') entry.rejected = group._count.id;
      if (group.status === 'pending') entry.pending = group._count.id;
    }

    return {
      events: events.map((event) => {
        const stats = statusMap.get(event.id) ?? { confirmed: 0, rejected: 0, pending: 0 };
        if (event.id === PICNIC_PAYMENT_EVENT_ID && combinedPicnicConfirmed !== null) {
          return {
            ...event,
            totalReceipts: combinedPicnicConfirmed,
            confirmedCount: combinedPicnicConfirmed,
            rejectedCount: stats.rejected,
            pendingCount: stats.pending,
          };
        }
        return {
          ...event,
          totalReceipts: event._count.receipts,
          confirmedCount: stats.confirmed,
          rejectedCount: stats.rejected,
          pendingCount: stats.pending,
        };
      }),
      total,
      page,
      totalPages: Math.ceil(total / limit),
    };
  }

  async create(input: {
    title?: string;
    description?: string;
    amount?: string;
    accountNumber?: string;
    accountName?: string;
    bankName?: string;
    deadline?: string;
    category?: string;
    hasTickets?: boolean;
    userId: string;
  }) {
    if (!input.title || !input.amount || !input.accountNumber || !input.accountName || !input.bankName || !input.deadline) {
      throw badRequest('title, amount, accountNumber, accountName, bankName, and deadline are required');
    }

    const title = input.title.trim();
    const description = input.description?.trim() || null;
    const accountNumber = input.accountNumber.trim();
    const accountName = input.accountName.trim();
    const bankName = input.bankName.trim();
    const parsedAmount = /^\d+(\.\d{1,2})?$/.test(input.amount.trim()) ? Number(input.amount) : NaN;
    const deadline = new Date(input.deadline);

    if (!title || title.length > 150 || accountNumber.length > 50 || accountName.length > 100 || bankName.length > 100) {
      throw badRequest('payment event fields are invalid or too long');
    }
    if (Number.isNaN(parsedAmount) || parsedAmount <= 0) throw badRequest('amount must be a positive number');
    if (Number.isNaN(deadline.getTime()) || deadline <= new Date()) throw badRequest('deadline must be a valid future date');

    const category = (await this.category(input.category)) ?? DEFAULT_CATEGORY;

    const event = await this.repository.create({
      slug: await uniquePaymentSlug(title),
      title,
      description,
      amount: new Prisma.Decimal(parsedAmount),
      accountNumber,
      accountName,
      bankName,
      deadline,
      category,
      hasTickets: !!input.hasTickets,
      createdBy: input.userId,
    });

    void pushNotificationService.broadcastToStudents({
      title: `New Payment Event: ${title}`,
      body: `Amount: ₦${parsedAmount.toLocaleString()} – Due ${deadline.toLocaleDateString('en-GB')}`,
      url: `/payment/${event.slug}`,
      tag: `payment-new-${event.id}`,
      priority: 'important',
    }).catch(() => undefined);

    return event;
  }

  /** The student portal's payments page: what's open to pay and what they already sent. */
  async forStudent(student: { matricNumber: string }, now: Date = new Date()) {
    const matricNumber = student.matricNumber.trim().toUpperCase();
    const [open, receipts] = await Promise.all([
      this.repository.openForStudents(now),
      this.repository.receiptsForStudent(matricNumber),
    ]);
    return studentPayments(open, receipts, now);
  }

  async getPublicBySlug(slug: string) {
    const event = await this.repository.findPublicBySlug(slug);
    if (!event || event.isDeleted) throw notFound('Payment event not found');
    return event;
  }

  async getById(id: string) {
    const event = await this.repository.findActiveById(id);
    if (!event) throw notFound('Payment event not found');

    const [confirmedCount, rejectedCount, pendingCount] = await this.repository.receiptCounts(id);
    return {
      ...event,
      totalReceipts: event._count.receipts,
      confirmedCount,
      rejectedCount,
      pendingCount,
    };
  }

  /**
   * Edits any detail, even while students are paying. Receipts already submitted keep their
   * price (students who paid the old price stay paid). Students are told when the price or
   * the account to pay into changes.
   */
  async update(id: string, input: Record<string, unknown>) {
    const event = await this.repository.findManageableById(id);
    if (!event) throw notFound('Payment event not found');

    const edit = input?.category === undefined ? input ?? {} : { ...input, category: (await this.category(input.category)) ?? '' };
    let changes;
    try {
      changes = paymentEventChanges(event, edit);
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : 'Invalid payment details');
    }
    const { updates, announce } = changes;
    if (!Object.keys(updates).length) return event;

    const updated = await this.repository.update(id, updates);
    if (updates.category) cacheDeletePrefix('ledger:');

    if (announce.length) {
      void this.notifier.broadcastToStudents({
        title: `Payment update: ${updated.title}`,
        body: announce.join(' '),
        url: `/payment/${updated.slug}`,
        tag: `payment-update-${updated.id}`,
        priority: 'important',
      }).catch(() => undefined);
    }

    if (!event.hasTickets && updates.hasTickets === true) {
      const receipts = await this.repository.confirmedReceiptsWithoutTickets(id);
      for (const receipt of receipts) {
        await this.repository.updateReceiptTicketQrCode(receipt.id, await generateQR(receipt.id));
      }
    }

    return updated;
  }

  async toggleClose(id: string) {
    const event = await this.repository.findManageableById(id);
    if (!event) throw notFound('Payment event not found');
    return this.repository.updateCloseState(id, !event.isClosed);
  }

  async extend(id: string, deadlineInput: string | undefined) {
    if (!deadlineInput) throw badRequest('deadline is required');
    const deadline = new Date(deadlineInput);
    if (Number.isNaN(deadline.getTime())) throw badRequest('deadline must be a valid date');
    if (deadline <= new Date()) throw badRequest('deadline must be in the future');

    const event = await this.repository.findManageableById(id);
    if (!event) throw notFound('Payment event not found');
    return this.repository.extend(id, deadline);
  }

  async delete(id: string) {
    const event = await this.repository.findManageableById(id);
    if (!event) throw notFound('Payment event not found');
    await this.repository.softDelete(id);
    return { message: 'Payment event deleted' };
  }
}

export const paymentEventService = new PaymentEventService(paymentEventRepository);
