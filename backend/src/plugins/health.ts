import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';

const Health = Type.Object({
  status: Type.Union([Type.Literal('ok'), Type.Literal('degraded')]),
  database: Type.Union([Type.Literal('ok'), Type.Literal('unreachable')]),
  uptimeSeconds: Type.Integer(),
  timestamp: Type.String(),
});

/** Health checks for the platform's load balancer. No secrets or versions are exposed. */
const healthRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get('/health', { config: { rateLimit: false }, schema: { tags: ['Health'], summary: 'App and database health', response: { 200: Health, 503: Health } } }, async (_req, reply) => {
    const database = await Promise.race([
      app.db.$queryRaw`SELECT 1`.then(() => 'ok' as const),
      new Promise<'unreachable'>((r) => setTimeout(() => r('unreachable'), 3000).unref()),
    ]).catch(() => 'unreachable' as const);
    const body = { status: database === 'ok' ? ('ok' as const) : ('degraded' as const), database, uptimeSeconds: Math.round(process.uptime()), timestamp: new Date().toISOString() };
    return reply.code(database === 'ok' ? 200 : 503).send(body);
  });
  app.get('/health/live', { config: { rateLimit: false }, schema: { tags: ['Health'], summary: 'Process is up (no dependency checks)' } }, async () => ({ status: 'ok' }));
};

export default healthRoutes;
