import { Type, type TSchema } from '@sinclair/typebox';

/** `{ success: true, message, data }` wrapper used by every JSON success response. */
export const Envelope = <T extends TSchema>(data: T) =>
  Type.Object({ success: Type.Literal(true), message: Type.String(), data });

export const PaginatedEnvelope = <T extends TSchema>(item: T) =>
  Envelope(
    Type.Object({
      items: Type.Array(item),
      pagination: Type.Object({
        page: Type.Integer(),
        limit: Type.Integer(),
        total: Type.Integer(),
        totalPages: Type.Integer(),
      }),
    }),
  );

export const ErrorResponse = Type.Object(
  {
    success: Type.Literal(false),
    message: Type.String(),
    code: Type.Optional(Type.String()),
    errors: Type.Array(Type.Object({ field: Type.String(), message: Type.String() })),
  },
  { $id: 'ErrorResponse' },
);

export const MessageOnly = Envelope(Type.Null());

export const IdParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
export const SlugOrIdParams = Type.Object({ idOrSlug: Type.String({ minLength: 1, maxLength: 160 }) });

export const PaginationQuery = Type.Object({
  page: Type.Integer({ minimum: 1, default: 1 }),
  limit: Type.Integer({ minimum: 1, maximum: 100, default: 20 }),
});

export const SortOrder = Type.Union([Type.Literal('asc'), Type.Literal('desc')], { default: 'asc' });

/** Normalise with `normaliseEmail` in the service; JSON Schema cannot lowercase. */
export const Email = Type.String({ format: 'email', maxLength: 254 });
export const Phone = Type.String({ pattern: '^[+0-9][0-9 ()-]{6,19}$', maxLength: 20 });
export const ShortText = (max = 200, min = 1) => Type.String({ minLength: min, maxLength: max });
export const Url = Type.String({ format: 'uri', maxLength: 500, pattern: '^https?://' });
export const DateTime = Type.String({ format: 'date-time' });
/** String enum with literal TypeScript types. */
export const StringEnum = <const T extends readonly string[]>(values: T, opts: Record<string, unknown> = {}) =>
  Type.Unsafe<T[number]>({ type: 'string', enum: [...values], ...opts });

export const Nullable = <T extends TSchema>(t: T) => Type.Union([t, Type.Null()]);

/** Hidden "honeypot" field on public forms. Real people leave it empty. */
export const Honeypot = Type.Optional(Type.String({ maxLength: 200 }));
export const CaptchaToken = Type.Optional(Type.String({ maxLength: 2048 }));

/** Generic record in responses (documented loosely; services choose the fields with Prisma `select`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const AnyObject = Type.Unsafe<any>({ type: 'object', additionalProperties: true });

/** Date in responses: handlers return Date objects, which serialise to ISO strings. */
export const DateOut = Type.Unsafe<Date | string>({ type: 'string', format: 'date-time' });
