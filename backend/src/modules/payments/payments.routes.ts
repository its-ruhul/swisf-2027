import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AnyObject, Envelope, IdParams, PaginatedEnvelope, PaginationQuery, ShortText, StringEnum } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';

const paymentsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const { payments } = app.services;
  const security = [{ bearerAuth: [] }];
  const tags = ['Payments'];

  app.get('/payments/config', { schema: { tags, summary: 'Whether online payment is enabled, and the public Razorpay key', response: { 200: Envelope(Type.Object({ enabled: Type.Boolean(), keyId: Type.Union([Type.String(), Type.Null()]) })) } } }, async () =>
    ok({ enabled: app.env.PAYMENTS_ENABLED, keyId: app.env.PAYMENTS_ENABLED ? app.env.RAZORPAY_KEY_ID : null }),
  );

  app.post(
    '/payments/create-order',
    {
      preHandler: app.authenticate,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags,
        summary: 'Create a Razorpay order for my pending registration; returns Checkout options',
        security,
        body: Type.Object({ registrationId: Type.Optional(Type.String({ format: 'uuid' })), workshopRegistrationId: Type.Optional(Type.String({ format: 'uuid' })) }, { additionalProperties: false }),
        response: { 200: Envelope(AnyObject) },
      },
    },
    async (req) => ok(await payments.createOrder(req.auth!.id, req.body), 'Order created'),
  );

  app.post(
    '/payments/verify',
    {
      preHandler: app.authenticate,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags,
        summary: 'Verify the Razorpay Checkout response (signature checked on the server)',
        security,
        body: Type.Object(
          { razorpay_order_id: Type.String({ maxLength: 100 }), razorpay_payment_id: Type.String({ maxLength: 100 }), razorpay_signature: Type.String({ maxLength: 200 }) },
          { additionalProperties: false },
        ),
        response: { 200: Envelope(AnyObject) },
      },
    },
    async (req) => ok(await payments.verifyCheckout(req.auth!.id, req.body), 'Payment verified'),
  );

  // The webhook needs the exact raw bytes to check the signature, so it gets its own JSON parser.
  app.register(async (hook) => {
    hook.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: 1_048_576 }, (_req, body, done) => done(null, body));
    hook.post(
      '/payments/webhook',
      { config: { rateLimit: { max: 600, timeWindow: '1 minute' } }, schema: { tags, summary: 'Razorpay webhook (X-Razorpay-Signature verified)', response: { 200: Envelope(Type.Object({ duplicate: Type.Boolean() })) } } },
      async (req) => {
        const sig = req.headers['x-razorpay-signature'];
        const eventId = req.headers['x-razorpay-event-id'];
        const result = await payments.handleWebhook(req.body as Buffer, typeof sig === 'string' ? sig : undefined, typeof eventId === 'string' ? eventId : undefined);
        return ok(result, result.duplicate ? 'Already processed' : 'Processed');
      },
    );
  });

  app.get('/payments/me', { preHandler: app.authenticate, schema: { tags, summary: 'My payments', security, response: { 200: Envelope(Type.Array(AnyObject)) } } }, async (req) => ok(await payments.listMine(req.auth!.id)));

  app.get(
    '/admin/payments',
    { preHandler: app.authorize('payments:read'), schema: { tags: [...tags, 'Admin'], summary: 'All payments', security, querystring: Type.Composite([PaginationQuery, Type.Object({ status: Type.Optional(StringEnum(['PENDING', 'PAID', 'FAILED', 'REFUNDED'])) })]), response: { 200: PaginatedEnvelope(AnyObject) } } },
    async (req) => ok(await payments.list(req.query as never)),
  );

  app.post(
    '/admin/payments/:id/refund',
    { preHandler: app.authorize('payments:refund'), schema: { tags: [...tags, 'Admin'], summary: 'Refund a paid payment in full and cancel its registration', security, params: IdParams, body: Type.Object({ reason: Type.Optional(ShortText(300)) }, { additionalProperties: false }), response: { 200: Envelope(AnyObject) } } },
    async (req) => ok(await payments.refund(req.params.id, { actorId: req.auth?.id, ip: req.ip }, req.body.reason), 'Refund initiated'),
  );
};

export default paymentsRoutes;
