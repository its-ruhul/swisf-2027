import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, cookieValue, createUser, db, lastEmail, resetDb, tokenFromEmail, type TestApp } from './helpers.js';

let app: TestApp;
beforeAll(async () => {
  ({ app } = await buildTestApp());
});
afterAll(async () => app.close());
beforeEach(resetDb);

const CSRF = { 'x-requested-with': 'swisf' };
const register = (body: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { fullName: 'Asha Lyngdoh', email: 'asha@example.com', password: 'Sunrise2027', ...body } });

describe('registration', () => {
  it('creates an account, hashes the password and sends a verification email', async () => {
    const res = await register({});
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.user).toMatchObject({ email: 'asha@example.com', role: 'USER', isEmailVerified: false });
    expect(body.data.user.passwordHash).toBeUndefined();
    expect(body.data.accessToken).toBeTypeOf('string');
    expect(cookieValue(res, 'swisf_rt')).toBeTruthy();
    const stored = await db.user.findUniqueOrThrow({ where: { email: 'asha@example.com' } });
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await lastEmail('asha@example.com', 'verify-email')).toBeTruthy();
  });

  it('rejects a duplicate email, case-insensitively', async () => {
    await register({});
    const res = await register({ email: 'ASHA@example.com' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ success: false, code: 'EMAIL_TAKEN' });
  });

  it('validates input with field errors', async () => {
    const res = await register({ email: 'not-an-email', password: 'short' });
    expect(res.statusCode).toBe(400);
    expect(res.json().success).toBe(false);
    expect(res.json().errors.length).toBeGreaterThan(0);
  });

  it('rejects unknown fields such as a self-assigned role', async () => {
    const res = await register({ role: 'SUPER_ADMIN' });
    expect(res.statusCode).toBe(400);
  });
});

describe('login', () => {
  it('logs in with the right password', async () => {
    const u = await createUser(app);
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: u.email.toUpperCase(), password: u.password } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.user.id).toBe(u.user.id);
    const cookie = (res.headers['set-cookie'] as string | string[]).toString();
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Path=/api/v1/auth');
  });

  it('rejects a wrong password and an unknown email with the same message', async () => {
    const u = await createUser(app);
    const wrong = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: u.email, password: 'Wrong12345' } });
    const unknown = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'nobody@example.com', password: 'Wrong12345' } });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json().message).toBe(unknown.json().message);
  });

  it('locks the account after 5 failed attempts', async () => {
    const u = await createUser(app);
    for (let i = 0; i < 5; i++) await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: u.email, password: 'Wrong12345' } });
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: u.email, password: u.password } });
    expect(res.statusCode).toBe(423);
  });
});

describe('refresh tokens', () => {
  async function login() {
    const u = await createUser(app);
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: u.email, password: u.password } });
    return { u, rt: cookieValue(res, 'swisf_rt')! };
  }
  const refresh = (rt: string, headers: Record<string, string> = CSRF) => app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers, cookies: { swisf_rt: rt } });

  it('rotates the refresh token and stores only its hash', async () => {
    const { rt } = await login();
    const res = await refresh(rt);
    expect(res.statusCode).toBe(200);
    const next = cookieValue(res, 'swisf_rt')!;
    expect(next).toBeTruthy();
    expect(next).not.toBe(rt);
    expect(res.json().data.accessToken).toBeTypeOf('string');
    const rows = await db.refreshToken.findMany();
    expect(rows.every((r) => r.tokenHash !== rt && r.tokenHash !== next)).toBe(true);
  });

  it('treats reuse of a rotated token as theft and revokes the whole family', async () => {
    const { rt } = await login();
    const next = cookieValue(await refresh(rt), 'swisf_rt')!;
    const reuse = await refresh(rt);
    expect(reuse.statusCode).toBe(401);
    expect(reuse.json().code).toBe('REFRESH_TOKEN_REUSED');
    // The legitimate newer token is now revoked too.
    expect((await refresh(next)).statusCode).toBe(401);
  });

  it('requires the X-Requested-With header (CSRF protection)', async () => {
    const { rt } = await login();
    expect((await refresh(rt, {})).statusCode).toBe(403);
  });

  it('logout revokes the refresh token', async () => {
    const { rt } = await login();
    const out = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: CSRF, cookies: { swisf_rt: rt } });
    expect(out.statusCode).toBe(200);
    expect((await refresh(rt)).statusCode).toBe(401);
  });
});

