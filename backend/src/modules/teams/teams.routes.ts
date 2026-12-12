import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AnyObject, Email, Envelope, IdParams, MessageOnly, ShortText } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';

const teamsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const { teams } = app.services;
  const security = [{ bearerAuth: [] }];
  const tags = ['Teams'];
  app.addHook('preHandler', app.authenticate);

  app.post('/teams', { schema: { tags, summary: 'Create a team for a team event (you become its leader)', security, body: Type.Object({ eventId: Type.String({ format: 'uuid' }), teamName: ShortText(80, 2) }, { additionalProperties: false }), response: { 201: Envelope(AnyObject) } } }, async (req, reply) =>
    reply.code(201).send(ok(await teams.create(req.auth!.id, req.body), 'Team created. Share the team code with your members.')),
  );

  app.get('/teams/me', { schema: { tags, summary: 'Teams I belong to', security, response: { 200: Envelope(Type.Array(AnyObject)) } } }, async (req) => ok(await teams.listMine(req.auth!.id)));

  app.post('/teams/join', { schema: { tags, summary: 'Join a team with its team code', security, body: Type.Object({ teamCode: Type.String({ minLength: 6, maxLength: 12 }) }, { additionalProperties: false }), response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await teams.joinByCode(req.auth!.id, req.body.teamCode), 'Joined the team'),
  );

  app.get('/teams/:id', { schema: { tags, summary: 'Team details (members and staff only)', security, params: IdParams, response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await teams.get(req.params.id, req.auth! as never)),
  );

  app.delete('/teams/:id', { schema: { tags, summary: 'Delete an unregistered team (leader only)', security, params: IdParams, response: { 200: MessageOnly } } }, async (req) => {
    await teams.remove(req.params.id, req.auth!.id);
    return ok(null, 'Team deleted');
  });

  app.post('/teams/:id/members', { schema: { tags, summary: 'Add a member by email (leader only; they need an account)', security, params: IdParams, body: Type.Object({ email: Email }, { additionalProperties: false }), response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await teams.addMember(req.params.id, req.auth!.id, req.body.email), 'Member added'),
  );

  app.delete('/teams/:id/members/:memberId', { schema: { tags, summary: 'Remove a member (leader), or leave the team (yourself)', security, params: Type.Object({ id: Type.String({ format: 'uuid' }), memberId: Type.String({ format: 'uuid' }) }), response: { 200: Envelope(AnyObject) } } }, async (req) =>
    ok(await teams.removeMember(req.params.id, req.params.memberId, req.auth!.id), 'Member removed'),
  );
};

export default teamsRoutes;
