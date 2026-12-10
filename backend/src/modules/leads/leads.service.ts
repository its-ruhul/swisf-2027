import type { LeadStatus, Prisma } from '@prisma/client';
import type { Db } from '../../config/database.js';
import type { Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { normaliseEmail, referenceNumber } from '../../common/utils/crypto.js';
import { toCsv } from '../../common/utils/csv.js';
import { paginated, toSkipTake, type Page } from '../../common/utils/http.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import type { EmailService } from '../notifications/email.service.js';
import { templates, type Brand } from '../notifications/templates.js';
import type { LeadKind } from './leads.schema.js';

type Strip<T> = Omit<T, 'nickname' | 'captchaToken'>;

/**
 * Public form submissions that replace the site's Google Forms and mailto
 * links: interest registration, Project Sunray schools, sponsorship and contact.
 */
export class LeadsService {
  constructor(
    private readonly db: Db,
    private readonly env: Env,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly brand: Brand,
  ) {}

  /** Resubmitting with the same email updates the existing interest record instead of duplicating it. */
  async submitInterest(input: Strip<{ fullName: string; email: string; phone?: string; category: string; organisation?: string; city?: string; state?: string; message?: string; consent: true }>) {
    const email = normaliseEmail(input.email);
    const data = { ...input, email };
    const existing = await this.db.interestRegistration.findUnique({ where: { email } });
    const row = existing
      ? await this.db.interestRegistration.update({ where: { email }, data: { ...data, submissions: { increment: 1 } } })
      : await this.createWithReference((ref) => this.db.interestRegistration.create({ data: { ...data, referenceNumber: ref } }), 'INT', email).catch(async (e) => {
          // Two simultaneous first submissions: the loser updates the winner's row.
          if (isUniqueViolation(e, 'email')) return this.db.interestRegistration.update({ where: { email }, data: { ...data, submissions: { increment: 1 } } });
          throw e;
        });
    await this.notify('interest registration', row.referenceNumber, row.fullName, email, [
      ['Name', row.fullName],
      ['Email', email],
      ['Phone', row.phone],
      ['Category', row.category],
      ['Organisation', row.organisation],
      ['City / State', [row.city, row.state].filter(Boolean).join(', ')],
      ['Message', row.message],
    ]);
    return row;
  }

  async submitSchool(input: Strip<{ schoolName: string; board?: string; address?: string; city: string; state: string; contactName: string; contactRole?: string; email: string; phone: string; expectedStudents?: number; gradeRange?: string; message?: string }>) {
    const email = normaliseEmail(input.email);
    const row = await this.createWithReference((ref) => this.db.schoolRegistration.create({ data: { ...input, email, referenceNumber: ref } }), 'SCH').catch((e) => {
      if (isUniqueViolation(e, 'schoolName')) throw AppError.conflict('This school has already been registered with this email. The Project Sunray team will be in touch.', 'DUPLICATE_SCHOOL');
      throw e;
    });
    await this.notify('Project Sunray school registration', row.referenceNumber, row.contactName, email, [
      ['School', row.schoolName],
      ['Board', row.board],
      ['City / State', `${row.city}, ${row.state}`],
      ['Contact', `${row.contactName}${row.contactRole ? ` (${row.contactRole})` : ''}`],
      ['Email', email],
      ['Phone', row.phone],
      ['Expected students', row.expectedStudents],
      ['Grades', row.gradeRange],
      ['Message', row.message],
    ]);
    return row;
  }

  async submitSponsorship(input: Strip<{ organisation: string; contactName: string; email: string; phone?: string; website?: string; tierId?: string; budgetRange?: string; message?: string }>) {
    const email = normaliseEmail(input.email);
    let tierName: string | null = null;
    if (input.tierId) {
      const tier = await this.db.sponsorTier.findUnique({ where: { id: input.tierId } });
      if (!tier) throw AppError.badRequest('Unknown partner category', [{ field: 'tierId', message: 'Not found' }]);
      tierName = tier.name;
    }
    const row = await this.createWithReference((ref) => this.db.sponsorshipEnquiry.create({ data: { ...input, email, referenceNumber: ref } }), 'SPN');
    await this.notify('sponsorship enquiry', row.referenceNumber, row.contactName, email, [
      ['Organisation', row.organisation],
      ['Contact', row.contactName],
      ['Email', email],
      ['Phone', row.phone],
      ['Website', row.website],
      ['Interested in', tierName],
      ['Budget', row.budgetRange],
      ['Message', row.message],
    ]);
    return row;
  }

  async submitContact(input: Strip<{ name: string; email: string; subject: string; message: string }>) {
    const email = normaliseEmail(input.email);
    const row = await this.db.contactMessage.create({ data: { ...input, email } });
    const ref = `MSG-${row.id.slice(0, 8).toUpperCase()}`;
    await this.notify('contact message', ref, row.name, email, [
      ['Name', row.name],
      ['Email', email],
      ['Subject', row.subject],
      ['Message', row.message],
    ]);
    return { ...row, referenceNumber: ref };
  }

  // ── admin ──

  async list(kind: LeadKind, q: Page & { status?: LeadStatus; search?: string }) {
    const where = this.where(kind, q);
    const { skip, take } = toSkipTake(q);
    const delegate = this.delegate(kind);
    const [items, total] = await Promise.all([
      delegate.findMany({ where, skip, take, orderBy: { createdAt: 'desc' } }),
      delegate.count({ where }),
    ]);
    return paginated(items as unknown[], total, q);
  }

  async updateStatus(kind: LeadKind, id: string, status: LeadStatus, ctx: AuditContext) {
    const delegate = this.delegate(kind);
    const existing = await delegate.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound('Submission');
    const row = await delegate.update({ where: { id }, data: { status } });
    await this.audit.record(ctx, 'lead.status_changed', kind, id, { from: (existing as { status: string }).status, to: status });
    return row;
  }

  async exportCsv(kind: LeadKind, q: { status?: LeadStatus; search?: string }, ctx: AuditContext) {
    const rows = (await this.delegate(kind).findMany({ where: this.where(kind, q), orderBy: { createdAt: 'asc' }, take: 50_000 })) as Array<Record<string, unknown>>;
    await this.audit.record(ctx, 'lead.exported', kind, null, { count: rows.length });
    const columns: Record<LeadKind, string[]> = {
      interest: ['referenceNumber', 'fullName', 'email', 'phone', 'category', 'organisation', 'city', 'state', 'message', 'status', 'submissions', 'createdAt'],
      schools: ['referenceNumber', 'schoolName', 'board', 'address', 'city', 'state', 'contactName', 'contactRole', 'email', 'phone', 'expectedStudents', 'gradeRange', 'message', 'status', 'createdAt'],
      sponsorship: ['referenceNumber', 'organisation', 'contactName', 'email', 'phone', 'website', 'tierId', 'budgetRange', 'message', 'status', 'createdAt'],
      contact: ['id', 'name', 'email', 'subject', 'message', 'status', 'createdAt'],
    };
    const cols = columns[kind];
    return toCsv(cols, rows.map((r) => cols.map((c) => r[c])));
  }

  async counts() {
    const [interest, schools, sponsorship, contact] = await Promise.all([
      this.db.interestRegistration.count(),
      this.db.schoolRegistration.count(),
      this.db.sponsorshipEnquiry.count(),
      this.db.contactMessage.count({ where: { status: 'NEW' } }),
    ]);
    return { interest, schools, sponsorship, unreadContact: contact };
  }

  // ── helpers ──

  private delegate(kind: LeadKind): {
    findMany(a: unknown): Promise<unknown[]>;
    count(a: unknown): Promise<number>;
    findUnique(a: unknown): Promise<unknown>;
    update(a: unknown): Promise<unknown>;
  } {
    const map = {
      interest: this.db.interestRegistration,
      schools: this.db.schoolRegistration,
      sponsorship: this.db.sponsorshipEnquiry,
      contact: this.db.contactMessage,
    } as const;
    return map[kind] as never;
  }

  private where(kind: LeadKind, q: { status?: LeadStatus; search?: string }) {
    const contains = q.search ? { contains: q.search, mode: 'insensitive' as Prisma.QueryMode } : undefined;
    const fields: Record<LeadKind, string[]> = {
      interest: ['fullName', 'email', 'organisation', 'referenceNumber', 'city'],
      schools: ['schoolName', 'contactName', 'email', 'city', 'referenceNumber'],
      sponsorship: ['organisation', 'contactName', 'email', 'referenceNumber'],
      contact: ['name', 'email', 'subject'],
    };
    return {
      ...(q.status ? { status: q.status } : {}),
      ...(contains ? { OR: fields[kind].map((f) => ({ [f]: contains })) } : {}),
    };
  }

  private async createWithReference<T>(create: (ref: string) => Promise<T>, kind: string, _email?: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await create(referenceNumber(kind));
      } catch (e) {
        if (attempt < 3 && isUniqueViolation(e, 'referenceNumber')) continue;
        throw e;
      }
    }
  }

  private async notify(kind: string, ref: string, name: string, email: string, fields: Array<[string, string | number | null | undefined]>) {
    await this.email.enqueue('lead-ack', email, templates.leadAcknowledgement(this.brand, { name, kind, referenceNumber: ref }));
    if (this.env.ORGANISER_EMAIL) {
      for (const to of this.env.ORGANISER_EMAIL.split(',').map((s) => s.trim()).filter(Boolean)) {
        await this.email.enqueue('organiser-alert', to, templates.organiserAlert(this.brand, { kind, referenceNumber: ref, fields }));
      }
    }
  }
}
