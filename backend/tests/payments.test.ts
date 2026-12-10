import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hmacSha256 } from '../src/common/utils/crypto.js';
import { buildTestApp, createEvent, createUser, db, FakeGateway, resetDb, WEBHOOK_SECRET, type TestApp } from './helpers.js';

let app: TestApp;
let gateway: FakeGateway;
beforeAll(async () => {
  ({ app, gateway } = await buildTestApp());
});
afterAll(async () => app.close());
beforeEach(resetDb);

async function pendingRegistration(fee = 50000) {
  const e = await createEvent({ registrationFee: fee, maxParticipants: 5 });
  const u = await createUser(app);
  const reg = (await app.inject({ method: 'POST', url: '/api/v1/registrations', headers: u.auth, payload: { eventId: e.id } })).json().data;
  return { e, u, reg };
}
async function order(u: { auth: Record<string, string> }, registrationId: string) {
  return app.inject({ method: 'POST', url: '/api/v1/payments/create-order', headers: u.auth, payload: { registrationId } });
}
function webhook(body: object, opts: { secret?: string; eventId?: string } = {}) {
  const raw = JSON.stringify(body);
  return app.inject({
    method: 'POST',
    url: '/api/v1/payments/webhook',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': hmacSha256(opts.secret ?? WEBHOOK_SECRET, raw), ...(opts.eventId ? { 'x-razorpay-event-id': opts.eventId } : {}) },
    payload: raw,
  });
}
const captured = (orderId: string, paymentId: string, amount: number) => ({ event: 'payment.captured', payload: { payment: { entity: { id: paymentId, order_id: orderId, amount, status: 'captured' } } } });

describe('paid registration', () => {
  it('starts pending, creates one order (idempotent) and returns Checkout options', async () => {
    const { u, reg } = await pendingRegistration();
    expect(reg).toMatchObject({ registrationStatus: 'PENDING', paymentStatus: 'PENDING', amount: 50000 });
    const o1 = await order(u, reg.id);
    expect(o1.statusCode).toBe(200);
    expect(o1.json().data).toMatchObject({ keyId: 'rzp_test_key', amount: 50000, currency: 'INR', name: 'SWISF 2027' });
    const o2 = await order(u, reg.id);
    expect(o2.json().data.orderId).toBe(o1.json().data.orderId);
    expect(await db.payment.count()).toBe(1);
  });

  it('confirms the registration only after the signature verifies on the server', async () => {
    const { u, reg } = await pendingRegistration();
    const { orderId } = (await order(u, reg.id)).json().data;
    const checkout = gateway.pay(orderId);
    const res = await app.inject({ method: 'POST', url: '/api/v1/payments/verify', headers: u.auth, payload: checkout });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe('PAID');
    const after = await db.registration.findUniqueOrThrow({ where: { id: reg.id } });
    expect(after).toMatchObject({ registrationStatus: 'CONFIRMED', paymentStatus: 'PAID' });
    expect(await db.emailOutbox.count({ where: { template: 'payment-received' } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { template: 'registration-confirmed' } })).toBe(1);
  });

  it('rejects a forged signature and leaves the registration unpaid', async () => {
    const { u, reg } = await pendingRegistration();
    const { orderId } = (await order(u, reg.id)).json().data;
    const checkout = gateway.pay(orderId);
    const res = await app.inject({ method: 'POST', url: '/api/v1/payments/verify', headers: u.auth, payload: { ...checkout, razorpay_signature: 'f'.repeat(64) } });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('INVALID_SIGNATURE');
    expect((await db.registration.findUniqueOrThrow({ where: { id: reg.id } })).paymentStatus).toBe('PENDING');
  });

  it('does not trust a valid signature for a payment that did not complete', async () => {
    const { u, reg } = await pendingRegistration();
    const { orderId } = (await order(u, reg.id)).json().data;
    const checkout = gateway.pay(orderId, 'failed');
    const res = await app.inject({ method: 'POST', url: '/api/v1/payments/verify', headers: u.auth, payload: checkout });
    expect(res.statusCode).toBe(422);
    expect((await db.registration.findUniqueOrThrow({ where: { id: reg.id } })).paymentStatus).toBe('PENDING');
  });

  it('refuses to pay for someone else’s registration', async () => {
    const { reg } = await pendingRegistration();
    const other = await createUser(app);
    expect((await order(other, reg.id)).statusCode).toBe(404);
  });

  it('paid registrations cannot be self-cancelled', async () => {
    const { u, reg } = await pendingRegistration();
    const { orderId } = (await order(u, reg.id)).json().data;
    await app.inject({ method: 'POST', url: '/api/v1/payments/verify', headers: u.auth, payload: gateway.pay(orderId) });
    const res = await app.inject({ method: 'PATCH', url: `/api/v1/registrations/${reg.id}/cancel`, headers: u.auth });
    expect(res.json().code).toBe('PAID_REGISTRATION');
  });
});

