import type { Db } from '../../config/database.js';
import type { Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { referenceNumber } from '../../common/utils/crypto.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import type { EmailService } from '../notifications/email.service.js';
import { templates, type Brand } from '../notifications/templates.js';
import type { Storage } from '../uploads/storage.js';
import { renderCertificatePdf } from './pdf.js';

/**
 * Participation certificates for confirmed registrations of events that have
 * ended. Team registrations get one certificate per member.
 */
export class CertificatesService {
  constructor(
    private readonly db: Db,
    private readonly env: Env,
    private readonly storage: Storage,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly brand: Brand,
  ) {}

  private enabled() {
    if (!this.env.CERTIFICATES_ENABLED) throw AppError.unavailable('Certificates are not enabled');
  }

  verifyUrl(num: string) {
    return `${this.env.PUBLIC_API_URL}/api/v1/certificates/verify/${encodeURIComponent(num)}`;
  }

  /** Issue certificates for one registration, or every confirmed registration of an event. Skips ones already issued. */
  async issue(input: { registrationId?: string; eventId?: string }, ctx: AuditContext) {
    this.enabled();
    if (!!input.registrationId === !!input.eventId) throw AppError.badRequest('Pass exactly one of registrationId or eventId');
    const regs = await this.db.registration.findMany({
      where: { ...(input.registrationId ? { id: input.registrationId } : { eventId: input.eventId }), registrationStatus: 'CONFIRMED' },
      include: {
        event: true,
        user: { select: { id: true, fullName: true, email: true } },
        team: { select: { teamName: true, members: { select: { user: { select: { id: true, fullName: true, email: true } } } } } },
        certificates: { select: { userId: true } },
      },
    });
    if (input.registrationId && !regs.length) throw AppError.unprocessable('Certificates can only be issued for confirmed registrations');
    let issued = 0;
    let skipped = 0;
    for (const reg of regs) {
      if (reg.event.status !== 'COMPLETED' && reg.event.endDate > new Date()) throw AppError.unprocessable(`"${reg.event.title}" has not ended yet`);
      const people = reg.team ? reg.team.members.map((m) => m.user) : [reg.user];
      for (const person of people) {
        if (reg.certificates.some((c) => c.userId === person.id)) {
          skipped++;
          continue;
        }
        const issuedAt = new Date();
        const certificateNumber = referenceNumber('CERT');
        const pdf = await renderCertificatePdf({ name: person.fullName, itemTitle: reg.event.title, certificateNumber, issuedAt, verifyUrl: this.verifyUrl(certificateNumber), teamName: reg.team?.teamName });
        const file = await this.storage.save(pdf, { folder: 'certificates', ext: 'pdf', contentType: 'application/pdf' });
        try {
          await this.db.$transaction(async (tx) => {
            const cert = await tx.certificate.create({ data: { userId: person.id, registrationId: reg.id, certificateNumber, certificateUrl: file.url, issuedAt, issuedById: ctx.actorId ?? null } });
            await this.email.enqueue(
              'certificate-available',
              person.email,
              templates.certificateAvailable(this.brand, { name: person.fullName, itemTitle: reg.event.title, certificateNumber, url: file.url, verifyUrl: this.verifyUrl(certificateNumber) }),
              tx,
            );
            await this.audit.record(ctx, 'certificate.issued', 'Certificate', cert.id, { registrationId: reg.id, userId: person.id }, tx);
          });
          issued++;
        } catch (e) {
          if (isUniqueViolation(e)) {
            skipped++;
            continue;
          }
          throw e;
        }
      }
    }
    return { issued, skipped };
  }

  listMine(userId: string) {
    return this.db.certificate.findMany({
      where: { userId },
      orderBy: { issuedAt: 'desc' },
      select: { id: true, certificateNumber: true, certificateUrl: true, issuedAt: true, registration: { select: { registrationNumber: true, event: { select: { title: true, slug: true } } } } },
    });
  }

  /** Public check. Shows only what is needed to confirm authenticity. */
  async verify(certificateNumber: string) {
    const cert = await this.db.certificate.findUnique({
      where: { certificateNumber },
      select: { certificateNumber: true, issuedAt: true, user: { select: { fullName: true } }, registration: { select: { event: { select: { title: true } } } } },
    });
    if (!cert) throw AppError.notFound('Certificate');
    return { valid: true, certificateNumber: cert.certificateNumber, participantName: cert.user.fullName, event: cert.registration.event.title, issuedAt: cert.issuedAt };
  }
}
