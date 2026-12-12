import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';

export default fp(async (app: FastifyInstance) => {
  await app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'SWISF 2027 API',
        version: '1.0.0',
        description:
          'REST API for SUNRAY – World Innovation Summit & Festival 2027, Shillong.\n\n' +
          'Every JSON response is `{ success, message, data }` or `{ success: false, message, code, errors }`. Money is in paise (₹1 = 100). ' +
          'Authenticated routes need `Authorization: Bearer <accessToken>`; refresh and logout use the HttpOnly cookie plus the header `X-Requested-With: swisf`.',
      },
      servers: [{ url: app.env.PUBLIC_API_URL }],
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs', uiConfig: { docExpansion: 'list', deepLinking: true, persistAuthorization: false } });
});
