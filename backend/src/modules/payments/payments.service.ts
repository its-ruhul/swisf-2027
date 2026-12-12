import type { Payment, Prisma } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import type { Db, Tx } from '../../config/database.js';
import type { Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { paginated, toSkipTake, type Page } from '../../common/utils/http.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import type { EmailService } from '../notifications/email.service.js';
import { templates, type Brand } from '../notifications/templates.js';
import type { RegistrationsService } from '../registrations/registrations.service.js';
import type { WorkshopsService } from '../workshops/workshops.service.js';
import type { PaymentGateway } from './gateway.js';

type Target = { registrationId?: string; workshopRegistrationId?: string };

/**
 * Razorpay payments. The browser never decides whether something is paid:
 * a payment is marked PAID only after (a) the checkout signature verifies
 * and the payment fetched from Razorpay matches the order, or (b) a webhook
 * with a valid signature reports it captured. Processing is idempotent.
 */
export class PaymentsService {
  constructor(
    private readonly db: Db,
    private readonly env: Env,
    private readonly gateway: PaymentGateway | null,
    private readonly registrations: RegistrationsService,
    private readonly workshops: WorkshopsService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly brand: Brand,
    private readonly log: FastifyBaseLogger,
  ) {}

  private gw(): PaymentGateway {
    if (!this.env.PAYMENTS_ENABLED || !this.gateway) throw AppError.unavailable('Online payments are not enabled');
    return this.gateway;
  }

  /** Create (or reuse) a Razorpay order for one of the user's pending registrations. */
  async createOrder(userId: string, target: Target) {
    const gw = this.gw();
    if (!!target.registrationId === !!target.workshopRegistrationId) throw AppError.badRequest('Pass exactly one of registrationId or workshopRegistrationId');
    const info = await this.loadTarget(target);
    if (!info || info.userId !== userId) throw AppError.notFound('Registration');
    if (info.registrationStatus === 'CANCELLED') throw AppError.conflict('This registration was cancelled (the payment window may have expired). Please register again.', 'REGISTRATION_CANCELLED');
    if (info.paymentStatus === 'PAID') throw AppError.conflict('This registration is already paid', 'ALREADY_PAID');
    if (info.paymentStatus === 'NOT_REQUIRED' || info.amount <= 0) throw AppError.conflict('No payment is needed for this registration');
    const holdEnds = new Date(info.createdAt.getTime() + this.env.PAYMENT_HOLD_MINUTES * 60_000);
    if (holdEnds <= new Date()) throw AppError.conflict('The payment window for this registration has expired. Please register again.', 'HOLD_EXPIRED');

    // Reuse an open order so double clicks don't create several orders.
    const open = await this.db.payment.findFirst({ where: { ...this.targetWhere(target), status: 'PENDING' }, orderBy: { createdAt: 'desc' } });
    const payment =
      open ??
      (await (async () => {
        const order = await gw.createOrder({
          amount: info.amount,
          currency: info.currency,
          receipt: info.registrationNumber,
          notes: { registrationNumber: info.registrationNumber, kind: target.registrationId ? 'event' : 'workshop' },
        });
        if (order.amount !== info.amount) throw new Error('Gateway returned an order for a different amount');
        return this.db.payment.create({
          data: {
            userId,
            purpose: target.registrationId ? 'EVENT_REGISTRATION' : 'WORKSHOP_REGISTRATION',
            registrationId: target.registrationId ?? null,
            workshopRegistrationId: target.workshopRegistrationId ?? null,
            amount: info.amount,
            currency: info.currency,
            gatewayOrderId: order.id,
          },
        });
      })());

    return {
      paymentId: payment.id,
      keyId: gw.keyId,
      orderId: payment.gatewayOrderId,
      amount: payment.amount,
      currency: payment.currency,
      name: 'SWISF 2027',
      description: info.title,
      prefill: { name: info.user.fullName, email: info.user.email, contact: info.user.phone ?? undefined },
      expiresAt: holdEnds.toISOString(),
    };
  }

  /** Called by the frontend after Razorpay Checkout succeeds. */
  async verifyCheckout(userId: string, input: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) {
    const gw = this.gw();
    const payment = await this.db.payment.findUnique({ where: { gatewayOrderId: input.razorpay_order_id } });
    if (!payment || payment.userId !== userId) throw AppError.notFound('Payment');
    if (!gw.verifyCheckoutSignature(input.razorpay_order_id, input.razorpay_payment_id, input.razorpay_signature)) {
      await this.audit.record({ actorId: userId }, 'payment.invalid_signature', 'Payment', payment.id);
      throw AppError.badRequest('Payment verification failed', [], 'INVALID_SIGNATURE');
    }
    // Belt and braces: ask Razorpay what actually happened.
    const remote = await gw.fetchPayment(input.razorpay_payment_id);
    if (remote.order_id !== payment.gatewayOrderId || remote.amount !== payment.amount || remote.currency !== payment.currency) {
      throw AppError.badRequest('Payment does not match the order', [], 'PAYMENT_MISMATCH');
    }
    if (remote.status !== 'captured' && remote.status !== 'authorized') {
      throw AppError.unprocessable(`Payment is ${remote.status}, not completed`, 'PAYMENT_NOT_CAPTURED');
    }
    // "authorized" payments are auto-captured by Razorpay when the account is set to auto-capture
    // (recommended); the webhook will confirm. Treat the verified signature as success.
    return this.markPaid(payment.gatewayOrderId, input.razorpay_payment_id);
  }

  /** Razorpay webhook. Returns quietly for events that are irrelevant or already processed. */
  async handleWebhook(rawBody: Buffer, signature: string | undefined, eventId: string | undefined) {
    const gw = this.gw();
    if (!signature || !gw.verifyWebhookSignature(rawBody, signature)) throw AppError.badRequest('Invalid webhook signature', [], 'INVALID_SIGNATURE');
    let body: { event?: string; payload?: { payment?: { entity?: { id: string; order_id: string; amount: number; error_description?: string } }; refund?: { entity?: { id: string; payment_id: string; amount: number } } } };
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw AppError.badRequest('Invalid JSON');
    }
    const id = eventId ?? `${body.event}:${body.payload?.payment?.entity?.id ?? body.payload?.refund?.entity?.id ?? 'unknown'}`;
    try {
      await this.db.paymentWebhookEvent.create({ data: { id, event: body.event ?? 'unknown' } });
    } catch (e) {
      if (isUniqueViolation(e)) return { duplicate: true };
      throw e;
    }
    try {
      const p = body.payload?.payment?.entity;
      switch (body.event) {
        case 'payment.captured':
        case 'order.paid':
          if (p) await this.markPaid(p.order_id, p.id, p.amount);
          break;
        case 'payment.failed':
          if (p) await this.markFailed(p.order_id, p.error_description ?? 'Payment failed');
          break;
        case 'refund.processed': {
          const r = body.payload?.refund?.entity;
          if (r) await this.db.payment.updateMany({ where: { gatewayPaymentId: r.payment_id }, data: { gatewayRefundId: r.id } });
          break;
        }
        default:
          this.log.info({ event: body.event }, 'ignored razorpay webhook event');
      }
    } catch (e) {
      // Let Razorpay retry: forget we saw this event.
      await this.db.paymentWebhookEvent.delete({ where: { id } }).catch(() => undefined);
      throw e;
    }
    return { duplicate: false };
  }

  /** Idempotent: the payment row is locked and only a PENDING/FAILED payment moves to PAID. */
  async markPaid(orderId: string, gatewayPaymentId: string, amount?: number) {
    const result = await this.db.$transaction(async (tx) => {
      const payment = await lockPayment(tx, orderId);
      if (!payment) {
        this.log.warn({ orderId }, 'payment for unknown order');
        return null;
      }
      if (payment.status === 'PAID' || payment.status === 'REFUNDED') return { payment, changed: false };
      if (amount !== undefined && amount !== payment.amount) throw new Error(`Amount mismatch for order ${orderId}`);
      const paid = await tx.payment.update({ where: { id: payment.id }, data: { status: 'PAID', gatewayPaymentId, paidAt: new Date(), failureReason: null } });
      const confirmed = await this.confirmTarget(tx, paid);
      return { payment: paid, changed: true, confirmed };
    });
    if (result?.changed) await this.audit.record({}, 'payment.paid', 'Payment', result.payment.id, { orderId, confirmed: result.confirmed ?? false });
    return result?.payment ?? null;
  }

  async markFailed(orderId: string, reason: string) {
    await this.db.$transaction(async (tx) => {
      const payment = await lockPayment(tx, orderId);
      if (!payment || payment.status !== 'PENDING') return;
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'FAILED', failureReason: reason.slice(0, 500) } });
      // The registration stays PENDING (its seat held) so the user can retry within the hold window.
    });
  }

  async refund(paymentId: string, ctx: AuditContext, reason?: string) {
    const gw = this.gw();
    const payment = await this.db.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw AppError.notFound('Payment');
    if (payment.status !== 'PAID' || !payment.gatewayPaymentId) throw AppError.conflict('Only paid payments can be refunded');
    const refund = await gw.refund(payment.gatewayPaymentId, payment.amount - payment.refundedAmount, { reason: reason ?? 'Refund by organisers' });
    const updated = await this.db.$transaction(async (tx) => {
      const p = await tx.payment.update({ where: { id: paymentId }, data: { status: 'REFUNDED', refundedAmount: payment.amount, gatewayRefundId: refund.id } });
      if (p.registrationId) {
        await tx.registration.update({ where: { id: p.registrationId }, data: { paymentStatus: 'REFUNDED', registrationStatus: 'CANCELLED', cancelledAt: new Date() } });
      } else if (p.workshopRegistrationId) {
        await tx.workshopRegistration.update({ where: { id: p.workshopRegistrationId }, data: { paymentStatus: 'REFUNDED', registrationStatus: 'CANCELLED', cancelledAt: new Date() } });
      }
      await this.audit.record(ctx, 'payment.refunded', 'Payment', paymentId, { amount: payment.amount, refundId: refund.id, reason: reason ?? null }, tx);
      return p;
    });
    return updated;
  }

  async list(q: Page & { status?: Payment['status']; userId?: string }) {
    const where: Prisma.PaymentWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.userId ? { userId: q.userId } : {}) };
    const [items, total] = await Promise.all([
      this.db.payment.findMany({
        where,
        include: {
          user: { select: { id: true, fullName: true, email: true } },
          registration: { select: { registrationNumber: true, event: { select: { title: true } } } },
          workshopRegistration: { select: { registrationNumber: true, workshop: { select: { title: true } } } },
        },
        ...toSkipTake(q),
        orderBy: { createdAt: 'desc' },
      }),
      this.db.payment.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  listMine(userId: string) {
    return this.db.payment.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { id: true, purpose: true, amount: true, currency: true, status: true, gatewayOrderId: true, gatewayPaymentId: true, paidAt: true, createdAt: true, registrationId: true, workshopRegistrationId: true } });
  }

  // ── helpers ──

  /** Confirm the registration the payment belongs to and queue the emails. */
  private async confirmTarget(tx: Tx, p: Payment): Promise<boolean> {
    if (p.registrationId) {
      const reg = await tx.registration.findUniqueOrThrow({ where: { id: p.registrationId }, include: { event: { select: { title: true } }, user: { select: { fullName: true, email: true } } } });
      const confirm = reg.registrationStatus === 'PENDING';
      await tx.registration.update({ where: { id: reg.id }, data: { paymentStatus: 'PAID', ...(confirm ? { registrationStatus: 'CONFIRMED', confirmedAt: new Date() } : {}) } });
      await this.email.enqueue('payment-received', reg.user.email, templates.paymentReceived(this.brand, { name: reg.user.fullName, registrationNumber: reg.registrationNumber, itemTitle: reg.event.title, amount: p.amount, paymentId: p.gatewayPaymentId! }), tx);
      if (confirm) await this.registrations.sendConfirmation(reg.id, tx);
      else await this.audit.record({}, 'payment.refund_required', 'Registration', reg.id, { reason: 'Paid after registration was cancelled (hold expired)' }, tx);
      return confirm;
    }
    if (p.workshopRegistrationId) {
      const reg = await tx.workshopRegistration.findUniqueOrThrow({ where: { id: p.workshopRegistrationId }, include: { workshop: { select: { title: true } }, user: { select: { fullName: true, email: true } } } });
      const confirm = reg.registrationStatus === 'PENDING';
      await tx.workshopRegistration.update({ where: { id: reg.id }, data: { paymentStatus: 'PAID', ...(confirm ? { registrationStatus: 'CONFIRMED', confirmedAt: new Date() } : {}) } });
      await this.email.enqueue('payment-received', reg.user.email, templates.paymentReceived(this.brand, { name: reg.user.fullName, registrationNumber: reg.registrationNumber, itemTitle: reg.workshop.title, amount: p.amount, paymentId: p.gatewayPaymentId! }), tx);
      if (confirm) await this.workshops.sendConfirmation(reg.id, tx);
      else await this.audit.record({}, 'payment.refund_required', 'WorkshopRegistration', reg.id, { reason: 'Paid after registration was cancelled (hold expired)' }, tx);
      return confirm;
    }
    return false;
  }

  private targetWhere(t: Target): Prisma.PaymentWhereInput {
    return t.registrationId ? { registrationId: t.registrationId } : { workshopRegistrationId: t.workshopRegistrationId };
  }

  private async loadTarget(t: Target) {
    if (t.registrationId) {
      const r = await this.db.registration.findUnique({ where: { id: t.registrationId }, include: { event: { select: { title: true, currency: true } }, user: { select: { fullName: true, email: true, phone: true } } } });
      return r && { ...r, title: r.event.title, currency: r.event.currency };
    }
    const r = await this.db.workshopRegistration.findUnique({ where: { id: t.workshopRegistrationId! }, include: { workshop: { select: { title: true, currency: true } }, user: { select: { fullName: true, email: true, phone: true } } } });
    return r && { ...r, title: r.workshop.title, currency: r.workshop.currency };
  }
}

async function lockPayment(tx: Tx, orderId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Payment" WHERE "gatewayOrderId" = ${orderId} FOR UPDATE`;
  if (!rows.length) return null;
  return tx.payment.findUnique({ where: { id: rows[0]!.id } });
}
