import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './config/database.js';
import type { Env } from './config/env.js';
import { TurnstileVerifier, type CaptchaVerifier } from './common/utils/captcha.js';
import { AdminService } from './modules/admin/admin.service.js';
import { AuditService } from './modules/admin/audit.service.js';
import { AuthService, type SignAccess } from './modules/auth/auth.service.js';
import { CertificatesService } from './modules/certificates/certificates.service.js';
import { EventsService } from './modules/events/events.service.js';
import { LeadsService } from './modules/leads/leads.service.js';
import { createTransport, EmailService, type EmailTransport } from './modules/notifications/email.service.js';
import type { Brand } from './modules/notifications/templates.js';
import { RazorpayGateway, type PaymentGateway } from './modules/payments/gateway.js';
import { PaymentsService } from './modules/payments/payments.service.js';
import { RegistrationsService } from './modules/registrations/registrations.service.js';
import { TeamsService } from './modules/teams/teams.service.js';
import { createStorage, type Storage } from './modules/uploads/storage.js';
import { UsersService } from './modules/users/users.service.js';
import { WorkshopsService } from './modules/workshops/workshops.service.js';

/** Replaceable infrastructure, so tests can inject fakes. */
export type Overrides = {
  emailTransport?: EmailTransport;
  paymentGateway?: PaymentGateway;
  storage?: Storage;
  captcha?: CaptchaVerifier;
};

/** Composition root: every service is created once here, with its dependencies passed in. */
export function createServices(db: Db, env: Env, log: FastifyBaseLogger, signAccess: SignAccess, o: Overrides = {}) {
  const brand: Brand = { siteUrl: env.FRONTEND_URL, contactEmail: env.CONTACT_EMAIL, contactPhone: env.CONTACT_PHONE };
  const emailTransport = o.emailTransport ?? createTransport(env, log);
  const email = new EmailService(db, emailTransport, log);
  const audit = new AuditService(db);
  const storage = o.storage ?? createStorage(env);
  const captcha = o.captcha ?? new TurnstileVerifier(env.TURNSTILE_SECRET);
  const gateway = o.paymentGateway ?? (env.PAYMENTS_ENABLED ? new RazorpayGateway(env) : null);

  const auth = new AuthService(db, env, signAccess, email, audit, brand);
  const users = new UsersService(db);
  const leads = new LeadsService(db, env, email, audit, brand);
  const events = new EventsService(db, env, audit);
  const registrations = new RegistrationsService(db, env, email, audit, brand);
  const teams = new TeamsService(db);
  const workshops = new WorkshopsService(db, env, email, audit, brand);
  const payments = new PaymentsService(db, env, gateway, registrations, workshops, email, audit, brand, log);
  const certificates = new CertificatesService(db, env, storage, email, audit, brand);
  const admin = new AdminService(db, leads, email, audit, brand);

  return { emailTransport, email, audit, storage, captcha, auth, users, leads, events, registrations, teams, workshops, payments, certificates, admin };
}

export type Services = ReturnType<typeof createServices>;
