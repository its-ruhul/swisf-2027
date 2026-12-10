import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Prisma, UserRole } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { createPrismaClient } from '../src/config/database.js';
import { loadEnv } from '../src/config/env.js';
import { hmacSha256 } from '../src/common/utils/crypto.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { MemoryTransport } from '../src/modules/notifications/email.service.js';
import type { GatewayPayment, PaymentGateway } from '../src/modules/payments/gateway.js';
import { RazorpayGateway } from '../src/modules/payments/gateway.js';

export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://swisf:swisf@localhost:5432/swisf_test';
export const db = createPrismaClient(TEST_DB_URL);

export const KEY_SECRET = 'test_key_secret_123';
export const WEBHOOK_SECRET = 'test_webhook_secret_456';

export function testEnv(extra: Record<string, string> = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DB_URL,
    JWT_ACCESS_SECRET: 'test-secret-that-is-long-enough-0123456789',
    LOG_LEVEL: 'silent',
    EMAIL_PROVIDER: 'memory',
    COOKIE_SECURE: 'false',
    CORS_ORIGINS: 'https://its-ruhul.github.io,http://localhost:5173',
    PUBLIC_API_URL: 'http://api.test',
    FRONTEND_URL: 'https://its-ruhul.github.io/swisf-2027',
    PAYMENTS_ENABLED: 'true',
    RAZORPAY_KEY_ID: 'rzp_test_key',
    RAZORPAY_KEY_SECRET: KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    CERTIFICATES_ENABLED: 'true',
    UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'swisf-uploads-')),
    SWAGGER_ENABLED: 'false',
    ORGANISER_EMAIL: 'team@example.com',
    ...extra,
  });
}

/**
 * Razorpay stand-in: real signature checks (inherited from RazorpayGateway, using
 * the test secrets) but orders/payments live in memory instead of calling the API.
 */
export class FakeGateway extends RazorpayGateway implements PaymentGateway {
  orders = new Map<string, { id: string; amount: number; currency: string; receipt?: string }>();
  payments = new Map<string, GatewayPayment>();
  refunds: Array<{ paymentId: string; amount: number }> = [];
  private n = 0;

  override async createOrder(input: { amount: number; currency: string; receipt: string }) {
    const order = { id: `order_${++this.n}`, amount: input.amount, currency: input.currency, receipt: input.receipt };
    this.orders.set(order.id, order);
    return order;
  }
  override async fetchPayment(id: string) {
    const p = this.payments.get(id);
    if (!p) throw new Error('payment not found');
    return p;
  }
  override async refund(paymentId: string, amount: number) {
    this.refunds.push({ paymentId, amount });
    return { id: `rfnd_${this.refunds.length}`, amount, status: 'processed' };
  }
  /** Simulate the customer paying in Checkout. Returns what Checkout hands the browser. */
  pay(orderId: string, status = 'captured') {
    const order = this.orders.get(orderId)!;
    const id = `pay_${++this.n}`;
    this.payments.set(id, { id, order_id: orderId, amount: order.amount, currency: order.currency, status });
    return { razorpay_order_id: orderId, razorpay_payment_id: id, razorpay_signature: hmacSha256(KEY_SECRET, `${orderId}|${id}`) };
  }
}

export async function buildTestApp(opts: { env?: Record<string, string>; rateLimit?: boolean } = {}) {
  const env = testEnv(opts.env);
  const mail = new MemoryTransport();
  const gateway = new FakeGateway(env);
  const app = await buildApp({ env, db, overrides: { emailTransport: mail, paymentGateway: gateway }, rateLimit: opts.rateLimit ?? false, logger: false });
  await app.ready();
  return { app, mail, gateway, env };
}

export type TestApp = Awaited<ReturnType<typeof buildTestApp>>['app'];

export async function resetDb() {
  const tables = await db.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
}

let userN = 0;
export async function createUser(app: TestApp, opts: { role?: UserRole; verified?: boolean; email?: string; password?: string; fullName?: string } = {}) {
  const email = opts.email ?? `user${++userN}-${Date.now()}@example.com`;
  const password = opts.password ?? 'Password123';
  const user = await db.user.create({
    data: { email, fullName: opts.fullName ?? `Test User ${userN}`, passwordHash: await hashPassword(password), role: opts.role ?? 'USER', isEmailVerified: opts.verified ?? true },
  });
  const token = app.jwt.sign({ sub: user.id, role: user.role, typ: 'access' });
  return { user, token, email, password, auth: { authorization: `Bearer ${token}` } };
}

const day = 86400_000;
export function eventData(over: Partial<Prisma.EventUncheckedCreateInput> = {}): Prisma.EventUncheckedCreateInput {
  const n = Math.random().toString(36).slice(2, 8);
  return {
    title: `Startup Pitch Arena ${n}`,
    slug: `pitch-arena-${n}`,
    description: 'Test event',
    category: 'Competition',
    startDate: new Date(Date.now() + 30 * day),
    endDate: new Date(Date.now() + 31 * day),
    status: 'PUBLISHED',
    ...over,
  };
}

export const createEvent = (over: Partial<Prisma.EventUncheckedCreateInput> = {}) => db.event.create({ data: eventData(over) });

/** Tokens are only in emails; read the latest outbox email to a recipient. */
export async function lastEmail(to: string, template?: string) {
  return db.emailOutbox.findFirst({ where: { to, ...(template ? { template } : {}) }, orderBy: { createdAt: 'desc' } });
}

export const tokenFromEmail = (text: string) => decodeURIComponent(/token=([^\s&"]+)/.exec(text)![1]!);

export function cookieValue(res: { headers: Record<string, unknown> }, name: string) {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  for (const c of list) {
    const m = new RegExp(`^${name}=([^;]*)`).exec(c);
    if (m) return m[1];
  }
  return undefined;
}