describe('email verification and password reset', () => {
  it('verifies the email from the emailed link', async () => {
    await register({});
    const mail = await lastEmail('asha@example.com', 'verify-email');
    const token = tokenFromEmail(mail!.text);
    const page = await app.inject({ method: 'GET', url: `/api/v1/auth/verify-email?token=${encodeURIComponent(token)}` });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect((await db.user.findUniqueOrThrow({ where: { email: 'asha@example.com' } })).isEmailVerified).toBe(true);
    // Single use.
    const again = await app.inject({ method: 'POST', url: '/api/v1/auth/verify-email', payload: { token } });
    expect(again.statusCode).toBe(400);
  });

  it('resets the password, signs out every session and leaves no enumeration signal', async () => {
    const u = await createUser(app);
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: u.email, password: u.password } });
    const rt = cookieValue(login, 'swisf_rt')!;

    const unknown = await app.inject({ method: 'POST', url: '/api/v1/auth/forgot-password', payload: { email: 'nobody@example.com' } });
    const known = await app.inject({ method: 'POST', url: '/api/v1/auth/forgot-password', payload: { email: u.email } });
    expect(unknown.statusCode).toBe(200);
    expect(known.json().message).toBe(unknown.json().message);

    const token = tokenFromEmail((await lastEmail(u.email, 'password-reset'))!.text);
    const reset = await app.inject({ method: 'POST', url: '/api/v1/auth/reset-password', payload: { token, password: 'BrandNew2027' } });
    expect(reset.statusCode).toBe(200);

    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: u.email, password: u.password } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: u.email, password: 'BrandNew2027' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers: CSRF, cookies: { swisf_rt: rt } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/reset-password', payload: { token, password: 'Another2027' } })).statusCode).toBe(400);
  });

  it('serves the reset form and accepts its urlencoded post', async () => {
    const u = await createUser(app);
    await app.inject({ method: 'POST', url: '/api/v1/auth/forgot-password', payload: { email: u.email } });
    const token = tokenFromEmail((await lastEmail(u.email, 'password-reset'))!.text);
    const form = await app.inject({ method: 'GET', url: `/api/v1/auth/reset-password?token=${encodeURIComponent(token)}` });
    expect(form.body).toContain('<form');
    const mismatch = await app.inject({ method: 'POST', url: '/api/v1/auth/reset-password/form', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams({ token, password: 'FormPass2027', confirm: 'Different2027' }).toString() });
    expect(mismatch.statusCode).toBe(400);
    const done = await app.inject({ method: 'POST', url: '/api/v1/auth/reset-password/form', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams({ token, password: 'FormPass2027', confirm: 'FormPass2027' }).toString() });
    expect(done.statusCode).toBe(200);
    expect(done.body).toContain('Password changed');
  });
});

describe('profile', () => {
  it('returns and updates the current user; protected without a token', async () => {
    const u = await createUser(app);
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: 'Bearer nonsense' } })).statusCode).toBe(401);
    const me = await app.inject({ method: 'GET', url: '/api/v1/users/me', headers: u.auth });
    expect(me.json().data.email).toBe(u.email);
    const upd = await app.inject({ method: 'PATCH', url: '/api/v1/users/me', headers: u.auth, payload: { institution: 'NIT Meghalaya', phone: '+91 98765 43210' } });
    expect(upd.json().data.institution).toBe('NIT Meghalaya');
  });

  it('changes the password only with the current one', async () => {
    const u = await createUser(app);
    const bad = await app.inject({ method: 'PATCH', url: '/api/v1/users/me/password', headers: u.auth, payload: { currentPassword: 'Nope12345', newPassword: 'Changed2027' } });
    expect(bad.statusCode).toBe(400);
    const good = await app.inject({ method: 'PATCH', url: '/api/v1/users/me/password', headers: u.auth, payload: { currentPassword: u.password, newPassword: 'Changed2027' } });
    expect(good.statusCode).toBe(200);
  });

  it('blocks deactivated accounts immediately, even with a valid token', async () => {
    const u = await createUser(app);
    await db.user.update({ where: { id: u.user.id }, data: { isActive: false } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me', headers: u.auth })).statusCode).toBe(401);
  });
});
