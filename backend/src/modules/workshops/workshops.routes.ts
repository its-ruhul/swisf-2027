import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AnyObject, DateTime, Envelope, IdParams, Nullable, PaginatedEnvelope, PaginationQuery, ShortText, SlugOrIdParams } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';
import { EventStatusSchema } from '../events/events.schema.js';
import { IdempotencyHeaders } from '../registrations/registrations.routes.js';

const CreateWorkshopBody = Type.Object(
  {
    title: ShortText(200, 3),
    slug: Type.Optional(Type.String({ pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$', maxLength: 120 })),
    description: ShortText(20000),
    speakerId: Type.Optional(Nullable(Type.String({ format: 'uuid' }))),
    venue: Type.Optional(Nullable(ShortText(200))),
    startTime: DateTime,
    endTime: DateTime,
    fee: Type.Optional(Type.Integer({ minimum: 0, maximum: 10_000_000, description: 'In paise. 0 = free.' })),
    capacity: Type.Optional(Nullable(Type.Integer({ minimum: 1, maximum: 100000 }))),
    status: Type.Optional(EventStatusSchema),
  },
  { additionalProperties: false },
);

const workshopsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const { workshops } = app.services;
  const security = [{ bearerAuth: [] }];
  const tags = ['Workshops'];
  const ctx = (req: { auth?: { id: string }; ip: string }) => ({ actorId: req.auth?.id, ip: req.ip });
  const manage = app.authorize('events:manage');

  app.get('/workshops', { schema: { tags, summary: 'Published workshops with availability', querystring: Type.Composite([PaginationQuery, Type.Object({ search: Type.Optional(Type.String({ maxLength: 100 })), upcoming: Type.Optional(Type.Boolean()) })]), response: { 200: PaginatedEnvelope(AnyObject) } } }, async (req) =>
    ok(await workshops.listPublic(req.query)),
  );

  // Declared before /workshops/:idOrSlug so "registrations" is not taken for a slug.
  app.get('/workshops/registrations/me', { preHandler: app.authenticate, schema: { tags, summary: 'My workshop registrations', security, response: { 200: Envelope(Type.Array(AnyObject)) } } }, async (req) =>
    ok(await workshops.listMine(req.auth!.id)),
  );

  app.get('/workshops/registrations/:id', { preHandler: app.authenticate, schema: { tags, summary: 'One workshop registration', security, params: IdParams, response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await workshops.getRegistration(req.params.id, req.auth! as never)),
  );

  app.patch('/workshops/registrations/:id/cancel', { preHandler: app.authenticate, schema: { tags, summary: 'Cancel my free or unpaid workshop registration', security, params: IdParams, response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await workshops.cancel(req.params.id, { id: req.auth!.id, isAdmin: false }), 'Workshop registration cancelled'),
  );

  app.get('/workshops/:idOrSlug', { schema: { tags, summary: 'One published workshop', params: SlugOrIdParams, response: { 200: Envelope(AnyObject) } } }, async (req) => ok(await workshops.getPublic(req.params.idOrSlug)));

  app.post('/workshops/:id/register', { preHandler: app.authenticate, config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { tags, summary: 'Register for a workshop', security, params: IdParams, headers: IdempotencyHeaders, response: { 200: Envelope(AnyObject), 201: Envelope(AnyObject) } } }, async (req, reply) => {
    const { registration, replayed } = await workshops.register(req.auth!.id, req.params.id, req.headers['idempotency-key']);
    return reply.code(replayed ? 200 : 201).send(ok(registration, registration.registrationStatus === 'CONFIRMED' ? 'Registration confirmed' : 'Registration created. Complete the payment to confirm it.'));
  });

  app.post('/workshops', { preHandler: manage, schema: { tags, summary: 'Create a workshop', security, body: CreateWorkshopBody, response: { 201: Envelope(AnyObject) } } }, async (req, reply) =>
    reply.code(201).send(ok(await workshops.create(req.body, ctx(req)), 'Workshop created')),
  );

  app.patch('/workshops/:id', { preHandler: manage, schema: { tags, summary: 'Update a workshop', security, params: IdParams, body: Type.Partial(CreateWorkshopBody, { additionalProperties: false, minProperties: 1 }), response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await workshops.update(req.params.id, req.body, ctx(req)), 'Workshop updated'),
  );

  app.delete('/workshops/:id', { preHandler: manage, schema: { tags, summary: 'Delete a workshop (archived if it has registrations)', security, params: IdParams, response: { 200: Envelope(Type.Object({ result: Type.String() })) } } }, async (req) => {
    const result = await workshops.remove(req.params.id, ctx(req));
    return ok({ result }, result === 'archived' ? 'Workshop has registrations, so it was archived' : 'Workshop deleted');
  });

  app.get('/admin/workshops', { preHandler: manage, schema: { tags: [...tags, 'Admin'], summary: 'All workshops including drafts', security, querystring: Type.Composite([PaginationQuery, Type.Object({ status: Type.Optional(EventStatusSchema) })]), response: { 200: PaginatedEnvelope(AnyObject) } } }, async (req) =>
    ok(await workshops.listAdmin(req.query)),
  );

  app.patch('/admin/workshops/registrations/:id/cancel', { preHandler: app.authorize('registrations:write'), schema: { tags: [...tags, 'Admin'], summary: 'Cancel a workshop registration', security, params: IdParams, body: Type.Object({ reason: Type.Optional(ShortText(500)) }, { additionalProperties: false }), response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await workshops.cancel(req.params.id, { id: req.auth!.id, isAdmin: true }, req.body.reason, ctx(req)), 'Workshop registration cancelled'),
  );
};

export default workshopsRoutes;
