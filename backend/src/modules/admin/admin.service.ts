import type { Prisma, UserRole } from '@prisma/client';
import type { Db } from '../../config/database.js';
import { AppError } from '../../common/errors/app-error.js';
import { paginated, toSkipTake, type Page } from '../../common/utils/http.js';
import { USER_PUBLIC_SELECT } from '../auth/auth.service.js';
import type { EmailService } from '../notifications/email.service.js';
import { templates, type Brand } from '../notifications/templates.js';
import type { LeadsService } from '../leads/leads.service.js';
import type { AuditContext, AuditService } from './audit.service.js';

export class AdminService {
  constructor(
    private readonly db: Db,
    private readonly leads: LeadsService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly brand: Brand,
  ) {}

  async dashboard() {
    const [users, regByStatus, regByType, regByPayment, revenue, refunds, workshopRegs, leadCounts, events, recent] = await Promise.all([
      this.db.user.count({ where: { role: 'USER' } }),
      this.db.registration.groupBy({ by: ['registrationStatus'], _count: true }),
      this.db.registration.groupBy({ by: ['registrationType'], where: { registrationStatus: { not: 'CANCELLED' } }, _count: true }),
      this.db.registration.groupBy({ by: ['paymentStatus'], where: { registrationStatus: { not: 'CANCELLED' } }, _count: true }),
      this.db.payment.aggregate({ where: { status: 'PAID' }, _sum: { amount: true }, _count: true }),
      this.db.payment.aggregate({ where: { status: 'REFUNDED' }, _sum: { refundedAmount: true } }),
      this.db.workshopRegistration.groupBy({ by: ['registrationStatus'], _count: true }),
      this.leads.counts(),
      this.db.event.groupBy({ by: ['status'], _count: true }),
      this.db.auditLog.findMany({ take: 10, orderBy: { createdAt: 'desc' }, include: { actor: { select: { fullName: true, email: true } } } }),
    ]);
    const map = <K extends string>(rows: Array<Record<K, string> & { _count: number }>, key: K) => Object.fromEntries(rows.map((r) => [r[key], r._count]));
    return {
      participants: users,
      registrations: { byStatus: map(regByStatus, 'registrationStatus'), byType: map(regByType, 'registrationType'), byPaymentStatus: map(regByPayment, 'paymentStatus') },
      workshopRegistrations: map(workshopRegs, 'registrationStatus'),
      revenue: { collectedPaise: revenue._sum.amount ?? 0, paidPayments: revenue._count, refundedPaise: refunds._sum.refundedAmount ?? 0, currency: 'INR' },
      leads: leadCounts,
      events: map(events, 'status'),
      recentActivity: recent,
    };
  }

  async analytics(days: number) {
    const since = new Date(Date.now() - days * 86400_000);
    const [daily, revenueDaily, perEvent, perWorkshop, interestDaily] = await Promise.all([
      this.db.$queryRaw<Array<{ day: string; count: bigint }>>`
        SELECT to_char(date_trunc('day', "createdAt" AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS day, COUNT(*) AS count
        FROM "Registration" WHERE "createdAt" >= ${since} AND "registrationStatus" <> 'CANCELLED' GROUP BY 1 ORDER BY 1`,
      this.db.$queryRaw<Array<{ day: string; amount: bigint }>>`
        SELECT to_char(date_trunc('day', "paidAt" AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS day, SUM(amount) AS amount
        FROM "Payment" WHERE "paidAt" >= ${since} AND status = 'PAID' GROUP BY 1 ORDER BY 1`,
      this.db.$queryRaw<Array<{ eventId: string; title: string; confirmed: bigint; pending: bigint; capacity: number | null }>>`
        SELECT e.id AS "eventId", e.title, e."maxParticipants" AS capacity,
          COUNT(r.id) FILTER (WHERE r."registrationStatus" = 'CONFIRMED') AS confirmed,
          COUNT(r.id) FILTER (WHERE r."registrationStatus" = 'PENDING') AS pending
        FROM "Event" e LEFT JOIN "Registration" r ON r."eventId" = e.id
        WHERE e.status <> 'ARCHIVED' GROUP BY e.id ORDER BY e."startDate"`,
      this.db.$queryRaw<Array<{ workshopId: string; title: string; confirmed: bigint; capacity: number | null }>>`
        SELECT w.id AS "workshopId", w.title, w.capacity,
          COUNT(r.id) FILTER (WHERE r."registrationStatus" = 'CONFIRMED') AS confirmed
        FROM "Workshop" w LEFT JOIN "WorkshopRegistration" r ON r."workshopId" = w.id
        WHERE w.status <> 'ARCHIVED' GROUP BY w.id ORDER BY w."startTime"`,
      this.db.$queryRaw<Array<{ day: string; count: bigint }>>`
        SELECT to_char(date_trunc('day', "createdAt" AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS day, COUNT(*) AS count
        FROM "InterestRegistration" WHERE "createdAt" >= ${since} GROUP BY 1 ORDER BY 1`,
    ]);
    const n = (v: bigint | number | null) => Number(v ?? 0);
    return {
      days,
      registrationsPerDay: daily.map((d) => ({ day: d.day, count: n(d.count) })),
      revenuePerDay: revenueDaily.map((d) => ({ day: d.day, amountPaise: n(d.amount) })),
      interestPerDay: interestDaily.map((d) => ({ day: d.day, count: n(d.count) })),
      perEvent: perEvent.map((e) => ({ ...e, confirmed: n(e.confirmed), pending: n(e.pending) })),
      perWorkshop: perWorkshop.map((w) => ({ ...w, confirmed: n(w.confirmed) })),
    };
  }

