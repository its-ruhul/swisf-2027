import type { Event, EventStatus, Prisma } from '@prisma/client';
import type { Db } from '../../config/database.js';
import type { Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { paginated, toSkipTake, type Page } from '../../common/utils/http.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import { slugify } from '../../common/utils/slug.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import { availability, holdingSeat } from '../registrations/availability.js';

export const PUBLIC_EVENT_STATUSES: EventStatus[] = ['PUBLISHED', 'REGISTRATION_CLOSED', 'COMPLETED'];

type ListQuery = Page & { search?: string; category?: string; upcoming?: boolean; sort?: 'startDate' | 'title' | 'createdAt' | 'registrationEnd'; order?: 'asc' | 'desc'; status?: EventStatus };

type EventInput = Partial<Omit<Event, 'id' | 'createdAt' | 'updatedAt' | 'startDate' | 'endDate' | 'registrationStart' | 'registrationEnd'>> & {
  startDate?: string;
  endDate?: string;
  registrationStart?: string | null;
  registrationEnd?: string | null;
};

export class EventsService {
  constructor(
    private readonly db: Db,
    private readonly env: Env,
    private readonly audit: AuditService,
  ) {}

  async listPublic(q: ListQuery) {
    return this.list({ ...q, status: undefined }, { status: { in: PUBLIC_EVENT_STATUSES } });
  }

  async listAdmin(q: ListQuery) {
    return this.list(q, q.status ? { status: q.status } : {});
  }

  async categories() {
    const rows = await this.db.event.groupBy({ by: ['category'], where: { status: { in: PUBLIC_EVENT_STATUSES } }, _count: true, orderBy: { category: 'asc' } });
    return rows.map((r) => ({ category: r.category, count: r._count }));
  }

  async getPublic(idOrSlug: string) {
    const event = await this.db.event.findFirst({
      where: { status: { in: PUBLIC_EVENT_STATUSES }, ...(isUuid(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug }) },
      include: { scheduleItems: { where: { isPublished: true }, orderBy: { startTime: 'asc' } } },
    });
    if (!event) throw AppError.notFound('Event');
    return this.withAvailability([event]).then((r) => r[0]!);
  }

  async getAdmin(id: string) {
    const event = await this.db.event.findUnique({ where: { id } });
    if (!event) throw AppError.notFound('Event');
    return this.withAvailability([event]).then((r) => r[0]!);
  }

  async create(input: EventInput & { title: string; description: string; category: string; startDate: string; endDate: string }, ctx: AuditContext) {
    const data = this.normalise(input);
    this.validate(data);
    const slug = input.slug ?? (await this.uniqueSlug(input.title));
    try {
      const event = await this.db.event.create({ data: { ...(data as Prisma.EventCreateInput), slug } });
      await this.audit.record(ctx, 'event.created', 'Event', event.id, { title: event.title });
      return event;
    } catch (e) {
      if (isUniqueViolation(e, 'slug')) throw AppError.conflict('Another event already uses this slug', 'SLUG_TAKEN');
      throw e;
    }
  }

  async update(id: string, input: EventInput, ctx: AuditContext) {
    const existing = await this.db.event.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound('Event');
    const data = this.normalise(input);
    this.validate({ ...existing, ...data });
    const registered = await this.db.registration.count({ where: { eventId: id, registrationStatus: { not: 'CANCELLED' } } });
    if (registered > 0) {
      if (data.registrationFee !== undefined && data.registrationFee !== existing.registrationFee)
        throw AppError.conflict('The fee cannot change once people have registered');
      if (data.isTeamEvent !== undefined && data.isTeamEvent !== existing.isTeamEvent)
        throw AppError.conflict('An event cannot switch between individual and team once people have registered');
      if (data.maxParticipants !== undefined && data.maxParticipants !== null && data.maxParticipants < registered)
        throw AppError.conflict(`Capacity cannot be lower than the ${registered} existing registrations`);
    }
    try {
      const event = await this.db.event.update({ where: { id }, data });
      await this.audit.record(ctx, 'event.updated', 'Event', id, { fields: Object.keys(data) });
      return event;
    } catch (e) {
      if (isUniqueViolation(e, 'slug')) throw AppError.conflict('Another event already uses this slug', 'SLUG_TAKEN');
      throw e;
    }
  }

  async setStatus(id: string, status: EventStatus, ctx: AuditContext) {
    const event = await this.db.event.update({ where: { id }, data: { status } }).catch(() => {
      throw AppError.notFound('Event');
    });
    await this.audit.record(ctx, 'event.status_changed', 'Event', id, { status });
    return event;
  }

  /** Events with registrations are archived instead of deleted, to keep the records. */
  async remove(id: string, ctx: AuditContext): Promise<'deleted' | 'archived'> {
    const event = await this.db.event.findUnique({ where: { id }, include: { _count: { select: { registrations: true, teams: true } } } });
    if (!event) throw AppError.notFound('Event');
    if (event._count.registrations > 0 || event._count.teams > 0) {
      await this.db.event.update({ where: { id }, data: { status: 'ARCHIVED' } });
      await this.audit.record(ctx, 'event.archived', 'Event', id);
      return 'archived';
    }
    await this.db.event.delete({ where: { id } });
    await this.audit.record(ctx, 'event.deleted', 'Event', id, { title: event.title });
    return 'deleted';
  }

  // ── helpers ──

  private async list(q: ListQuery, base: Prisma.EventWhereInput) {
    const where: Prisma.EventWhereInput = {
      ...base,
      ...(q.category ? { category: { equals: q.category, mode: 'insensitive' } } : {}),
      ...(q.upcoming ? { endDate: { gte: new Date() } } : {}),
      ...(q.search
        ? {
            OR: [
              { title: { contains: q.search, mode: 'insensitive' } },
              { summary: { contains: q.search, mode: 'insensitive' } },
              { description: { contains: q.search, mode: 'insensitive' } },
              { category: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.db.event.findMany({ where, ...toSkipTake(q), orderBy: [{ [q.sort ?? 'startDate']: q.order ?? 'asc' }, { id: 'asc' }] }),
      this.db.event.count({ where }),
    ]);
    return paginated(await this.withAvailability(items), total, q);
  }

  private async withAvailability<T extends Event>(events: T[]) {
    if (!events.length) return [];
    const counts = await this.db.registration.groupBy({
      by: ['eventId'],
      where: { eventId: { in: events.map((e) => e.id) }, ...holdingSeat(this.env.PAYMENT_HOLD_MINUTES) },
      _count: true,
    });
    const byId = new Map(counts.map((c) => [c.eventId, c._count]));
    return events.map((e) => ({
      ...e,
      availability: availability({ ...e, startAt: e.startDate }, e.maxParticipants, byId.get(e.id) ?? 0),
    }));
  }

  private normalise(input: EventInput) {
    const out: Record<string, unknown> = { ...input };
    for (const k of ['startDate', 'endDate', 'registrationStart', 'registrationEnd'] as const) {
      if (typeof input[k] === 'string') out[k] = new Date(input[k] as string);
    }
    if (input.isTeamEvent === false) {
      out.minTeamSize = 1;
      out.maxTeamSize = 1;
    }
    return out as Prisma.EventUpdateInput & { registrationFee?: number; isTeamEvent?: boolean; maxParticipants?: number | null };
  }

  private validate(d: Record<string, unknown>) {
    const errors: Array<{ field: string; message: string }> = [];
    const date = (k: string) => (d[k] ? new Date(d[k] as string | Date) : null);
    const [start, end, regStart, regEnd] = [date('startDate'), date('endDate'), date('registrationStart'), date('registrationEnd')];
    if (start && end && end < start) errors.push({ field: 'endDate', message: 'Must be after startDate' });
    if (regStart && regEnd && regEnd < regStart) errors.push({ field: 'registrationEnd', message: 'Must be after registrationStart' });
    if (regEnd && end && regEnd > end) errors.push({ field: 'registrationEnd', message: 'Must be before the event ends' });
    const min = Number(d.minTeamSize ?? 1);
    const max = Number(d.maxTeamSize ?? 1);
    if (d.isTeamEvent && max < 2) errors.push({ field: 'maxTeamSize', message: 'Team events need a maximum team size of at least 2' });
    if (max < min) errors.push({ field: 'maxTeamSize', message: 'Must be at least minTeamSize' });
    if (errors.length) throw AppError.badRequest('Validation failed', errors);
  }

  private async uniqueSlug(title: string) {
    const base = slugify(title) || 'event';
    for (let i = 0; i < 50; i++) {
      const slug = i === 0 ? base : `${base}-${i + 1}`;
      if (!(await this.db.event.findUnique({ where: { slug }, select: { id: true } }))) return slug;
    }
    return `${base}-${Date.now()}`;
  }
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
