import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AnyObject, DateOut, Envelope } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';

const certificatesRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const { certificates } = app.services;
  const tags = ['Certificates'];

  app.get('/certificates/me', { preHandler: app.authenticate, schema: { tags, summary: 'My certificates', security: [{ bearerAuth: [] }], response: { 200: Envelope(Type.Array(AnyObject)) } } }, async (req) =>
    ok(await certificates.listMine(req.auth!.id)),
  );

  app.get(
    '/certificates/verify/:certificateNumber',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags,
        summary: 'Public certificate check (minimum details only)',
        params: Type.Object({ certificateNumber: Type.String({ pattern: '^SW27-CERT-[0-9A-Z]{8}$' }) }),
        response: { 200: Envelope(Type.Object({ valid: Type.Boolean(), certificateNumber: Type.String(), participantName: Type.String(), event: Type.String(), issuedAt: DateOut })) },
      },
    },
    async (req) => ok(await certificates.verify(req.params.certificateNumber), 'Certificate is valid'),
  );

  app.post(
    '/admin/certificates',
    {
      preHandler: app.authorize('certificates:issue'),
      schema: {
        tags: [...tags, 'Admin'],
        summary: 'Issue certificates for a registration or a whole event',
        security: [{ bearerAuth: [] }],
        body: Type.Object({ registrationId: Type.Optional(Type.String({ format: 'uuid' })), eventId: Type.Optional(Type.String({ format: 'uuid' })) }, { additionalProperties: false }),
        response: { 200: Envelope(AnyObject) },
      },
    },
    async (req) => ok(await certificates.issue(req.body, { actorId: req.auth?.id, ip: req.ip }), 'Certificates issued'),
  );
};

export default certificatesRoutes;
