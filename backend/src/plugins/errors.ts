import { Prisma } from '@prisma/client';
import type { FastifyError, FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { AppError, type FieldError } from '../common/errors/app-error.js';

/** One place that turns every error into `{ success: false, message, errors }`. */
export default fp(async (app: FastifyInstance) => {
  const production = app.env.NODE_ENV === 'production';

  app.setErrorHandler((error: FastifyError, req, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({ success: false, message: error.message, code: error.code, errors: error.errors });
    }

    if (error.validation) {
      const errors: FieldError[] = error.validation.map((v) => {
        const missing = (v.params as { missingProperty?: string })?.missingProperty;
        const extra = (v.params as { additionalProperty?: string })?.additionalProperty;
        const base = v.instancePath.replace(/^\//, '').replace(/\//g, '.');
        const field = [error.validationContext, base, missing ?? extra].filter(Boolean).join('.');
        return { field: field || String(error.validationContext ?? 'request'), message: extra ? 'Unknown field' : (v.message ?? 'Invalid value') };
      });
      return reply.code(400).send({ success: false, message: 'Validation failed', code: 'VALIDATION_FAILED', errors });
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2025') return reply.code(404).send({ success: false, message: 'Not found', errors: [] });
      if (error.code === 'P2002') return reply.code(409).send({ success: false, message: 'This already exists', code: 'CONFLICT', errors: [] });
    }

    const status = error.statusCode ?? 500;
    if (status === 429) {
      return reply.code(429).send({ success: false, message: 'Too many requests, please slow down and try again shortly', code: 'RATE_LIMITED', errors: [] });
    }
    if (status === 413 || error.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.code(413).send({ success: false, message: 'The upload is too large', code: 'PAYLOAD_TOO_LARGE', errors: [] });
    }
    if (status >= 400 && status < 500) {
      // Framework errors (bad JSON, unsupported media type, ...) have safe messages.
      return reply.code(status).send({ success: false, message: error.message, code: error.code, errors: [] });
    }

    req.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send({
      success: false,
      message: production ? 'Something went wrong on our side. Please try again.' : error.message,
      code: 'INTERNAL_ERROR',
      errors: [],
    });
  });

  app.setNotFoundHandler((req, reply) => reply.code(404).send({ success: false, message: `Route ${req.method} ${req.url.split('?')[0]} not found`, code: 'NOT_FOUND', errors: [] }));
});
