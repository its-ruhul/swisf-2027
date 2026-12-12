import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AnyObject, Envelope, IdParams, PaginatedEnvelope, PaginationQuery, ShortText, StringEnum } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';

export const IdempotencyHeaders = Type.Object({
  'idempotency-key': Type.Optional(Type.String({ minLength: 8, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$', description: 'Send a random value (e.g. a UUID) to make retries safe' })),
});

const RegisterBody = Type.Object(
  {
    eventId: Type.String({ format: 'uuid' }),
    teamId: Type.Optional(Type.String({ format: 'uuid', description: 'Required for team events' })),
    details: Type.Optional(
      Type.Record(Type.String({ pattern: '^[a-zA-Z][a-zA-Z0-9_]{0,40}$' }), Type.Union([Type.String({ maxLength: 1000 }), Type.Number(), Type.Boolean()]), {
        maxProperties: 30,
        description: 'Extra participant details the event asks for (year of study, roll number, ...)',
      }),
    ),
  },
  { additionalProperties: false },
);

const RegStatus = StringEnum(['PENDING', 'CONFIRMED', 'CANCELLED']);
const PayStatus = StringEnum(['NOT_REQUIRED', 'PENDING', 'PAID', 'FAILED', 'REFUNDED']);
const RegType = Type.Union([Type.Literal('INDIVIDUAL'), Type.Literal('TEAM')]);

export const AdminRegistrationFilters = Type.Object({
  eventId: Type.Optional(Type.String({ format: 'uuid' })),
  status: Type.Optional(RegStatus),
  paymentStatus: Type.Optional(PayStatus),
  type: Type.Optional(RegType),
  search: Type.Optional(Type.String({ maxLength: 100 })),
});

const registrationsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const { registrations } = app.services;
  const security = [{ bearerAuth: [] }];
  const actor = (req: { auth?: { id: string; role: never } }) => req.auth! as { id: string; role: 'USER' };

  app.post(
    '/registrations',
    { preHandler: app.authenticate, config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { tags: ['Registrations'], summary: 'Register for an event (individual, or a team by its leader)', security, headers: IdempotencyHeaders, body: RegisterBody, response: { 200: Envelope(AnyObject), 201: Envelope(AnyObject) } } },
    async (req, reply) => {
      const { registration, replayed } = await registrations.register(req.auth!.id, req.body, req.headers['idempotency-key']);
      const message = registration.registrationStatus === 'CONFIRMED' ? 'Registration confirmed' : 'Registration created. Complete the payment to confirm it.';
      return reply.code(replayed ? 200 : 201).send(ok(registration, message));
    },
  );

  app.get('/registrations/me', { preHandler: app.authenticate, schema: { tags: ['Registrations'], summary: 'My event registrations (including teams I am in)', security, response: { 200: Envelope(Type.Array(AnyObject)) } } }, async (req) =>
    ok(await registrations.listMine(req.auth!.id)),
  );

  app.get('/registrations/:id', { preHandler: app.authenticate, schema: { tags: ['Registrations'], summary: 'One registration (owner, team member or staff)', security, params: IdParams, response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await registrations.get(req.params.id, actor(req as never))),
  );

  app.patch('/registrations/:id/cancel', { preHandler: app.authenticate, schema: { tags: ['Registrations'], summary: 'Cancel my free or unpaid registration', security, params: IdParams, response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await registrations.cancelByUser(req.params.id, req.auth!.id), 'Registration cancelled'),
  );

  // ── admin ──
  const read = app.authorize('registrations:read');

  app.get('/admin/registrations', { preHandler: read, schema: { tags: ['Registrations', 'Admin'], summary: 'Search and filter registrations', security, querystring: Type.Composite([PaginationQuery, AdminRegistrationFilters]), response: { 200: PaginatedEnvelope(AnyObject) } } }, async (req) =>
    ok(await registrations.adminList(req.query)),
  );

  app.get('/admin/registrations/export', { preHandler: read, schema: { tags: ['Registrations', 'Admin'], summary: 'Export registrations as CSV (one row per participant)', security, querystring: AdminRegistrationFilters, produces: ['text/csv'] } }, async (req, reply) => {
    const csv = await registrations.exportCsv(req.query, { actorId: req.auth?.id, ip: req.ip });
    const stamp = new Date().toISOString().slice(0, 10);
    return reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="swisf-registrations-${stamp}.csv"`).send(csv);
  });

  app.patch(
    '/admin/registrations/:id/cancel',
    { preHandler: app.authorize('registrations:write'), schema: { tags: ['Registrations', 'Admin'], summary: 'Cancel a registration (refund paid ones from Payments)', security, params: IdParams, body: Type.Object({ reason: Type.Optional(ShortText(500)) }, { additionalProperties: false }), response: { 200: Envelope(AnyObject) } } },
    async (req) => ok(await registrations.cancelByAdmin(req.params.id, req.body.reason, { actorId: req.auth?.id, ip: req.ip }), 'Registration cancelled'),
  );
};

export default registrationsRoutes;
