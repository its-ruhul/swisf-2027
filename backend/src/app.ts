import multipart from '@fastify/multipart';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { createPrismaClient, type Db } from './config/database.js';
import type { Env } from './config/env.js';
import { PublicUser } from './modules/auth/auth.schema.js';
import { ErrorResponse } from './common/schemas/common.js';
import adminRoutes from './modules/admin/admin.routes.js';
import authRoutes from './modules/auth/auth.routes.js';
import certificatesRoutes from './modules/certificates/certificates.routes.js';
import contentRoutes from './modules/content/content.routes.js';
import settingsRoutes from './modules/content/settings.routes.js';
import sponsorsRoutes from './modules/content/sponsors.routes.js';
import eventsRoutes from './modules/events/events.routes.js';
import leadsRoutes from './modules/leads/leads.routes.js';
import paymentsRoutes from './modules/payments/payments.routes.js';
import registrationsRoutes from './modules/registrations/registrations.routes.js';
import teamsRoutes from './modules/teams/teams.routes.js';
import uploadsRoutes, { localFilesRoutes } from './modules/uploads/uploads.routes.js';
import usersRoutes from './modules/users/users.routes.js';
import workshopsRoutes from './modules/workshops/workshops.routes.js';
import authPlugin from './plugins/auth.js';
import errorsPlugin from './plugins/errors.js';
import healthRoutes from './plugins/health.js';
import securityPlugin from './plugins/security.js';
import swaggerPlugin from './plugins/swagger.js';
import { createServices, type Overrides } from './services.js';

export type BuildOptions = {
  env: Env;
  db?: Db;
  overrides?: Overrides;
  rateLimit?: boolean;
  logger?: FastifyServerOptions['logger'];
};

export async function buildApp({ env, db, overrides, rateLimit = true, logger }: BuildOptions) {
  const app = Fastify({
    logger: logger ?? {
      level: env.LOG_LEVEL,
      redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', '*.password', '*.passwordHash', '*.token'], censor: '[redacted]' },
      ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss' } } } : {}),
    },
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 1_048_576,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: 'array', useDefaults: true, allErrors: false } },
  }).withTypeProvider<TypeBoxTypeProvider>();

  const prisma = db ?? createPrismaClient(env.DATABASE_URL);
  app.decorate('env', env);
  app.decorate('db', prisma);
  if (!db) app.addHook('onClose', async () => prisma.$disconnect());

  app.addSchema(ErrorResponse);
  app.addSchema(PublicUser);

  await app.register(errorsPlugin);
  await app.register(securityPlugin, { rateLimit });
  await app.register(authPlugin);
  await app.register(multipart, { limits: { fileSize: Math.round(env.MAX_UPLOAD_MB * 1024 * 1024), files: 1, fields: 5 } });
  if (env.SWAGGER_ENABLED) await app.register(swaggerPlugin);

  app.decorate('services', createServices(prisma, env, app.log, (payload) => app.jwt.sign(payload), overrides));

  await app.register(healthRoutes);
  if (env.STORAGE_DRIVER === 'local') await app.register(localFilesRoutes);

  await app.register(
    async (api) => {
      await api.register(authRoutes, { prefix: '/auth' });
      await api.register(usersRoutes, { prefix: '/users' });
      await api.register(leadsRoutes);
      await api.register(settingsRoutes);
      await api.register(sponsorsRoutes);
      await api.register(contentRoutes);
      await api.register(eventsRoutes);
      await api.register(registrationsRoutes);
      await api.register(teamsRoutes);
      await api.register(workshopsRoutes);
      await api.register(paymentsRoutes);
      await api.register(certificatesRoutes);
      await api.register(adminRoutes);
      await api.register(uploadsRoutes);
    },
    { prefix: '/api/v1' },
  );

  app.get('/', { schema: { hide: true } }, async () => ({ success: true, message: 'SWISF 2027 API', data: { docs: env.SWAGGER_ENABLED ? '/docs' : null, health: '/health' } }));

  return app;
}