  /** Participants = accounts with at least one registration (own or via a team). */
  async participants(q: Page & { search?: string; eventId?: string }) {
    const regFilter: Prisma.RegistrationWhereInput = { registrationStatus: { not: 'CANCELLED' }, ...(q.eventId ? { eventId: q.eventId } : {}) };
    const where: Prisma.UserWhereInput = {
      OR: [{ registrations: { some: regFilter } }, { teamMemberships: { some: { team: { registrations: { some: regFilter } } } } }, ...(q.eventId ? [] : [{ workshopRegistrations: { some: { registrationStatus: { not: 'CANCELLED' as const } } } }])],
      ...(q.search ? { AND: [{ OR: [{ fullName: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }, { institution: { contains: q.search, mode: 'insensitive' } }] }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.user.findMany({ where, select: { ...USER_PUBLIC_SELECT, _count: { select: { registrations: true, workshopRegistrations: true, teamMemberships: true } } }, ...toSkipTake(q), orderBy: { fullName: 'asc' } }),
      this.db.user.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  async users(q: Page & { search?: string; role?: UserRole }) {
    const where: Prisma.UserWhereInput = {
      ...(q.role ? { role: q.role } : {}),
      ...(q.search ? { OR: [{ fullName: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.user.findMany({ where, select: { ...USER_PUBLIC_SELECT, isActive: true, lastLoginAt: true }, ...toSkipTake(q), orderBy: { createdAt: 'desc' } }),
      this.db.user.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  async setRole(userId: string, role: UserRole, ctx: AuditContext) {
    if (userId === ctx.actorId) throw AppError.conflict('You cannot change your own role');
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (!user) throw AppError.notFound('User');
    if (user.role === 'SUPER_ADMIN' && role !== 'SUPER_ADMIN') {
      const supers = await this.db.user.count({ where: { role: 'SUPER_ADMIN', isActive: true } });
      if (supers <= 1) throw AppError.conflict('There must be at least one super admin');
    }
    const updated = await this.db.user.update({ where: { id: userId }, data: { role }, select: USER_PUBLIC_SELECT });
    await this.audit.record(ctx, 'user.role_changed', 'User', userId, { from: user.role, to: role });
    return updated;
  }

  async setActive(userId: string, isActive: boolean, ctx: AuditContext) {
    if (userId === ctx.actorId) throw AppError.conflict('You cannot deactivate yourself');
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (!user) throw AppError.notFound('User');
    if (!isActive && user.role === 'SUPER_ADMIN') {
      const supers = await this.db.user.count({ where: { role: 'SUPER_ADMIN', isActive: true } });
      if (supers <= 1) throw AppError.conflict('There must be at least one active super admin');
    }
    const updated = await this.db.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id: userId }, data: { isActive }, select: { ...USER_PUBLIC_SELECT, isActive: true } });
      if (!isActive) await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      return u;
    });
    await this.audit.record(ctx, isActive ? 'user.activated' : 'user.deactivated', 'User', userId);
    return updated;
  }

  async activity(q: Page & { entity?: string; actorId?: string; action?: string }) {
    const where: Prisma.AuditLogWhereInput = {
      ...(q.entity ? { entity: q.entity } : {}),
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.action ? { action: { startsWith: q.action } } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.auditLog.findMany({ where, include: { actor: { select: { id: true, fullName: true, email: true } } }, ...toSkipTake(q), orderBy: { createdAt: 'desc' } }),
      this.db.auditLog.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  /** Queue reminder emails to everyone confirmed for an event or workshop. */
  async sendReminders(target: { eventId?: string; workshopId?: string }, message: string | undefined, ctx: AuditContext) {
    if (!!target.eventId === !!target.workshopId) throw AppError.badRequest('Pass exactly one of eventId or workshopId');
    let queued = 0;
    if (target.eventId) {
      const event = await this.db.event.findUnique({ where: { id: target.eventId } });
      if (!event) throw AppError.notFound('Event');
      const regs = await this.db.registration.findMany({
        where: { eventId: event.id, registrationStatus: 'CONFIRMED' },
        include: { user: { select: { fullName: true, email: true } }, team: { select: { members: { select: { user: { select: { fullName: true, email: true } } } } } } },
      });
      for (const r of regs) {
        for (const person of r.team ? r.team.members.map((m) => m.user) : [r.user]) {
          await this.email.enqueue('event-reminder', person.email, templates.reminder(this.brand, { name: person.fullName, registrationNumber: r.registrationNumber, kind: 'Event', item: { title: event.title, startDate: event.startDate, venue: event.venue }, message }));
          queued++;
        }
      }
    } else {
      const w = await this.db.workshop.findUnique({ where: { id: target.workshopId! } });
      if (!w) throw AppError.notFound('Workshop');
      const regs = await this.db.workshopRegistration.findMany({ where: { workshopId: w.id, registrationStatus: 'CONFIRMED' }, include: { user: { select: { fullName: true, email: true } } } });
      for (const r of regs) {
        await this.email.enqueue('workshop-reminder', r.user.email, templates.reminder(this.brand, { name: r.user.fullName, registrationNumber: r.registrationNumber, kind: 'Workshop', item: { title: w.title, startDate: w.startTime, venue: w.venue }, message }));
        queued++;
      }
    }
    await this.audit.record(ctx, 'notification.reminders_sent', target.eventId ? 'Event' : 'Workshop', target.eventId ?? target.workshopId, { queued });
    return { queued };
  }
}
