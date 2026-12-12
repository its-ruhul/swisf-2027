import type { Prisma, RegistrationStatus, PaymentStatus, RegistrationType } from '@prisma/client';
import type { Db, Tx } from '../../config/database.js';
import type { Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { can } from '../../common/middleware/rbac.js';
import { referenceNumber } from '../../common/utils/crypto.js';
import { toCsv } from '../../common/utils/csv.js';
import { paginated, toSkipTake, type Page } from '../../common/utils/http.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import type { EmailService } from '../notifications/email.service.js';
import { templates, type Brand } from '../notifications/templates.js';
import { availability, CLOSED_MESSAGES, holdingSeat } from './availability.js';

export type Actor = { id: string; role: Parameters<typeof can>[0] };

const REG_INCLUDE = {
  event: { select: { id: true, title: true, slug: true, startDate: true, endDate: true, venue: true, isTeamEvent: true, registrationFee: true, currency: true } },
  team: { select: { id: true, teamName: true, teamCode: true, leaderId: true, members: { select: { id: true, memberRole: true, user: { select: { id: true, fullName: true, email: true } } } } } },
  user: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.RegistrationInclude;

export class RegistrationsService {
  constructor(
    private readonly db: Db,
    private readonly env: Env,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly brand: Brand,
  ) {}

  /**
   * Register the user (or their team) for an event.
   * The event row is locked FOR UPDATE, so concurrent requests are serialised
   * per event and capacity can never be exceeded. Idempotency-Key makes retries safe.
   */
  async register(userId: string, input: { eventId: string; teamId?: string; details?: Record<string, unknown> }, idempotencyKey?: string) {
    if (idempotencyKey) {
      const existing = await this.db.registration.findUnique({ where: { idempotencyKey }, include: REG_INCLUDE });
      if (existing) {
        if (existing.userId !== userId) throw AppError.conflict('Idempotency-Key already used', 'IDEMPOTENCY_KEY_REUSED');
        return { registration: existing, replayed: true };
      }
    }

    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (this.env.REQUIRE_EMAIL_VERIFICATION && !user.isEmailVerified) {
      throw new AppError(403, 'Please verify your email address before registering', [], 'EMAIL_NOT_VERIFIED');
    }

    try {
      const registration = await this.db.$transaction(
        async (tx) => {
          const event = await lockEvent(tx, input.eventId);
          if (!event) throw AppError.notFound('Event');

          await this.expireStaleHolds(tx, { eventId: event.id });

          const seats = await tx.registration.count({ where: { eventId: event.id, ...holdingSeat(this.env.PAYMENT_HOLD_MINUTES) } });
          const avail = availability({ ...event, startAt: event.startDate }, event.maxParticipants, seats);
          if (!avail.isOpen) throw AppError.conflict(CLOSED_MESSAGES[avail.reason as Exclude<typeof avail.reason, 'OPEN'>], `REGISTRATION_${avail.reason}`);

          let type: RegistrationType = 'INDIVIDUAL';
          let teamId: string | null = null;
          let memberIds = [userId];
          if (event.isTeamEvent) {
            if (!input.teamId) throw AppError.badRequest('This is a team event: create a team first and pass its teamId', [{ field: 'teamId', message: 'Required for team events' }]);
            const team = await tx.team.findUnique({ where: { id: input.teamId }, include: { members: true } });
            if (!team || team.eventId !== event.id) throw AppError.badRequest('Team not found for this event', [{ field: 'teamId', message: 'Not found' }]);
            if (team.leaderId !== userId) throw AppError.forbidden('Only the team leader can register the team');
            if (team.members.length < event.minTeamSize || team.members.length > event.maxTeamSize) {
              throw AppError.unprocessable(`Teams for this event need ${event.minTeamSize}–${event.maxTeamSize} members; yours has ${team.members.length}`, 'TEAM_SIZE');
            }
            type = 'TEAM';
            teamId = team.id;
            memberIds = team.members.map((m) => m.userId);
          } else if (input.teamId) {
            throw AppError.badRequest('This event takes individual registrations', [{ field: 'teamId', message: 'Not allowed' }]);
          }

          // Nobody may hold two active registrations for the same event (as an individual or via teams).
          const clash = await tx.registration.findFirst({
            where: {
              eventId: event.id,
              registrationStatus: { not: 'CANCELLED' },
              OR: [{ userId: { in: memberIds } }, { team: { members: { some: { userId: { in: memberIds } } } } }],
            },
          });
          if (clash) throw AppError.conflict(clash.userId === userId ? 'You are already registered for this event' : 'A team member is already registered for this event', 'ALREADY_REGISTERED');

          const fee = event.registrationFee;
          if (fee > 0 && !this.env.PAYMENTS_ENABLED) throw AppError.unavailable('Online payment is not enabled yet for paid registrations');
          const free = fee === 0;
          const reg = await createWithNumber((num) =>
            tx.registration.create({
              data: {
                registrationNumber: num,
                userId,
                eventId: event.id,
                registrationType: type,
                teamId,
                amount: fee,
                details: (input.details ?? undefined) as Prisma.InputJsonValue | undefined,
                idempotencyKey: idempotencyKey ?? null,
                paymentStatus: free ? 'NOT_REQUIRED' : 'PENDING',
                registrationStatus: free ? 'CONFIRMED' : 'PENDING',
                confirmedAt: free ? new Date() : null,
              },
              include: REG_INCLUDE,
            }),
            'EVT',
          );
          if (free) await this.sendConfirmation(reg.id, tx);
          return reg;
        },
        { timeout: 15_000 },
      );
      return { registration, replayed: false };
    } catch (e) {
      if (idempotencyKey && isUniqueViolation(e, 'idempotencyKey')) {
        const existing = await this.db.registration.findUnique({ where: { idempotencyKey }, include: REG_INCLUDE });
        if (existing && existing.userId === userId) return { registration: existing, replayed: true };
      }
      if (isUniqueViolation(e)) throw AppError.conflict('You are already registered for this event', 'ALREADY_REGISTERED');
      throw e;
    }
  }

  async listMine(userId: string) {
    return this.db.registration.findMany({
      where: { OR: [{ userId }, { team: { members: { some: { userId } } } }] },
      include: REG_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  }

  async get(id: string, actor: Actor) {
    const reg = await this.db.registration.findUnique({ where: { id }, include: { ...REG_INCLUDE, payments: { select: { id: true, status: true, amount: true, gatewayPaymentId: true, paidAt: true } } } });
    if (!reg) throw AppError.notFound('Registration');
    const isMember = reg.userId === actor.id || reg.team?.members.some((m) => m.user.id === actor.id);
    if (!isMember && !can(actor.role, 'registrations:read')) throw AppError.notFound('Registration');
    return reg;
  }

  /** Participants may cancel free or unpaid registrations before the event. Paid ones go through the organisers (refund). */
  async cancelByUser(id: string, userId: string) {
    const reg = await this.db.registration.findUnique({ where: { id }, include: { event: true } });
    if (!reg || reg.userId !== userId) throw AppError.notFound('Registration');
    if (reg.registrationStatus === 'CANCELLED') throw AppError.conflict('This registration is already cancelled');
    if (reg.paymentStatus === 'PAID') throw AppError.conflict('Paid registrations can only be cancelled by the organisers. Please contact them for a refund.', 'PAID_REGISTRATION');
    if (reg.event.startDate <= new Date()) throw AppError.conflict('The event has already started');
    return this.cancel(id, { actorId: userId }, 'Cancelled at your request.');
  }

  async cancelByAdmin(id: string, reason: string | undefined, ctx: AuditContext) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw AppError.notFound('Registration');
    if (reg.registrationStatus === 'CANCELLED') throw AppError.conflict('This registration is already cancelled');
    const out = await this.cancel(id, ctx, reason);
    await this.audit.record(ctx, 'registration.cancelled_by_admin', 'Registration', id, { reason: reason ?? null, paymentStatus: reg.paymentStatus });
    return out;
  }

  private async cancel(id: string, ctx: AuditContext, reason?: string) {
    return this.db.$transaction(async (tx) => {
      const reg = await tx.registration.update({
        where: { id },
        data: { registrationStatus: 'CANCELLED', cancelledAt: new Date(), ...(await this.unpaidToFailed(tx, id)) },
        include: { ...REG_INCLUDE },
      });
      await this.email.enqueue(
        'registration-cancelled',
        reg.user.email,
        templates.registrationCancelled(this.brand, { name: reg.user.fullName, registrationNumber: reg.registrationNumber, itemTitle: reg.event.title, reason }),
        tx,
      );
      void ctx;
      return reg;
    });
  }

  private async unpaidToFailed(tx: Tx, registrationId: string): Promise<{ paymentStatus?: PaymentStatus }> {
    const { count } = await tx.payment.updateMany({ where: { registrationId, status: 'PENDING' }, data: { status: 'FAILED', failureReason: 'Registration cancelled' } });
    const reg = await tx.registration.findUniqueOrThrow({ where: { id: registrationId }, select: { paymentStatus: true } });
    return count > 0 || reg.paymentStatus === 'PENDING' ? { paymentStatus: 'FAILED' } : {};
  }

  /** Cancel unpaid registrations whose payment hold has run out. */
  async expireStaleHolds(tx: Tx | Db = this.db, scope: { eventId?: string } = {}) {
    const cutoff = new Date(Date.now() - this.env.PAYMENT_HOLD_MINUTES * 60_000);
    const stale = await tx.registration.findMany({
      where: { ...scope, registrationStatus: 'PENDING', paymentStatus: { in: ['PENDING', 'FAILED'] }, createdAt: { lte: cutoff } },
      select: { id: true },
    });
    if (!stale.length) return 0;
    const ids = stale.map((s) => s.id);
    await tx.payment.updateMany({ where: { registrationId: { in: ids }, status: 'PENDING' }, data: { status: 'FAILED', failureReason: 'Payment window expired' } });
    await tx.registration.updateMany({ where: { id: { in: ids } }, data: { registrationStatus: 'CANCELLED', paymentStatus: 'FAILED', cancelledAt: new Date() } });
    return ids.length;
  }

  /** Confirmation email to the registrant and, for teams, every member. */
  async sendConfirmation(registrationId: string, tx: Pick<Db, 'registration' | 'emailOutbox'> = this.db) {
    const reg = await tx.registration.findUniqueOrThrow({ where: { id: registrationId }, include: REG_INCLUDE });
    const recipients = reg.team ? reg.team.members.map((m) => m.user) : [reg.user];
    for (const r of recipients) {
      await this.email.enqueue(
        'registration-confirmed',
        r.email,
        templates.registrationConfirmed(this.brand, {
          name: r.fullName,
          registrationNumber: reg.registrationNumber,
          kind: 'Event',
          item: { title: reg.event.title, startDate: reg.event.startDate, endDate: reg.event.endDate, venue: reg.event.venue },
          teamName: reg.team?.teamName,
          teamCode: reg.team?.teamCode,
          amount: reg.paymentStatus === 'PAID' ? reg.amount : undefined,
        }),
        tx,
      );
    }
  }

  // ── admin ──

  async adminList(q: AdminRegistrationQuery) {
    const where = adminWhere(q);
    const [items, total] = await Promise.all([
      this.db.registration.findMany({ where, include: REG_INCLUDE, ...toSkipTake(q), orderBy: { createdAt: 'desc' } }),
      this.db.registration.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  async exportCsv(q: Omit<AdminRegistrationQuery, 'page' | 'limit'>, ctx: AuditContext) {
    const rows = await this.db.registration.findMany({
      where: adminWhere(q),
      include: { ...REG_INCLUDE, user: { select: { id: true, fullName: true, email: true, phone: true, institution: true, department: true } } },
      orderBy: { createdAt: 'asc' },
      take: 100_000,
    });
    await this.audit.record(ctx, 'registration.exported', 'Registration', null, { count: rows.length, filters: q as Prisma.InputJsonValue });
    const header = ['Registration number', 'Event', 'Type', 'Team', 'Team code', 'Participant', 'Email', 'Phone', 'Institution', 'Department', 'Role in team', 'Registration status', 'Payment status', 'Amount (INR)', 'Registered at'];
    const out: unknown[][] = [];
    for (const r of rows) {
      const base = [r.registrationNumber, r.event.title, r.registrationType, r.team?.teamName, r.team?.teamCode];
      const tail = [r.registrationStatus, r.paymentStatus, (r.amount / 100).toFixed(2), r.createdAt];
      if (r.team) {
        // One row per team member so the sheet lists every participant.
        const people = await this.db.user.findMany({ where: { id: { in: r.team.members.map((m) => m.user.id) } }, select: { id: true, fullName: true, email: true, phone: true, institution: true, department: true } });
        for (const m of r.team.members) {
          const p = people.find((x) => x.id === m.user.id)!;
          out.push([...base, p.fullName, p.email, p.phone, p.institution, p.department, m.memberRole, ...tail]);
        }
      } else {
        out.push([...base, r.user.fullName, r.user.email, r.user.phone, r.user.institution, r.user.department, '', ...tail]);
      }
    }
    return toCsv(header, out);
  }
}

export type AdminRegistrationQuery = Page & {
  eventId?: string;
  status?: RegistrationStatus;
  paymentStatus?: PaymentStatus;
  type?: RegistrationType;
  search?: string;
};

function adminWhere(q: Omit<AdminRegistrationQuery, 'page' | 'limit'>): Prisma.RegistrationWhereInput {
  return {
    ...(q.eventId ? { eventId: q.eventId } : {}),
    ...(q.status ? { registrationStatus: q.status } : {}),
    ...(q.paymentStatus ? { paymentStatus: q.paymentStatus } : {}),
    ...(q.type ? { registrationType: q.type } : {}),
    ...(q.search
      ? {
          OR: [
            { registrationNumber: { contains: q.search, mode: 'insensitive' } },
            { user: { fullName: { contains: q.search, mode: 'insensitive' } } },
            { user: { email: { contains: q.search, mode: 'insensitive' } } },
            { team: { teamName: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
}

/** SELECT ... FOR UPDATE on the event row, then load it. */
export async function lockEvent(tx: Tx, eventId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Event" WHERE id = ${eventId}::uuid FOR UPDATE`;
  if (!rows.length) return null;
  return tx.event.findUnique({ where: { id: eventId } });
}

export async function createWithNumber<T>(create: (num: string) => Promise<T>, kind: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await create(referenceNumber(kind));
    } catch (e) {
      if (attempt < 3 && isUniqueViolation(e, 'registrationNumber')) continue;
      throw e;
    }
  }
}