describe('webhooks', () => {
  it('marks the payment paid from a signed payment.captured event', async () => {
    const { u, reg } = await pendingRegistration();
    const { orderId } = (await order(u, reg.id)).json().data;
    const res = await webhook(captured(orderId, 'pay_hook_1', 50000), { eventId: 'evt_1' });
    expect(res.statusCode).toBe(200);
    expect((await db.registration.findUniqueOrThrow({ where: { id: reg.id } })).registrationStatus).toBe('CONFIRMED');
  });

  it('processes a duplicate webhook only once', async () => {
    const { u, reg } = await pendingRegistration();
    const { orderId } = (await order(u, reg.id)).json().data;
    await webhook(captured(orderId, 'pay_hook_2', 50000), { eventId: 'evt_dup' });
    const again = await webhook(captured(orderId, 'pay_hook_2', 50000), { eventId: 'evt_dup' });
    expect(again.json().data.duplicate).toBe(true);
    // A different event for an already-paid order changes nothing either.
    await webhook({ event: 'order.paid', payload: { payment: { entity: { id: 'pay_hook_2', order_id: orderId, amount: 50000 } } } }, { eventId: 'evt_other' });
    expect(await db.emailOutbox.count({ where: { template: 'payment-received' } })).toBe(1);
  });

  it('webhook and checkout verify racing each other confirm once', async () => {
    const { u, reg } = await pendingRegistration();
    const { orderId } = (await order(u, reg.id)).json().data;
    const checkout = gateway.pay(orderId);
    await Promise.all([
      app.inject({ method: 'POST', url: '/api/v1/payments/verify', headers: u.auth, payload: checkout }),
      webhook(captured(orderId, checkout.razorpay_payment_id, 50000), { eventId: 'evt_race' }),
    ]);
    expect(await db.emailOutbox.count({ where: { template: 'registration-confirmed' } })).toBe(1);
  });

  it('rejects a webhook with a bad signature', async () => {
    const { u, reg } = await pendingRegistration();
    const { orderId } = (await order(u, reg.id)).json().data;
    const res = await webhook(captured(orderId, 'pay_x', 50000), { secret: 'wrong-secret' });
    expect(res.statusCode).toBe(400);
    expect((await db.payment.findFirstOrThrow()).status).toBe('PENDING');
  });

  it('records a failed payment and keeps the seat held for a retry', async () => {
    const { u, reg } = await pendingRegistration();
    const { orderId } = (await order(u, reg.id)).json().data;
    await webhook({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_f', order_id: orderId, amount: 50000, error_description: 'Card declined' } } } }, { eventId: 'evt_fail' });
    const p = await db.payment.findFirstOrThrow();
    expect(p).toMatchObject({ status: 'FAILED', failureReason: 'Card declined' });
    expect((await db.registration.findUniqueOrThrow({ where: { id: reg.id } })).registrationStatus).toBe('PENDING');
    // Retry creates a fresh order.
    const retry = await order(u, reg.id);
    expect(retry.json().data.orderId).not.toBe(orderId);
  });
});

describe('holds, refunds and switches', () => {
  it('releases unpaid seats after the hold window and lets the user register again', async () => {
    const { e, u, reg } = await pendingRegistration();
    await db.registration.update({ where: { id: reg.id }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });
    expect((await order(u, reg.id)).json().code).toBe('HOLD_EXPIRED');
    const again = await app.inject({ method: 'POST', url: '/api/v1/registrations', headers: u.auth, payload: { eventId: e.id } });
    expect(again.statusCode).toBe(201);
    expect((await db.registration.findUniqueOrThrow({ where: { id: reg.id } })).registrationStatus).toBe('CANCELLED');
  });

  it('lets a finance manager refund, cancelling the registration', async () => {
    const { u, reg } = await pendingRegistration();
    const { orderId } = (await order(u, reg.id)).json().data;
    await app.inject({ method: 'POST', url: '/api/v1/payments/verify', headers: u.auth, payload: gateway.pay(orderId) });
    const payment = await db.payment.findFirstOrThrow();
    const admin = await createUser(app, { role: 'ADMIN' });
    expect((await app.inject({ method: 'POST', url: `/api/v1/admin/payments/${payment.id}/refund`, headers: admin.auth, payload: {} })).statusCode).toBe(403);
    const fin = await createUser(app, { role: 'FINANCE_MANAGER' });
    const res = await app.inject({ method: 'POST', url: `/api/v1/admin/payments/${payment.id}/refund`, headers: fin.auth, payload: { reason: 'Event moved' } });
    expect(res.json().data.status).toBe('REFUNDED');
    expect(gateway.refunds).toContainEqual({ paymentId: payment.gatewayPaymentId, amount: 50000 });
    expect((await db.registration.findUniqueOrThrow({ where: { id: reg.id } })).registrationStatus).toBe('CANCELLED');
  });
});

describe('payments disabled', () => {
  it('refuses paid registrations but keeps free ones working', async () => {
    const { app: off } = await buildTestApp({ env: { PAYMENTS_ENABLED: 'false' } });
    try {
      const paid = await createEvent({ registrationFee: 10000 });
      const free = await createEvent();
      const u = await createUser(off);
      expect((await off.inject({ method: 'POST', url: '/api/v1/registrations', headers: u.auth, payload: { eventId: paid.id } })).statusCode).toBe(503);
      expect((await off.inject({ method: 'POST', url: '/api/v1/registrations', headers: u.auth, payload: { eventId: free.id } })).statusCode).toBe(201);
      expect((await off.inject({ method: 'GET', url: '/api/v1/payments/config' })).json().data).toEqual({ enabled: false, keyId: null });
    } finally {
      await off.close();
    }
  });
});
