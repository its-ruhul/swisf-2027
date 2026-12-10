import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { DateTime, Nullable, ShortText, Url } from '../../common/schemas/common.js';
import { crudResource, endAfterStart } from './crud.js';

const order = Type.Optional(Type.Integer({ minimum: 0, maximum: 100000 }));
const published = Type.Optional(Type.Boolean());
const uuid = Type.Optional(Nullable(Type.String({ format: 'uuid' })));

export const SpeakerBody = Type.Object(
  {
    name: ShortText(120),
    designation: Type.Optional(Nullable(ShortText(200))),
    organization: Type.Optional(Nullable(ShortText(200))),
    biography: Type.Optional(Nullable(ShortText(5000))),
    profileImage: Type.Optional(Nullable(Url)),
    socialLinks: Type.Optional(Nullable(Type.Record(Type.String({ pattern: '^[a-z]{2,20}$' }), Url, { maxProperties: 10 }))),
    displayOrder: order,
    isPublished: published,
  },
  { additionalProperties: false },
);

const SponsorTierBody = Type.Object(
  {
    name: ShortText(100),
    icon: Type.Optional(Nullable(ShortText(50))),
    accent: Type.Optional(Nullable(ShortText(20))),
    displayOrder: order,
    isAnnounced: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

const SponsorBody = Type.Object(
  { name: ShortText(200), logo: Url, website: Type.Optional(Nullable(Url)), tierId: uuid, displayOrder: order, isPublished: published },
  { additionalProperties: false },
);

const GalleryBody = Type.Object(
  { title: ShortText(200), imageUrl: Url, category: Type.Optional(Nullable(ShortText(100))), displayOrder: order, isPublished: published },
  { additionalProperties: false },
);

const AnnouncementBody = Type.Object(
  {
    title: ShortText(200),
    description: ShortText(5000),
    link: Type.Optional(Nullable(Url)),
    publishAt: Type.Optional(DateTime),
    expiresAt: Type.Optional(Nullable(DateTime)),
    isPublished: published,
  },
  { additionalProperties: false },
);

const ScheduleBody = Type.Object(
  {
    title: ShortText(200),
    description: Type.Optional(Nullable(ShortText(3000))),
    startTime: DateTime,
    endTime: DateTime,
    venue: Type.Optional(Nullable(ShortText(200))),
    category: Type.Optional(Nullable(ShortText(100))),
    speakerId: uuid,
    eventId: uuid,
    workshopId: uuid,
    isPublished: published,
  },
  { additionalProperties: false },
);

const contentRoutes: FastifyPluginAsyncTypebox = async (app) => {
  await app.register(
    crudResource({
      path: 'speakers',
      tag: 'Speakers',
      entity: 'Speaker',
      delegate: (a) => a.db.speaker as never,
      createBody: SpeakerBody,
      permission: 'content:manage',
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
      publicWhere: () => ({ isPublished: true }),
    }),
  );

  await app.register(
    crudResource({
      path: 'schedule',
      tag: 'Schedule',
      entity: 'ScheduleItem',
      delegate: (a) => a.db.scheduleItem as never,
      createBody: ScheduleBody,
      permission: 'events:manage',
      orderBy: [{ startTime: 'asc' }],
      publicWhere: () => ({ isPublished: true }),
      publicQuery: Type.Object({
        date: Type.Optional(Type.String({ format: 'date', description: 'Day in IST, YYYY-MM-DD' })),
        category: Type.Optional(ShortText(100)),
        eventId: Type.Optional(Type.String({ format: 'uuid' })),
      }),
      publicFilter: (q) => ({
        ...(q.category ? { category: q.category } : {}),
        ...(q.eventId ? { eventId: q.eventId } : {}),
        ...(q.date
          ? { startTime: { gte: new Date(`${q.date}T00:00:00+05:30`), lt: new Date(new Date(`${q.date}T00:00:00+05:30`).getTime() + 86400_000) } }
          : {}),
      }),
      include: { speaker: { select: { id: true, name: true, designation: true, organization: true, profileImage: true } } },
      validate: endAfterStart('startTime', 'endTime'),
    }),
  );

  await app.register(
    crudResource({
      path: 'sponsor-tiers',
      tag: 'Sponsors',
      entity: 'SponsorTier',
      delegate: (a) => a.db.sponsorTier as never,
      createBody: SponsorTierBody,
      permission: 'content:manage',
      orderBy: [{ displayOrder: 'asc' }],
    }),
  );

  // Public GET /sponsors is grouped by tier (see sponsors.routes.ts); this registers admin CRUD only.
  await app.register(
    crudResource({
      path: 'sponsors',
      tag: 'Sponsors',
      entity: 'Sponsor',
      delegate: (a) => a.db.sponsor as never,
      createBody: SponsorBody,
      permission: 'content:manage',
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    }),
  );

  await app.register(
    crudResource({
      path: 'gallery',
      tag: 'Gallery',
      entity: 'GalleryItem',
      delegate: (a) => a.db.galleryItem as never,
      createBody: GalleryBody,
      permission: 'content:manage',
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
      publicWhere: () => ({ isPublished: true }),
      publicQuery: Type.Object({ category: Type.Optional(ShortText(100)) }),
      publicFilter: (q) => (q.category ? { category: q.category } : {}),
    }),
  );

  await app.register(
    crudResource({
      path: 'announcements',
      tag: 'Announcements',
      entity: 'Announcement',
      delegate: (a) => a.db.announcement as never,
      createBody: AnnouncementBody,
      permission: 'content:manage',
      orderBy: [{ publishAt: 'desc' }],
      publicWhere: () => {
        const now = new Date();
        return { isPublished: true, publishAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
      },
      validate: endAfterStart('publishAt', 'expiresAt'),
    }),
  );
};

export default contentRoutes;
