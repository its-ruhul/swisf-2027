import { Type } from '@sinclair/typebox';
import { DateTime, Nullable, PaginationQuery, ShortText, SortOrder, Url, StringEnum } from '../../common/schemas/common.js';

export const EventStatusSchema = StringEnum(['DRAFT', 'PUBLISHED', 'REGISTRATION_CLOSED', 'COMPLETED', 'ARCHIVED']);

export const CreateEventBody = Type.Object(
  {
    title: ShortText(200, 3),
    slug: Type.Optional(Type.String({ pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$', maxLength: 120 })),
    summary: Type.Optional(Nullable(ShortText(500))),
    description: ShortText(20000),
    category: ShortText(100),
    bannerImage: Type.Optional(Nullable(Url)),
    venue: Type.Optional(Nullable(ShortText(200))),
    startDate: DateTime,
    endDate: DateTime,
    registrationStart: Type.Optional(Nullable(DateTime)),
    registrationEnd: Type.Optional(Nullable(DateTime)),
    registrationFee: Type.Optional(Type.Integer({ minimum: 0, maximum: 10_000_000, description: 'In paise (₹1 = 100). 0 = free.' })),
    maxParticipants: Type.Optional(Nullable(Type.Integer({ minimum: 1, maximum: 1_000_000, description: 'For team events this counts teams. null = unlimited.' }))),
    isTeamEvent: Type.Optional(Type.Boolean()),
    minTeamSize: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
    maxTeamSize: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
    rules: Type.Optional(Nullable(ShortText(20000))),
    status: Type.Optional(EventStatusSchema),
  },
  { additionalProperties: false },
);

export const UpdateEventBody = Type.Partial(CreateEventBody, { additionalProperties: false, minProperties: 1 });

export const ListEventsQuery = Type.Composite([
  PaginationQuery,
  Type.Object({
    search: Type.Optional(Type.String({ maxLength: 100 })),
    category: Type.Optional(ShortText(100)),
    upcoming: Type.Optional(Type.Boolean()),
    sort: Type.Optional(Type.Union([Type.Literal('startDate'), Type.Literal('title'), Type.Literal('createdAt'), Type.Literal('registrationEnd')], { default: 'startDate' })),
    order: Type.Optional(SortOrder),
  }),
]);

export const AdminListEventsQuery = Type.Composite([ListEventsQuery, Type.Object({ status: Type.Optional(EventStatusSchema) })]);
