import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, createEvent, createUser, db, resetDb, type TestApp } from './helpers.js';
import { MemoryTransport } from '../src/modules/notifications/email.service.js';

let app: TestApp;
let mail: MemoryTransport;
beforeAll(async () => {
  ({ app, mail } = await buildTestApp());
});
afterAll(async () => app.close());
beforeEach(resetDb);

describe('role permissions', () => {
  it('maps each role to the right admin endpoints', async () => {
    const roles = ['USER', 'FINANCE_MANAGER', 'REGISTRATION_MANAGER', 'EVENT_MANAGER', 'ADMIN', 'SUPER_ADMIN'] as const;
    const users = Object.fromEntries(await Promise.all(roles.map(async (r) => [r, await createUser(app, { role: r })] as const)));
    const status = async (role: (typeof roles)[number], url: string) => (await app.inject({ method: 'GET', url, headers: users[role]!.auth })).statusCode;
    const matrix: Array<[string, Record<(typeof roles)[number], number>]> = [
      ['/api/v1/admin/dashboard', { USER: 403, FINANCE_MANAGER: 200, REGISTRATION_MANAGER: 200, EVENT_MANAGER: 200, ADMIN: 200, SUPER_ADMIN: 200 }],
      ['/api/v1/admin/payments', { USER: 403, FINANCE_MANAGER: 200, REGISTRATION_MANAGER: 403, EVENT_MANAGER: 403, ADMIN: 200, SUPER_ADMIN: 200 }],
      ['/api/v1/admin/leads/interest', { USER: 403, FINANCE_MANAGER: 403, REGISTRATION_MANAGER: 200, EVENT_MANAGER: 403, ADMIN: 200, SUPER_ADMIN: 200 }],
      ['/api/v1/admin/users', { USER: 403, FINANCE_MANAGER: 403, REGISTRATION_MANAGER: 403, EVENT_MANAGER: 403, ADMIN: 403, SUPER_ADMIN: 200 }],
      ['/api/v1/admin/activity-logs', { USER: 403, FINANCE_MANAGER: 403, REGISTRATION_MANAGER: 403, EVENT_MANAGER: 403, ADMIN: 200, SUPER_ADMIN: 200 }],
      ['/api/v1/admin/settings', { USER: 403, FINANCE_MANAGER: 403, REGISTRATION_MANAGER: 403, EVENT_MANAGER: 403, ADMIN: 200, SUPER_ADMIN: 200 }],
    ];
    for (const [url, expected] of matrix) {
      for (const role of roles) expect([url, role, await status(role, url)]).toEqual([url, role, expected[role]]);
    }
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/dashboard' })).statusCode).toBe(401);
  });

  it('only super admins change roles, and the last super admin cannot be demoted', async () => {
    const sup = await createUser(app, { role: 'SUPER_ADMIN' });
    const admin = await createUser(app, { role: 'ADMIN' });
    const u = await createUser(app);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/admin/users/${u.user.id}/role`, headers: admin.auth, payload: { role: 'ADMIN' } })).statusCode).toBe(403);
    const ok = await app.inject({ method: 'PATCH', url: `/api/v1/admin/users/${u.user.id}/role`, headers: sup.auth, payload: { role: 'EVENT_MANAGER' } });
    expect(ok.json().data.role).toBe('EVENT_MANAGER');
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/admin/users/${sup.user.id}/role`, headers: sup.auth, payload: { role: 'USER' } })).statusCode).toBe(409);
    // The new role applies to the existing token straight away.
    expect((await app.inject({ method: 'POST', url: '/api/v1/events', headers: u.auth, payload: { title: 'New event', description: 'x', category: 'Session', startDate: new Date(Date.now() + 9e8).toISOString(), endDate: new Date(Date.now() + 9.1e8).toISOString() } })).statusCode).toBe(201);
    const log = await app.inject({ method: 'GET', url: '/api/v1/admin/activity-logs?action=user.role', headers: sup.auth });
    expect(log.json().data.items[0]).toMatchObject({ action: 'user.role_changed', entityId: u.user.id });
  });

  it('dashboard and analytics return totals', async () => {
    const e = await createEvent();
    const u = await createUser(app);
    await app.inject({ method: 'POST', url: '/api/v1/registrations', headers: u.auth, payload: { eventId: e.id } });
    const admin = await createUser(app, { role: 'ADMIN' });
    const dash = (await app.inject({ method: 'GET', url: '/api/v1/admin/dashboard', headers: admin.auth })).json().data;
    expect(dash.registrations.byStatus.CONFIRMED).toBe(1);
    expect(dash.revenue.collectedPaise).toBe(0);
    const an = (await app.inject({ method: 'GET', url: '/api/v1/admin/analytics?days=7', headers: admin.auth })).json().data;
    expect(an.registrationsPerDay[0].count).toBe(1);
    expect(an.perEvent[0]).toMatchObject({ eventId: e.id, confirmed: 1 });
    const parts = (await app.inject({ method: 'GET', url: '/api/v1/admin/participants', headers: admin.auth })).json().data;
    expect(parts.items.map((p: { id: string }) => p.id)).toEqual([u.user.id]);
  });
});

