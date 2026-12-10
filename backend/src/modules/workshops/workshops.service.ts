import type { EventStatus, Prisma, Workshop } from '@prisma/client';
import type { Db, Tx } from '../../config/database.js';
import type { Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { can } from '../../common/middleware/rbac.js';
import { paginated, toSkipTake, type Page } from '../../common/utils/http.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import { slugify } from '../../common/utils/slug.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import { isUuid, PUBLIC_EVENT_STATUSES } from '../events/events.service.js';
import type { EmailService } from '../notifications/email.service.js';
import { templates, type Brand } from '../notifications/templates.js';
import { availability, CLOSED_MESSAGES, holdingWorkshopSeat } from '../registrations/availability.js';
import { createWithNumber, type Actor } from '../registrations/registrations.service.js';

const SPEAKER = { select: { id: true, name: true, designation: true, organization: true, profileImage: true } };
const WREG_INCLUDE = {
  workshop: { select: { id: true, title: true, slug: true, startTime: true, endTime: true, venue: true, fee: true } },
  user: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.WorkshopRegistrationInclude;

type WorkshopInput = {
  title?: string;
  slug?: string;
  description?: string;
  speakerId?: string | null;
  venue?: string | null;
  startTime?: string;
  endTime?: string;
  fee?: number;
  capacity?: number | null;
  status?: EventStatus;
};

export class WorkshopsService {
  constructor(
    private readonly db: Db,
    private readonly env: Env,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly brand: Brand,
  ) {}

  async listPublic(q: Page & { search?: string; upcoming?: boolean }) {
    const where: Prisma.WorkshopWhereInput = {
      status: { in: PUBLIC_EVENT_STATUSES },
      ...(q.upcoming ? { endTime: { gte: new Date() } } : {}),
      ...(q.search ? { OR: [{ title: { contains: q.search, mode: 'insensitive' } }, { description: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    return this.page(where, q);
  }

  async listAdmin(q: Page & { status?: EventStatus }) {
    return this.page(q.status ? { status: q.status } : {}, q);
  }

  async getPublic(idOrSlug: string) {
    const w = await this.db.workshop.findFirst({ where: { status: { in: PUBLIC_EVENT_STATUSES }, ...(isUuid(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug }) }, include: { speaker: SPEAKER } });
    if (!w) throw AppError.notFound('Workshop');
    return (await this.withAvailability([w]))[0]!;
  }

  async create(input: WorkshopInput & { title: string; description: string; startTime: string; endTime: string }, ctx: AuditContext) {
    const data = this.normalise(input);
    const slug = input.slug ?? (await this.uniqueSlug(input.title));
    try {
      const w = await this.db.workshop.create({ data: { ...(data as Prisma.WorkshopUncheckedCreateInput), slug } });
      await this.audit.record(ctx, 'workshop.created', 'Workshop', w.id);
      return w;
    } catch (e) {
      if (isUniqueViolation(e, 'slug')) throw AppError.conflict('Another workshop already uses this slug', 'SLUG_TAKEN');
      throw e;
    }
  }

  async update(id: string, input: WorkshopInput, ctx: AuditContext) {
    const existing = await this.db.workshop.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound('Workshop');
    const data = this.normalise({ ...input }, existing);
    const registered = await this.db.workshopRegistration.count({ where: { workshopId: id, registrationStatus: { not: 'CANCELLED' } } });
    if (registered > 0 && input.fee !== undefined && input.fee !== existing.fee) throw AppError.conflict('The fee cannot change once people have registered');
    if (input.capacity !== undefined && input.capacity !== null && input.capacity < registered) throw AppError.conflict(`Capacity cannot be lower than the ${registered} existing registrations`);
    const w = await this.db.workshop.update({ where: { id }, data });
    await this.audit.record(ctx, 'workshop.updated', 'Workshop', id, { fields: Object.keys(input) });
    return w;
  }

  async remove(id: string, ctx: AuditContext) {
    const w = await this.db.workshop.findUnique({ where: { id }, include: { _count: { select: { registrations: true } } } });
    if (!w) throw AppError.notFound('Workshop');
    if (w._count.registrations > 0) {
      await this.db.workshop.update({ where: { id }, data: { status: 'ARCHIVED' } });
      await this.audit.record(ctx, 'workshop.archived', 'Workshop', id);
      return 'archived' as const;
    }
    await this.db.workshop.delete({ where: { id } });
    await this.audit.record(ctx, 'workshop.deleted', 'Workshop', id);
    return 'deleted' as const;
  }

  async register(userId: string, workshopId: string, idempotencyKey?: string) {
    if (idempotencyKey) {
      const existing = await this.db.workshopRegistration.findUnique({ where: { idempotencyKey }, include: WREG_INCLUDE });
      if (existing) {
        if (existing.userId !== userId) throw AppError.conflict('Idempotency-Key already used', 'IDEMPOTENCY_KEY_REUSED');
        return { registration: existing, replayed: true };
      }
    }
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (this.env.REQUIRE_EMAIL_VERIFICATION && !user.isEmailVerified) throw new AppError(403, 'Please verify your email address before registering', [], 'EMAIL_NOT_VERIFIED');
    try {
      const registration = await this.db.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Workshop" WHERE id = ${workshopId}::uuid FOR UPDATE`;
        if (!rows.length) throw AppError.notFound('Workshop');
        const w = await tx.workshop.findUniqueOrThrow({ where: { id: workshopId } });
        await this.expireStaleHolds(tx, workshopId);
        const seats = await tx.workshopRegistration.count({ where: { workshopId, ...holdingWorkshopSeat(this.env.PAYMENT_HOLD_MINUTES) } });
        const a = availability({ status: w.status, startAt: w.startTime }, w.capacity, seats);
        if (!a.isOpen) throw AppError.conflict(CLOSED_MESSAGES[a.reason as Exclude<typeof a.reason, 'OPEN'>], `REGISTRATION_${a.reason}`);
        const dup = await tx.workshopRegistration.findFirst({ where: { workshopId, userId, registrationStatus: { not: 'CANCELLED' } } });
        if (dup) throw AppError.conflict('You are already registered for this workshop', 'ALREADY_REGISTERED');
        if (w.fee > 0 && !this.env.PAYMENTS_ENABLED) throw AppError.unavailable('Online payment is not enabled yet for paid registrations');
        const free = w.fee === 0;
        const reg = await createWithNumber(
          (num) =>
            tx.workshopRegistration.create({
              data: {
                registrationNumber: num,
                userId,
                workshopId,
                amount: w.fee,
                idempotencyKey: idempotencyKey ?? null,
                paymentStatus: free ? 'NOT_REQUIRED' : 'PENDING',
                registrationStatus: free ? 'CONFIRMED' : 'PENDING',
                confirmedAt: free ? new Date() : null,
              },
              include: WREG_INCLUDE,
            }),
          'WSP',
        );
        if (free) await this.sendConfirmation(reg.id, tx);
        return reg;
      });
      return { registration, replayed: false };
    } catch (e) {
      if (idempotencyKey && isUniqueViolation(e, 'idempotencyKey')) {
        const existing = await this.db.workshopRegistration.findUnique({ where: { idempotencyKey }, include: WREG_INCLUDE });
        if (existing && existing.userId === userId) return { registration: existing, replayed: true };
      }
      if (isUniqueViolation(e)) throw AppError.conflict('You are already registered for this workshop', 'ALREADY_REGISTERED');
      throw e;
    }
  }

  listMine(userId: string) {
    return this.db.workshopRegistration.findMany({ where: { userId }, include: WREG_INCLUDE, orderBy: { createdAt: 'desc' } });
  }

  async getRegistration(id: string, actor: Actor) {
    const r = await this.db.workshopRegistration.findUnique({ where: { id }, include: WREG_INCLUDE });
    if (!r || (r.userId !== actor.id && !can(actor.role, 'registrations:read'))) throw AppError.notFound('Workshop registration');
    return r;
  }

  async cancel(id: string, actor: { id: string; isAdmin: boolean }, reason?: string, ctx?: AuditContext) {
    const r = await this.db.workshopRegistration.findUnique({ where: { id }, include: WREG_INCLUDE });
    if (!r || (!actor.isAdmin && r.userId !== actor.id)) throw AppError.notFound('Workshop registration');
    if (r.registrationStatus === 'CANCELLED') throw AppError.conflict('This registration is already cancelled');
    if (!actor.isAdmin) {
      if (r.paymentStatus === 'PAID') throw AppError.conflict('Paid registrations can only be cancelled by the organisers. Please contact them for a refund.', 'PAID_REGISTRATION');
      if (r.workshop.startTime <= new Date()) throw AppError.conflict('The workshop has already started');
    }
    return this.db.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({ where: { workshopRegistrationId: id, status: 'PENDING' }, data: { status: 'FAILED', failureReason: 'Registration cancelled' } });
      const updated = await tx.workshopRegistration.update({
        where: { id },
        data: { registrationStatus: 'CANCELLED', cancelledAt: new Date(), ...(count > 0 || r.paymentStatus === 'PENDING' ? { paymentStatus: 'FAILED' as const } : {}) },
        include: WREG_INCLUDE,
      });
      await this.email.enqueue('registration-cancelled', r.user.email, templates.registrationCancelled(this.brand, { name: r.user.fullName, registrationNumber: r.registrationNumber, itemTitle: r.workshop.title, reason }), tx);
      if (actor.isAdmin && ctx) await this.audit.record(ctx, 'workshop_registration.cancelled_by_admin', 'WorkshopRegistration', id, { reason: reason ?? null }, tx);
      return updated;
    });
  }

  async sendConfirmation(id: string, tx: Pick<Db, 'workshopRegistration' | 'emailOutbox'> = this.db) {
    const r = await tx.workshopRegistration.findUniqueOrThrow({ where: { id }, include: WREG_INCLUDE });
    await this.email.enqueue(
      'registration-confirmed',
      r.user.email,
      templates.registrationConfirmed(this.brand, {
        name: r.user.fullName,
        registrationNumber: r.registrationNumber,
        kind: 'Workshop',
        item: { title: r.workshop.title, startDate: r.workshop.startTime, endDate: r.workshop.endTime, venue: r.workshop.venue },
        amount: r.paymentStatus === 'PAID' ? r.amount : undefined,
      }),
      tx,
    );
  }

  async expireStaleHolds(tx: Tx | Db = this.db, workshopId?: string) {
    const cutoff = new Date(Date.now() - this.env.PAYMENT_HOLD_MINUTES * 60_000);
    const stale = await tx.workshopRegistration.findMany({ where: { ...(workshopId ? { workshopId } : {}), registrationStatus: 'PENDING', createdAt: { lte: cutoff } }, select: { id: true } });
    if (!stale.length) return 0;
    const ids = stale.map((s) => s.id);
    await tx.payment.updateMany({ where: { workshopRegistrationId: { in: ids }, status: 'PENDING' }, data: { status: 'FAILED', failureReason: 'Payment window expired' } });
    await tx.workshopRegistration.updateMany({ where: { id: { in: ids } }, data: { registrationStatus: 'CANCELLED', paymentStatus: 'FAILED', cancelledAt: new Date() } });
    return ids.length;
  }

  // ── helpers ──

  private async page(where: Prisma.WorkshopWhereInput, q: Page) {
    const [items, total] = await Promise.all([
      this.db.workshop.findMany({ where, include: { speaker: SPEAKER }, ...toSkipTake(q), orderBy: [{ startTime: 'asc' }, { id: 'asc' }] }),
      this.db.workshop.count({ where }),
    ]);
    return paginated(await this.withAvailability(items), total, q);
  }

  private async withAvailability<T extends Workshop>(items: T[]) {
    if (!items.length) return [];
    const counts = await this.db.workshopRegistration.groupBy({ by: ['workshopId'], where: { workshopId: { in: items.map((w) => w.id) }, ...holdingWorkshopSeat(this.env.PAYMENT_HOLD_MINUTES) }, _count: true });
    const byId = new Map(counts.map((c) => [c.workshopId, c._count]));
    return items.map((w) => ({ ...w, availability: availability({ status: w.status, startAt: w.startTime }, w.capacity, byId.get(w.id) ?? 0) }));
  }

  private normalise(input: WorkshopInput, existing?: Workshop) {
    const out: Record<string, unknown> = { ...input };
    if (input.startTime) out.startTime = new Date(input.startTime);
    if (input.endTime) out.endTime = new Date(input.endTime);
    const start = (out.startTime as Date | undefined) ?? existing?.startTime;
    const end = (out.endTime as Date | undefined) ?? existing?.endTime;
    if (start && end && end < start) throw AppError.badRequest('Validation failed', [{ field: 'endTime', message: 'Must be after startTime' }]);
    return out;
  }

  private async uniqueSlug(title: string) {
    const base = slugify(title) || 'workshop';
    for (let i = 0; i < 50; i++) {
      const slug = i === 0 ? base : `${base}-${i + 1}`;
      if (!(await this.db.workshop.findUnique({ where: { slug }, select: { id: true } }))) return slug;
    }
    return `${base}-${Date.now()}`;
  }
}
