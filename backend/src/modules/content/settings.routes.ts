import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type, type TSchema } from '@sinclair/typebox';
import { FormatRegistry } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { Prisma } from '@prisma/client';
import { AppError } from '../../common/errors/app-error.js';
import { AnyObject, Envelope, ShortText, Url } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';

// TypeBox's Value.Check knows no string formats until they are registered.
if (!FormatRegistry.Has('date-time')) FormatRegistry.Set('date-time', (v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v)));
if (!FormatRegistry.Has('email')) FormatRegistry.Set('email', (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
if (!FormatRegistry.Has('uri')) FormatRegistry.Set('uri', (v) => URL.canParse(v));

const Social = Type.Object({ label: ShortText(50), handle: ShortText(100), url: Url }, { additionalProperties: false });

/** Known settings (mirroring src/data/site.ts on the website) are validated; other keys take any JSON. */
export const SETTING_SCHEMAS: Record<string, TSchema> = {
  countdown: Type.Object(
    { enabled: Type.Boolean(), target: Type.String({ format: 'date-time' }), targetLabel: ShortText(100), datesToBeAnnounced: Type.Boolean() },
    { additionalProperties: false },
  ),
  dates: Type.Object({ full: ShortText(200) }, { additionalProperties: false }),
  contact: Type.Object({ phone: ShortText(30), email: Type.String({ format: 'email' }) }, { additionalProperties: false }),
  socials: Type.Record(Type.String({ pattern: '^[a-z]{2,20}$' }), Social, { maxProperties: 12 }),
  registration: Type.Object(
    { open: Type.Boolean(), interestFormUrl: Type.Optional(Url), sponsorFormUrl: Type.Optional(Url) },
    { additionalProperties: false },
  ),
};

const KeyParams = Type.Object({ key: Type.String({ pattern: '^[a-zA-Z][a-zA-Z0-9_.-]{1,60}$' }) });

const settingsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get('/site-settings', { schema: { tags: ['Site settings'], summary: 'Public site settings (countdown, dates, contact, socials)', response: { 200: Envelope(AnyObject) } } }, async (_req, reply) => {
    const rows = await app.db.siteSetting.findMany({ where: { isPublic: true } });
    reply.header('Cache-Control', 'public, max-age=60');
    return ok(Object.fromEntries(rows.map((r) => [r.key, r.value])));
  });

  const security = [{ bearerAuth: [] }];
  app.get('/admin/settings', { preHandler: app.authorize('settings:manage'), schema: { tags: ['Site settings', 'Admin'], summary: 'All settings', security, response: { 200: Envelope(Type.Array(AnyObject)) } } }, async () =>
    ok(await app.db.siteSetting.findMany({ orderBy: { key: 'asc' } })),
  );

  app.put(
    '/admin/settings/:key',
    {
      preHandler: app.authorize('settings:manage'),
      schema: { tags: ['Site settings', 'Admin'], summary: 'Create or replace a setting', security, params: KeyParams, body: Type.Object({ value: Type.Unknown(), isPublic: Type.Optional(Type.Boolean()) }, { additionalProperties: false }), response: { 200: Envelope(AnyObject) } },
    },
    async (req) => {
      const { key } = req.params;
      const schema = SETTING_SCHEMAS[key];
      if (req.body.value === undefined) throw AppError.badRequest('value is required', [{ field: 'value', message: 'Required' }]);
      if (schema && !Value.Check(schema, req.body.value)) {
        const errors = [...Value.Errors(schema, req.body.value)].slice(0, 10).map((e) => ({ field: `value${e.path.replace(/\//g, '.')}`, message: e.message }));
        throw AppError.badRequest('Validation failed', errors);
      }
      const value = req.body.value as Prisma.InputJsonValue;
      const row = await app.db.siteSetting.upsert({
        where: { key },
        create: { key, value, isPublic: req.body.isPublic ?? true },
        update: { value, ...(req.body.isPublic !== undefined ? { isPublic: req.body.isPublic } : {}) },
      });
      await app.services.audit.record({ actorId: req.auth?.id, ip: req.ip }, 'setting.updated', 'SiteSetting', key);
      return ok(row, 'Setting saved');
    },
  );
};

export default settingsRoutes;