describe('public forms (replacing the Google Forms and mailto links)', () => {
  it('stores an interest registration, acknowledges it and alerts the organisers', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/interest-registrations', payload: { fullName: 'Banri Syiem', email: 'Banri@Example.com', category: 'Student', organisation: 'NEHU', consent: true } });
    expect(res.statusCode).toBe(201);
    const ref = res.json().data.referenceNumber;
    expect(ref).toMatch(/^SW27-INT-/);
    expect(await db.emailOutbox.count({ where: { to: 'banri@example.com', template: 'lead-ack' } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { to: 'team@example.com', template: 'organiser-alert' } })).toBe(1);
    // Resubmitting updates rather than duplicates.
    await app.inject({ method: 'POST', url: '/api/v1/interest-registrations', payload: { fullName: 'Banri Syiem', email: 'banri@example.com', category: 'Founder / Startup', consent: true } });
    const rows = await db.interestRegistration.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ category: 'Founder / Startup', submissions: 2, referenceNumber: ref });
  });

  it('requires consent and a valid category', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/interest-registrations', payload: { fullName: 'X Y', email: 'x@example.com', category: 'Alien', consent: false } });
    expect(res.statusCode).toBe(400);
  });

  it('silently drops honeypot submissions', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/school-registrations', payload: { schoolName: 'Spam School', city: 'Shillong', state: 'Meghalaya', contactName: 'Bot', email: 'bot@example.com', phone: '+919999999999', nickname: 'gotcha' } });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.referenceNumber).toBeNull();
    expect(await db.schoolRegistration.count()).toBe(0);
  });

  it('handles schools and sponsorship enquiries, and admins can triage and export them', async () => {
    const school = await app.inject({ method: 'POST', url: '/api/v1/school-registrations', payload: { schoolName: 'St. Edmund’s School', city: 'Shillong', state: 'Meghalaya', contactName: 'Mrs Lyngdoh', email: 'principal@school.example', phone: '+91 98630 00000', expectedStudents: 40 } });
    expect(school.statusCode).toBe(201);
    const dup = await app.inject({ method: 'POST', url: '/api/v1/school-registrations', payload: { schoolName: 'St. Edmund’s School', city: 'Shillong', state: 'Meghalaya', contactName: 'Mrs Lyngdoh', email: 'principal@school.example', phone: '+91 98630 00000' } });
    expect(dup.statusCode).toBe(409);

    const tier = await db.sponsorTier.create({ data: { name: 'Media Partner', displayOrder: 6 } });
    const opts = (await app.inject({ method: 'GET', url: '/api/v1/leads/options' })).json().data;
    expect(opts.sponsorTiers).toEqual([{ id: tier.id, name: 'Media Partner' }]);
    const sp = await app.inject({ method: 'POST', url: '/api/v1/sponsorship-enquiries', payload: { organisation: 'Hill Radio', contactName: 'D. Marak', email: 'd@hillradio.example', tierId: tier.id, website: 'https://hillradio.example' } });
    expect(sp.statusCode).toBe(201);

    const mgr = await createUser(app, { role: 'REGISTRATION_MANAGER' });
    const list = (await app.inject({ method: 'GET', url: '/api/v1/admin/leads/schools', headers: mgr.auth })).json().data.items;
    expect(list).toHaveLength(1);
    const upd = await app.inject({ method: 'PATCH', url: `/api/v1/admin/leads/schools/${list[0].id}`, headers: mgr.auth, payload: { status: 'CONTACTED' } });
    expect(upd.json().data.status).toBe('CONTACTED');
    const csv = await app.inject({ method: 'GET', url: '/api/v1/admin/leads/sponsorship/export', headers: mgr.auth });
    expect(csv.body).toContain('Hill Radio');
  });

  it('delivers queued emails through the transport with retries', async () => {
    await app.inject({ method: 'POST', url: '/api/v1/contact', payload: { name: 'Visitor', email: 'v@example.com', subject: 'Hello', message: 'When are the dates?' } });
    mail.sent.length = 0;
    const sent = await app.services.email.processDue();
    expect(sent).toBe(2);
    expect(mail.sent.map((m) => m.to).sort()).toEqual(['team@example.com', 'v@example.com']);
    expect(await db.emailOutbox.count({ where: { status: 'SENT' } })).toBe(2);
    expect(mail.sent[0]!.html).toContain('SUNRAY');
  });
});

