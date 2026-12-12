import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type, type TObject } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { AppError } from '../../common/errors/app-error.js';
import type { Permission } from '../../common/middleware/rbac.js';
import { AnyObject, Envelope, IdParams, MessageOnly, PaginatedEnvelope, PaginationQuery } from '../../common/schemas/common.js';
import { ok, paginated, toSkipTake } from '../../common/utils/http.js';
import { isForeignKeyViolation, isNotFound } from '../../common/utils/prisma-errors.js';

type Delegate = {
  findMany(args: unknown): Promise<unknown[]>;
  findFirst(args: unknown): Promise<unknown>;
  count(args: unknown): Promise<number>;
  create(args: unknown): Promise<{ id: string }>;
  update(args: unknown): Promise<{ id: string }>;
  delete(args: unknown): Promise<{ id: string }>;
};

export type CrudOptions = {
  /** URL segment, e.g. "speakers". */
  path: string;
  tag: string;
  entity: string;
  delegate: (app: FastifyInstance) => Delegate;
  createBody: TObject;
  permission: Permission;
  orderBy: unknown;
  /** Filter for what the public may see; omit to make the resource admin-only. */
  publicWhere?: () => Record<string, unknown>;
  publicQuery?: TObject;
  /** Extra filter built from public query params. */
  publicFilter?: (q: Record<string, unknown>) => Record<string, unknown>;
  include?: Record<string, unknown>;
  /** Throw AppError for cross-field rules (e.g. end after start). */
  validate?: (data: Record<string, unknown>, existing?: Record<string, unknown>) => void;
};

/** Converts ISO strings in known date fields to Date objects for Prisma. */
const DATE_FIELDS = new Set(['startTime', 'endTime', 'publishAt', 'expiresAt', 'startDate', 'endDate']);
const toData = (body: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(body).map(([k, v]) => [k, DATE_FIELDS.has(k) && typeof v === 'string' ? new Date(v) : v]));

/**
 * Standard content resource:
 *   GET    /{path}            published items (public)
 *   GET    /{path}/:id        one published item (public)
 *   GET    /admin/{path}      everything, paginated (staff)
 *   POST   /{path}            create (staff)
 *   PATCH  /{path}/:id        update (staff)
 *   DELETE /{path}/:id        delete (staff)
 * Every write is audit-logged.
 */
export function crudResource(o: CrudOptions): FastifyPluginAsyncTypebox {
  const updateBody = Type.Partial(o.createBody, { additionalProperties: false, minProperties: 1 });
  return async (app) => {
    const db = () => o.delegate(app);
    const security = [{ bearerAuth: [] }];
    const audit = (req: { auth?: { id: string }; ip: string }) => ({ actorId: req.auth?.id, ip: req.ip });

    if (o.publicWhere) {
      const query = o.publicQuery ?? Type.Object({});
      app.get(`/${o.path}`, { schema: { tags: [o.tag], summary: `List published ${o.path}`, querystring: query, response: { 200: Envelope(Type.Array(AnyObject)) } } }, async (req) => {
        const items = await db().findMany({
          where: { ...o.publicWhere!(), ...(o.publicFilter?.(req.query as Record<string, unknown>) ?? {}) },
          orderBy: o.orderBy,
          include: o.include,
          take: 500,
        });
        return ok(items);
      });

      app.get(`/${o.path}/:id`, { schema: { tags: [o.tag], summary: `Get one published ${o.entity}`, params: IdParams, response: { 200: Envelope(AnyObject) } } }, async (req) => {
        const item = await db().findFirst({ where: { id: req.params.id, ...o.publicWhere!() }, include: o.include });
        if (!item) throw AppError.notFound(o.entity);
        return ok(item);
      });
    }

    app.get(
      `/admin/${o.path}`,
      { preHandler: app.authorize(o.permission), schema: { tags: [o.tag, 'Admin'], summary: `List all ${o.path} (including unpublished)`, security, querystring: PaginationQuery, response: { 200: PaginatedEnvelope(AnyObject) } } },
      async (req) => {
        const [items, total] = await Promise.all([db().findMany({ ...toSkipTake(req.query), orderBy: o.orderBy, include: o.include }), db().count({})]);
        return ok(paginated(items, total, req.query));
      },
    );

    app.post(`/${o.path}`, { preHandler: app.authorize(o.permission), schema: { tags: [o.tag], summary: `Create ${o.entity}`, security, body: o.createBody, response: { 201: Envelope(AnyObject) } } }, async (req, reply) => {
      const data = toData(req.body as Record<string, unknown>);
      o.validate?.(data);
      const item = await db().create({ data }).catch(mapFkError);
      await app.services.audit.record(audit(req), `${o.entity.toLowerCase()}.created`, o.entity, item.id);
      return reply.code(201).send(ok(item, `${o.entity} created`));
    });

    app.patch(`/${o.path}/:id`, { preHandler: app.authorize(o.permission), schema: { tags: [o.tag], summary: `Update ${o.entity}`, security, params: IdParams, body: updateBody, response: { 200: Envelope(AnyObject) } } }, async (req) => {
      const existing = (await db().findFirst({ where: { id: req.params.id } })) as Record<string, unknown> | null;
      if (!existing) throw AppError.notFound(o.entity);
      const data = toData(req.body as Record<string, unknown>);
      o.validate?.({ ...existing, ...data }, existing);
      const item = await db().update({ where: { id: req.params.id }, data }).catch(mapFkError);
      await app.services.audit.record(audit(req), `${o.entity.toLowerCase()}.updated`, o.entity, item.id, { fields: Object.keys(data) });
      return ok(item, `${o.entity} updated`);
    });

    app.delete(`/${o.path}/:id`, { preHandler: app.authorize(o.permission), schema: { tags: [o.tag], summary: `Delete ${o.entity}`, security, params: IdParams, response: { 200: MessageOnly } } }, async (req) => {
      try {
        await db().delete({ where: { id: req.params.id } });
      } catch (e) {
        if (isNotFound(e)) throw AppError.notFound(o.entity);
        throw mapFkError(e);
      }
      await app.services.audit.record(audit(req), `${o.entity.toLowerCase()}.deleted`, o.entity, req.params.id);
      return ok(null, `${o.entity} deleted`);
    });
  };
}

function mapFkError(e: unknown): never {
  if (isForeignKeyViolation(e)) throw AppError.badRequest('A linked record does not exist or is still in use');
  if (isNotFound(e)) throw AppError.notFound('Record');
  throw e;
}

export const endAfterStart = (startKey: string, endKey: string) => (d: Record<string, unknown>) => {
  const s = d[startKey];
  const e = d[endKey];
  if (s && e && new Date(e as string) < new Date(s as string)) {
    throw AppError.badRequest(`${endKey} must be after ${startKey}`, [{ field: endKey, message: `Must be after ${startKey}` }]);
  }
};
