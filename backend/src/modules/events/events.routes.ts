import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AnyObject, Envelope, IdParams, PaginatedEnvelope, SlugOrIdParams } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';
import { AdminListEventsQuery, CreateEventBody, ListEventsQuery, UpdateEventBody } from './events.schema.js';

const eventsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const { events } = app.services;
  const security = [{ bearerAuth: [] }];
  const ctx = (req: { auth?: { id: string }; ip: string }) => ({ actorId: req.auth?.id, ip: req.ip });
  const manage = app.authorize('events:manage');

  app.get('/events', { schema: { tags: ['Events'], summary: 'Published events with availability (search, filter, sort, paginate)', querystring: ListEventsQuery, response: { 200: PaginatedEnvelope(AnyObject) } } }, async (req) =>
    ok(await events.listPublic(req.query)),
  );

  app.get('/events/categories', { schema: { tags: ['Events'], summary: 'Categories of published events with counts', response: { 200: Envelope(Type.Array(AnyObject)) } } }, async () => ok(await events.categories()));

  app.get('/events/:idOrSlug', { schema: { tags: ['Events'], summary: 'One published event by slug or id, with its schedule and availability', params: SlugOrIdParams, response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await events.getPublic(req.params.idOrSlug)),
  );

  app.get('/events/:idOrSlug/schedule', { schema: { tags: ['Events', 'Schedule'], summary: 'Schedule items for one event', params: SlugOrIdParams, response: { 200: Envelope(Type.Array(AnyObject)) } } }, async (req) => {
    const event = await events.getPublic(req.params.idOrSlug);
    return ok(event.scheduleItems);
  });

  app.post('/events', { preHandler: manage, schema: { tags: ['Events'], summary: 'Create an event', security, body: CreateEventBody, response: { 201: Envelope(AnyObject) } } }, async (req, reply) =>
    reply.code(201).send(ok(await events.create(req.body as never, ctx(req)), 'Event created')),
  );

  app.patch('/events/:id', { preHandler: manage, schema: { tags: ['Events'], summary: 'Update an event', security, params: IdParams, body: UpdateEventBody, response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await events.update(req.params.id, req.body as never, ctx(req)), 'Event updated'),
  );

  app.post('/events/:id/publish', { preHandler: manage, schema: { tags: ['Events'], summary: 'Publish an event', security, params: IdParams, response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await events.setStatus(req.params.id, 'PUBLISHED', ctx(req)), 'Event published'),
  );

  app.post('/events/:id/unpublish', { preHandler: manage, schema: { tags: ['Events'], summary: 'Move an event back to draft', security, params: IdParams, response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await events.setStatus(req.params.id, 'DRAFT', ctx(req)), 'Event unpublished'),
  );

  app.delete('/events/:id', { preHandler: manage, schema: { tags: ['Events'], summary: 'Delete an event (archived instead if it has registrations)', security, params: IdParams, response: { 200: Envelope(Type.Object({ result: Type.String() })) } } }, async (req) => {
    const result = await events.remove(req.params.id, ctx(req));
    return ok({ result }, result === 'archived' ? 'Event has registrations, so it was archived' : 'Event deleted');
  });

  app.get('/admin/events', { preHandler: manage, schema: { tags: ['Events', 'Admin'], summary: 'All events including drafts', security, querystring: AdminListEventsQuery, response: { 200: PaginatedEnvelope(AnyObject) } } }, async (req) =>
    ok(await events.listAdmin(req.query)),
  );

  app.get('/admin/events/:id', { preHandler: manage, schema: { tags: ['Events', 'Admin'], summary: 'One event (any status)', security, params: IdParams, response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await events.getAdmin(req.params.id)),
  );
};

export default eventsRoutes;