describe('content management', () => {
  it('publishes speakers, gallery and announcements only when published and current', async () => {
    const admin = await createUser(app, { role: 'ADMIN' });
    const sp = await app.inject({ method: 'POST', url: '/api/v1/speakers', headers: admin.auth, payload: { name: 'Speaker Name', designation: 'Founder', isPublished: false } });
    expect(sp.statusCode).toBe(201);
    expect((await app.inject({ method: 'GET', url: '/api/v1/speakers' })).json().data).toHaveLength(0);
    await app.inject({ method: 'PATCH', url: `/api/v1/speakers/${sp.json().data.id}`, headers: admin.auth, payload: { isPublished: true } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/speakers' })).json().data).toHaveLength(1);

    const past = new Date(Date.now() - 86400_000).toISOString();
    await app.inject({ method: 'POST', url: '/api/v1/announcements', headers: admin.auth, payload: { title: 'Expired', description: 'old', isPublished: true, publishAt: new Date(Date.now() - 2 * 86400_000).toISOString(), expiresAt: past } });
    await app.inject({ method: 'POST', url: '/api/v1/announcements', headers: admin.auth, payload: { title: 'Registrations open soon', description: 'Stay tuned', isPublished: true } });
    const ann = (await app.inject({ method: 'GET', url: '/api/v1/announcements' })).json().data;
    expect(ann.map((a: { title: string }) => a.title)).toEqual(['Registrations open soon']);

    const user = await createUser(app);
    expect((await app.inject({ method: 'POST', url: '/api/v1/gallery', headers: user.auth, payload: { title: 'x', imageUrl: 'https://img.example/x.webp' } })).statusCode).toBe(403);
    const bad = await app.inject({ method: 'POST', url: '/api/v1/schedule', headers: admin.auth, payload: { title: 'Opening', startTime: new Date(Date.now() + 9e8).toISOString(), endTime: new Date(Date.now() + 8e8).toISOString() } });
    expect(bad.statusCode).toBe(400);
  });

  it('groups published sponsors by tier', async () => {
    const admin = await createUser(app, { role: 'ADMIN' });
    const tier = (await app.inject({ method: 'POST', url: '/api/v1/sponsor-tiers', headers: admin.auth, payload: { name: 'Associate Partner', displayOrder: 1 } })).json().data;
    await app.inject({ method: 'POST', url: '/api/v1/sponsors', headers: admin.auth, payload: { name: 'Shown', logo: 'https://img.example/a.webp', tierId: tier.id, isPublished: true } });
    await app.inject({ method: 'POST', url: '/api/v1/sponsors', headers: admin.auth, payload: { name: 'Hidden', logo: 'https://img.example/b.webp', tierId: tier.id } });
    const data = (await app.inject({ method: 'GET', url: '/api/v1/sponsors' })).json().data;
    expect(data.tiers[0].sponsors.map((s: { name: string }) => s.name)).toEqual(['Shown']);
  });

  it('validates known settings and exposes only public ones', async () => {
    const admin = await createUser(app, { role: 'ADMIN' });
    const bad = await app.inject({ method: 'PUT', url: '/api/v1/admin/settings/countdown', headers: admin.auth, payload: { value: { enabled: 'yes' } } });
    expect(bad.statusCode).toBe(400);
    await app.inject({ method: 'PUT', url: '/api/v1/admin/settings/countdown', headers: admin.auth, payload: { value: { enabled: true, target: '2027-04-25T09:00:00+05:30', targetLabel: '25 April 2027', datesToBeAnnounced: false } } });
    await app.inject({ method: 'PUT', url: '/api/v1/admin/settings/internalNote', headers: admin.auth, payload: { value: 'secret', isPublic: false } });
    const pub = (await app.inject({ method: 'GET', url: '/api/v1/site-settings' })).json().data;
    expect(pub.countdown.datesToBeAnnounced).toBe(false);
    expect(pub.internalNote).toBeUndefined();
  });

  it('accepts real images only for uploads and serves them back', async () => {
    const admin = await createUser(app, { role: 'EVENT_MANAGER' });
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c00000000049454e44ae426082', 'hex');
    const form = (buf: Buffer, name: string, type: string) => {
      const boundary = '----swisf';
      const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), buf, Buffer.from(`\r\n--${boundary}--\r\n`)]);
      return { headers: { ...admin.auth, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: body };
    };
    const ok = await app.inject({ method: 'POST', url: '/api/v1/admin/uploads', ...form(png, 'logo.png', 'image/png') });
    expect(ok.statusCode).toBe(201);
    const url = new URL(ok.json().data.url);
    const served = await app.inject({ method: 'GET', url: url.pathname });
    expect(served.statusCode).toBe(200);
    expect(served.headers['content-type']).toBe('image/png');
    const fake = await app.inject({ method: 'POST', url: '/api/v1/admin/uploads', ...form(Buffer.from('<script>alert(1)</script>'), 'evil.png', 'image/png') });
    expect(fake.statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/uploads/images/..%2F..%2Fetc%2Fpasswd' })).statusCode).toBe(400);
  });
});

describe('workshops and certificates', () => {
  it('registers for a free workshop and respects capacity', async () => {
    const w = await db.workshop.create({ data: { title: 'Pitch deck clinic', slug: 'pitch-deck-clinic', description: 'x', startTime: new Date(Date.now() + 9e8), endTime: new Date(Date.now() + 9.1e8), capacity: 1, status: 'PUBLISHED' } });
    const a = await createUser(app);
    const b = await createUser(app);
    const ra = await app.inject({ method: 'POST', url: `/api/v1/workshops/${w.id}/register`, headers: a.auth });
    expect(ra.statusCode).toBe(201);
    expect(ra.json().data.registrationNumber).toMatch(/^SW27-WSP-/);
    expect((await app.inject({ method: 'POST', url: `/api/v1/workshops/${w.id}/register`, headers: b.auth })).json().code).toBe('REGISTRATION_FULL');
    expect((await app.inject({ method: 'GET', url: '/api/v1/workshops/pitch-deck-clinic' })).json().data.availability.remaining).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/api/v1/workshops/registrations/me', headers: a.auth })).json().data).toHaveLength(1);
  });

  it('issues certificates after the event and verifies them publicly with minimal data', async () => {
    const e = await createEvent({ startDate: new Date(Date.now() - 3 * 86400_000), endDate: new Date(Date.now() - 2 * 86400_000), status: 'COMPLETED' });
    const u = await createUser(app, { fullName: 'Meban Kharshiing' });
    const reg = await db.registration.create({ data: { registrationNumber: 'SW27-EVT-CERT0001', userId: u.user.id, eventId: e.id, registrationType: 'INDIVIDUAL', paymentStatus: 'NOT_REQUIRED', registrationStatus: 'CONFIRMED' } });
    const mgr = await createUser(app, { role: 'EVENT_MANAGER' });
    const user = await createUser(app);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/certificates', headers: user.auth, payload: { eventId: e.id } })).statusCode).toBe(403);
    const res = await app.inject({ method: 'POST', url: '/api/v1/admin/certificates', headers: mgr.auth, payload: { eventId: e.id } });
    expect(res.json().data).toEqual({ issued: 1, skipped: 0 });
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/certificates', headers: mgr.auth, payload: { registrationId: reg.id } })).json().data).toEqual({ issued: 0, skipped: 1 });
    const mine = (await app.inject({ method: 'GET', url: '/api/v1/certificates/me', headers: u.auth })).json().data;
    expect(mine).toHaveLength(1);
    const pdf = await app.inject({ method: 'GET', url: new URL(mine[0].certificateUrl).pathname });
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    const verify = await app.inject({ method: 'GET', url: `/api/v1/certificates/verify/${mine[0].certificateNumber}` });
    expect(verify.json().data).toEqual({ valid: true, certificateNumber: mine[0].certificateNumber, participantName: 'Meban Kharshiing', event: e.title, issuedAt: expect.any(String) });
    expect(JSON.stringify(verify.json())).not.toContain(u.email);
    expect((await app.inject({ method: 'GET', url: '/api/v1/certificates/verify/SW27-CERT-00000000' })).statusCode).toBe(404);
  });
});

describe('platform', () => {
  it('reports health without secrets', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual(['database', 'status', 'timestamp', 'uptimeSeconds']);
    expect(res.json()).toMatchObject({ status: 'ok', database: 'ok' });
  });

  it('allows only configured CORS origins, with credentials', async () => {
    const good = await app.inject({ method: 'OPTIONS', url: '/api/v1/events', headers: { origin: 'https://its-ruhul.github.io', 'access-control-request-method': 'GET' } });
    expect(good.headers['access-control-allow-origin']).toBe('https://its-ruhul.github.io');
    expect(good.headers['access-control-allow-credentials']).toBe('true');
    const bad = await app.inject({ method: 'OPTIONS', url: '/api/v1/events', headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' } });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns JSON errors for unknown routes and sets security headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ success: false });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
  });
});
