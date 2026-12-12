import 'fastify';
import '@fastify/jwt';
import type { UserRole } from '@prisma/client';
import type { Db } from '../config/database.js';
import type { Env } from '../config/env.js';
import type { Permission } from '../common/middleware/rbac.js';
import type { Services } from '../services.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    env: Env;
    services: Services;
    /** preHandler: requires a valid access token for an active account. */
    authenticate: (req: FastifyRequest) => Promise<void>;
    /** preHandler: authenticate, then require every listed permission. */
    authorize: (...permissions: Permission[]) => (req: FastifyRequest) => Promise<void>;
  }
  interface FastifyRequest {
    auth?: { id: string; role: UserRole; email: string; fullName: string };
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; role: UserRole; typ: 'access' };
    user: { sub: string; role: UserRole; typ: 'access' };
  }
}
