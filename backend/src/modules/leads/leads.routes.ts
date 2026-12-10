import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import type { FastifyBaseLogger } from 'fastify';
import { Envelope } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';
import { ContactBody, INTEREST_CATEGORIES, InterestBody, LeadReceipt, SchoolBody, SponsorshipBody } from './leads.schema.js';

/** Public form endpoints. Anonymous, so they are rate-limited, honeypotted and optionally captcha-checked. */
const leadsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const { leads, captcha } = app.services;
  const limited = { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } };
  const tags = ['Public forms'];

  /** Bots fill the hidden `nickname` field; pretend success and store nothing. */
  const guard = async (req: { body: { nickname?: string; captchaToken?: string }; ip: string; url: string; log: FastifyBaseLogger }) => {
    if (req.body.nickname) {
      req.log.warn({ ip: req.ip, url: req.url }, 'honeypot triggered');
      return false;
    }
    await captcha.verify(req.body.captchaToken, req.ip);
    return true;
  };
  const strip = <T extends { nickname?: string; captchaToken?: string }>({ nickname: _n, captchaToken: _c, ...rest }: T) => rest;
  const receipt = (ref: string | null) => ({ referenceNumber: ref });

  app.get('/leads/options', { schema: { tags, summary: 'Choices for the public forms', response: { 200: Envelope(Type.Object({ interestCategories: Type.Array(Type.String()), sponsorTiers: Type.Array(Type.Object({ id: Type.String(), name: Type.String() })) })) } } }, async () => {
    const tiers = await app.db.sponsorTier.findMany({ orderBy: { displayOrder: 'asc' }, select: { id: true, name: true } });
    return ok({ interestCategories: [...INTEREST_CATEGORIES], sponsorTiers: tiers });
  });

  app.post('/interest-registrations', { ...limited, schema: { tags, summary: 'Register interest in SWISF 2027 (replaces the hero Google Form)', body: InterestBody, response: { 201: LeadReceipt } } }, async (req, reply) => {
    if (!(await guard(req))) return reply.code(201).send(ok(receipt(null), 'Thank you! We have received your details.'));
    const row = await leads.submitInterest(strip(req.body));
    return reply.code(201).send(ok(receipt(row.referenceNumber), 'Thank you! We have received your details.'));
  });

  app.post('/school-registrations', { ...limited, schema: { tags, summary: 'Register a school for Project Sunray (replaces the mailto link)', body: SchoolBody, response: { 201: LeadReceipt } } }, async (req, reply) => {
    if (!(await guard(req))) return reply.code(201).send(ok(receipt(null), 'Thank you! The Project Sunray team will be in touch.'));
    const row = await leads.submitSchool(strip(req.body));
    return reply.code(201).send(ok(receipt(row.referenceNumber), 'Thank you! The Project Sunray team will be in touch.'));
  });

  app.post('/sponsorship-enquiries', { ...limited, schema: { tags, summary: 'Sponsorship / partnership enquiry (replaces the Become a Sponsor Google Form)', body: SponsorshipBody, response: { 201: LeadReceipt } } }, async (req, reply) => {
    if (!(await guard(req))) return reply.code(201).send(ok(receipt(null), 'Thank you for your interest in partnering with SWISF 2027.'));
    const row = await leads.submitSponsorship(strip(req.body));
    return reply.code(201).send(ok(receipt(row.referenceNumber), 'Thank you for your interest in partnering with SWISF 2027.'));
  });

  app.post('/contact', { ...limited, schema: { tags, summary: 'Send a message to the organisers', body: ContactBody, response: { 201: LeadReceipt } } }, async (req, reply) => {
    if (!(await guard(req))) return reply.code(201).send(ok(receipt(null), 'Message sent'));
    const row = await leads.submitContact(strip(req.body));
    return reply.code(201).send(ok(receipt(row.referenceNumber), 'Message sent'));
  });
};

export default leadsRoutes;
