import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { MessageOnly, Nullable, Phone, ShortText } from '../../common/schemas/common.js';
import { sha256 } from '../../common/utils/crypto.js';
import { ok } from '../../common/utils/http.js';
import { Password, UserResult } from '../auth/auth.schema.js';
import { REFRESH_COOKIE } from '../auth/auth.routes.js';

const UpdateProfileBody = Type.Object(
  {
    fullName: Type.Optional(ShortText(120, 2)),
    phone: Type.Optional(Nullable(Phone)),
    institution: Type.Optional(Nullable(ShortText(200))),
    department: Type.Optional(Nullable(ShortText(120))),
  },
  { additionalProperties: false, minProperties: 1 },
);

const ChangePasswordBody = Type.Object({ currentPassword: Type.String({ minLength: 1, maxLength: 128 }), newPassword: Password }, { additionalProperties: false });

const usersRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const security = [{ bearerAuth: [] }];
  app.addHook('preHandler', app.authenticate);

  app.get('/me', { schema: { tags: ['Users'], summary: 'My profile', security, response: { 200: UserResult } } }, async (req) =>
    ok(await app.services.users.getProfile(req.auth!.id)),
  );

  app.patch('/me', { schema: { tags: ['Users'], summary: 'Update my profile', security, body: UpdateProfileBody, response: { 200: UserResult } } }, async (req) =>
    ok(await app.services.users.updateProfile(req.auth!.id, req.body), 'Profile updated'),
  );

  app.patch(
    '/me/password',
    { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } }, schema: { tags: ['Users'], summary: 'Change my password (signs out other devices)', security, body: ChangePasswordBody, response: { 200: MessageOnly } } },
    async (req) => {
      const current = req.cookies[REFRESH_COOKIE];
      await app.services.auth.changePassword(req.auth!.id, req.body.currentPassword, req.body.newPassword, current ? sha256(current) : undefined);
      return ok(null, 'Password changed. Other devices have been signed out.');
    },
  );
};

export default usersRoutes;
