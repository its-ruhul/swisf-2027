import jwt from '@fastify/jwt';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from '../common/errors/app-error.js';
import { can, type Permission } from '../common/middleware/rbac.js';

/**
 * Access tokens: short-lived HS256 JWTs in `Authorization: Bearer`.
 * The user is re-read on every request, so deactivation and role changes apply immediately.
 */
export default fp(async (app: FastifyInstance) => {
  await app.register(jwt, {
    secret: app.env.JWT_ACCESS_SECRET,
    sign: { expiresIn: app.env.JWT_ACCESS_TTL, iss: 'swisf-2027-api', aud: 'swisf-2027' },
    verify: { allowedIss: 'swisf-2027-api', allowedAud: 'swisf-2027', algorithms: ['HS256'] },
  });

  app.decorate('authenticate', async (req: FastifyRequest) => {
    if (req.auth) return;
    let payload: { sub: string; typ: string };
    try {
      payload = await req.jwtVerify<{ sub: string; typ: string }>();
    } catch (e) {
      const expired = (e as { code?: string }).code === 'FST_JWT_AUTHORIZATION_TOKEN_EXPIRED';
      throw AppError.unauthorized(expired ? 'Your session has expired' : 'Authentication required', expired ? 'TOKEN_EXPIRED' : 'UNAUTHENTICATED');
    }
    if (payload.typ !== 'access') throw AppError.unauthorized();
    const user = await app.db.user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true, email: true, fullName: true, isActive: true } });
    if (!user || !user.isActive) throw AppError.unauthorized('Account not available', 'UNAUTHENTICATED');
    req.auth = { id: user.id, role: user.role, email: user.email, fullName: user.fullName };
  });

  app.decorate('authorize', (...permissions: Permission[]) => async (req: FastifyRequest) => {
    await app.authenticate(req);
    if (!permissions.every((p) => can(req.auth!.role, p))) throw AppError.forbidden();
  });
});
