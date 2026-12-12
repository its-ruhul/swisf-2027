import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AnyObject, Envelope } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';

const SponsorsResponse = Envelope(
  Type.Object({
    tiers: Type.Array(AnyObject, { description: 'Partner categories in display order, each with its published sponsors' }),
    unassigned: Type.Array(AnyObject, { description: 'Published sponsors without a category' }),
  }),
);

const sponsorsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get('/sponsors', { schema: { tags: ['Sponsors'], summary: 'Partner categories and published sponsors (for /sponsors)', response: { 200: SponsorsResponse } } }, async () => {
    const select = { id: true, name: true, logo: true, website: true, displayOrder: true };
    const [tiers, unassigned] = await Promise.all([
      app.db.sponsorTier.findMany({
        orderBy: { displayOrder: 'asc' },
        select: {
          id: true,
          name: true,
          icon: true,
          accent: true,
          displayOrder: true,
          isAnnounced: true,
          sponsors: { where: { isPublished: true }, orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }], select },
        },
      }),
      app.db.sponsor.findMany({ where: { isPublished: true, tierId: null }, orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }], select }),
    ]);
    return ok({ tiers, unassigned });
  });
};

export default sponsorsRoutes;
