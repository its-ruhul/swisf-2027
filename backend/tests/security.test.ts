import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { toCsv } from '../src/common/utils/csv.js';
import { availability } from '../src/modules/registrations/availability.js';
import { buildTestApp, resetDb, type TestApp } from './helpers.js';

describe('rate limiting', () => {
  let app: TestApp;
  beforeAll(async () => {
    ({ app } = await buildTestApp({ rateLimit: true }));
  });
  afterAll(async () => app.close());
  beforeEach(resetDb);

  it('limits login attempts per IP', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      codes.push((await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'x@example.com', password: 'Wrong12345' } })).statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });
});

describe('configuration safety', () => {
  const base = { DATABASE_URL: 'postgresql://x', JWT_ACCESS_SECRET: 'x'.repeat(40) };
  it('rejects short JWT secrets and incomplete payment config', () => {
    expect(() => loadEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadEnv({ ...base, PAYMENTS_ENABLED: 'true' })).toThrow(/RAZORPAY/);
  });
  it('refuses unsafe production settings', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'k', CORS_ORIGINS: '*' })).toThrow(/CORS_ORIGINS/);
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', EMAIL_PROVIDER: 'console' })).toThrow(/EMAIL_PROVIDER/);
    expect(loadEnv({ ...base, NODE_ENV: 'production', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'k', CORS_ORIGINS: 'https://its-ruhul.github.io' }).PORT).toBe(4000);
  });
});

describe('helpers', () => {
  it('CSV escapes quotes, commas, newlines and formulas', () => {
    const csv = toCsv(['a', 'b'], [['x,y', 'he said "hi"'], ['=1+1', 'line\nbreak'], [null, new Date('2027-04-25T03:30:00Z')]]);
    expect(csv).toBe('﻿a,b\r\n"x,y","he said ""hi"""\r\n\'=1+1,"line\nbreak"\r\n,2027-04-25T03:30:00.000Z\r\n');
  });
  it('availability closes at the event start when no deadline is set', () => {
    const now = new Date('2027-04-25T00:00:00Z');
    expect(availability({ status: 'PUBLISHED', startAt: new Date('2027-04-24T00:00:00Z') }, null, 0, now).reason).toBe('DEADLINE_PASSED');
    expect(availability({ status: 'PUBLISHED', startAt: new Date('2027-04-26T00:00:00Z') }, 2, 2, now).reason).toBe('FULL');
    expect(availability({ status: 'PUBLISHED', startAt: new Date('2027-04-26T00:00:00Z') }, null, 999, now)).toMatchObject({ isOpen: true, remaining: null });
  });
});
