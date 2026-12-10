import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AnyObject, Envelope, IdParams, PaginatedEnvelope, PaginationQuery, ShortText, StringEnum } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';
import { LEAD_KINDS, LeadStatusSchema } from '../leads/leads.schema.js';

const Role = StringEnum(['SUPER_ADMIN', 'ADMIN', 'EVENT_MANAGER', 'REGISTRATION_MANAGER', 'FINANCE_MANAGER', 'USER']);
const KindParams = Type.Object({ kind: StringEnum(LEAD_KINDS) });
const LeadFilters = Type.Object({ status: Type.Optional(LeadStatusSchema), search: Type.Optional(Type.String({ maxLength: 100 })) });

const adminRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const { admin, leads } = app.services;
  const security = [{ bearerAuth: [] }];
  const tags = ['Admin'];
  const ctx = (req: { auth?: { id: string }; ip: string }) => ({ actorId: req.auth?.id, ip: req.ip });

  app.get('/admin/dashboard', { preHandler: app.authorize('dashboard:read'), schema: { tags, summary: 'Headline numbers for the dashboard', security, response: { 200: Envelope(AnyObject) } } }, async () => ok(await admin.dashboard()));

  app.get(
    '/admin/analytics',
    { preHandler: app.authorize('dashboard:read'), schema: { tags, summary: 'Registration, revenue and interest trends', security, querystring: Type.Object({ days: Type.Integer({ minimum: 1, maximum: 365, default: 30 }) }), response: { 200: Envelope(AnyObject) } } },
    async (req) => ok(await admin.analytics(req.query.days)),
  );

  app.get(
    '/admin/participants',
    { preHandler: app.authorize('registrations:read'), schema: { tags, summary: 'People with active registrations', security, querystring: Type.Composite([PaginationQuery, Type.Object({ search: Type.Optional(Type.String({ maxLength: 100 })), eventId: Type.Optional(Type.String({ format: 'uuid' })) })]), response: { 200: PaginatedEnvelope(AnyObject) } } },
    async (req) => ok(await admin.participants(req.query)),
  );

  app.get('/admin/activity-logs', { preHandler: app.authorize('audit:read'), schema: { tags, summary: 'Audit log of sensitive actions', security, querystring: Type.Composite([PaginationQuery, Type.Object({ entity: Type.Optional(ShortText(60)), action: Type.Optional(ShortText(80)), actorId: Type.Optional(Type.String({ format: 'uuid' })) })]), response: { 200: PaginatedEnvelope(AnyObject) } } }, async (req) =>
    ok(await admin.activity(req.query)),
  );

  // Users and roles (super admin only)
  app.get('/admin/users', { preHandler: app.authorize('users:manage'), schema: { tags, summary: 'All accounts', security, querystring: Type.Composite([PaginationQuery, Type.Object({ search: Type.Optional(Type.String({ maxLength: 100 })), role: Type.Optional(Role) })]), response: { 200: PaginatedEnvelope(AnyObject) } } }, async (req) =>
    ok(await admin.users(req.query as never)),
  );
  app.patch('/admin/users/:id/role', { preHandler: app.authorize('users:manage'), schema: { tags, summary: "Change a user's role", security, params: IdParams, body: Type.Object({ role: Role }, { additionalProperties: false }), response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await admin.setRole(req.params.id, req.body.role as never, ctx(req)), 'Role updated'),
  );
  app.patch('/admin/users/:id/status', { preHandler: app.authorize('users:manage'), schema: { tags, summary: 'Activate or deactivate an account', security, params: IdParams, body: Type.Object({ isActive: Type.Boolean() }, { additionalProperties: false }), response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await admin.setActive(req.params.id, req.body.isActive, ctx(req)), req.body.isActive ? 'Account activated' : 'Account deactivated'),
  );

  // Form submissions (interest, schools, sponsorship, contact)
  app.get('/admin/leads/:kind', { preHandler: app.authorize('leads:read'), schema: { tags: [...tags, 'Public forms'], summary: 'Form submissions of one kind', security, params: KindParams, querystring: Type.Composite([PaginationQuery, LeadFilters]), response: { 200: PaginatedEnvelope(AnyObject) } } }, async (req) =>
    ok(await leads.list(req.params.kind, req.query as never)),
  );
  app.get('/admin/leads/:kind/export', { preHandler: app.authorize('leads:read'), schema: { tags: [...tags, 'Public forms'], summary: 'Export submissions as CSV', security, params: KindParams, querystring: LeadFilters, produces: ['text/csv'] } }, async (req, reply) => {
    const csv = await leads.exportCsv(req.params.kind, req.query as never, ctx(req));
    return reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="swisf-${req.params.kind}-${new Date().toISOString().slice(0, 10)}.csv"`).send(csv);
  });
  app.patch('/admin/leads/:kind/:id', { preHandler: app.authorize('leads:write'), schema: { tags: [...tags, 'Public forms'], summary: 'Update the status of a submission', security, params: Type.Composite([KindParams, IdParams]), body: Type.Object({ status: LeadStatusSchema }, { additionalProperties: false }), response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await leads.updateStatus(req.params.kind, req.params.id, req.body.status as never, ctx(req)), 'Status updated'),
  );

  app.post(
    '/admin/notifications/reminders',
    { preHandler: app.authorize('notifications:send'), schema: { tags, summary: 'Email a reminder to everyone confirmed for an event or workshop', security, body: Type.Object({ eventId: Type.Optional(Type.String({ format: 'uuid' })), workshopId: Type.Optional(Type.String({ format: 'uuid' })), message: Type.Optional(ShortText(1000)) }, { additionalProperties: false }), response: { 200: Envelope(AnyObject) } } },
    async (req) => ok(await admin.sendReminders(req.body, req.body.message, ctx(req)), 'Reminders queued'),
  );
};

export default adminRoutes;
