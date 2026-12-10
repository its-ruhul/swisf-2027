import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { corsOrigins } from '../config/env.js';

export default fp(async (app: FastifyInstance, opts: { rateLimit?: boolean }) => {
  await app.register(helmet, {
    // This is a cross-origin API: the website and uploaded images are fetched from other origins.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  });

  const allowed = new Set(corsOrigins(app.env));
  await app.register(cors, {
    origin: (origin, cb) => {
      // No Origin header: same-origin, curl, server-to-server (e.g. Razorpay webhooks).
      if (!origin) return cb(null, true);
      cb(null, allowed.has(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Idempotency-Key'],
    exposedHeaders: ['Content-Disposition', 'Retry-After'],
    maxAge: 600,
  });

  await app.register(cookie);

  if (opts.rateLimit !== false) {
    await app.register(rateLimit, {
      global: true,
      max: app.env.RATE_LIMIT_MAX,
      timeWindow: '1 minute',
      // Route-level limits are per IP *and* route.
      keyGenerator: (req) => req.ip,
    });
  }
});
