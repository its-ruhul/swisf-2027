import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, createEvent, createUser, db, resetDb, type TestApp } from './helpers.js';

let app: TestApp;
beforeAll(async () => {
  ({ app } = await buildTestApp());
});
afterAll(async () => app.close());
beforeEach(resetDb);

const future = (days: number) => new Date(Date.now() + days * 86400_000).toISOString();

describe('public events', () => {
  it('lists only published events, with availability', async () => {
    await createEvent({ title: 'Published one', maxParticipants: 50 });
    await createEvent({ title: 'Draft one', status: 'DRAFT' });
    await createEvent({ title: 'Archived one', status: 'ARCHIVED' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/events' });
    expect(res.statusCode).toBe(200);
    const { items, pagination } = res.json().data;
    expect(items.map((e: { title: string }) => e.title)).toEqual(['Published one']);
    expect(items[0].availability).toMatchObject({ capacity: 50, registered: 0, remaining: 50, isOpen: true });
    expect(pagination).toMatchObject({ page: 1, total: 1 });
  });

  it('searches, filters by category, sorts and paginates', async () => {
    await createEvent({ title: 'Student Innovation Challenge', category: 'Competition', startDate: new Date(future(40)), endDate: new Date(future(41)) });
    await createEvent({ title: 'Financial Literacy Session', category: 'Session', startDate: new Date(future(20)), endDate: new Date(future(21)) });
    await createEvent({ title: 'Pitch Arena', category: 'competition', startDate: new Date(future(10)), endDate: new Date(future(11)) });
    const byCat = (await app.inject({ method: 'GET', url: '/api/v1/events?category=Competition' })).json().data.items;
    expect(byCat).toHaveLength(2);
    const search = (await app.inject({ method: 'GET', url: '/api/v1/events?search=literacy' })).json().data.items;
    expect(search.map((e: { title: string }) => e.title)).toEqual(['Financial Literacy Session']);
    const sorted = (await app.inject({ method: 'GET', url: '/api/v1/events?sort=title&order=desc' })).json().data.items;
    expect(sorted[0].title).toBe('Student Innovation Challenge');
    const page2 = (await app.inject({ method: 'GET', url: '/api/v1/events?limit=2&page=2' })).json().data;
    expect(page2.items).toHaveLength(1);
    expect(page2.pagination.totalPages).toBe(2);
    const cats = (await app.inject({ method: 'GET', url: '/api/v1/events/categories' })).json().data;
    expect(cats.length).toBeGreaterThanOrEqual(2);
  });

  it('shows details by slug or id and hides drafts', async () => {
    const e = await createEvent({ slug: 'startup-pitch-arena' });
    const draft = await createEvent({ status: 'DRAFT' });
    expect((await app.inject({ method: 'GET', url: '/api/v1/events/startup-pitch-arena' })).json().data.id).toBe(e.id);
    expect((await app.inject({ method: 'GET', url: `/api/v1/events/${e.id}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/v1/events/${draft.slug}` })).statusCode).toBe(404);
  });
});

describe('managing events', () => {
  const body = { title: 'Startup Pitch Arena', description: 'Northeast startups pitch live', category: 'Competition', startDate: future(30), endDate: future(31), maxParticipants: 40, isTeamEvent: true, minTeamSize: 2, maxTeamSize: 4 };

  it('lets admins and event managers create events (slug generated, draft by default)', async () => {
    const admin = await createUser(app, { role: 'ADMIN' });
    const res = await app.inject({ method: 'POST', url: '/api/v1/events', headers: admin.auth, payload: body });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ slug: 'startup-pitch-arena', status: 'DRAFT', registrationFee: 0 });
    const mgr = await createUser(app, { role: 'EVENT_MANAGER' });
    const second = await app.inject({ method: 'POST', url: '/api/v1/events', headers: mgr.auth, payload: body });
    expect(second.json().data.slug).toBe('startup-pitch-arena-2');
    expect(await db.auditLog.count({ where: { action: 'event.created' } })).toBe(2);
  });

  it('refuses users without permission, and anonymous requests', async () => {
    const user = await createUser(app);
    const finance = await createUser(app, { role: 'FINANCE_MANAGER' });
    expect((await app.inject({ method: 'POST', url: '/api/v1/events', payload: body })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/events', headers: user.auth, payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/events', headers: finance.auth, payload: body })).statusCode).toBe(403);
    const e = await createEvent();
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/events/${e.id}`, headers: user.auth, payload: { title: 'Hacked' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/events/${e.id}`, headers: user.auth })).statusCode).toBe(403);
    expect((await db.event.findUniqueOrThrow({ where: { id: e.id } })).title).not.toBe('Hacked');
  });

  it('validates dates and team sizes', async () => {
    const admin = await createUser(app, { role: 'ADMIN' });
    const bad = await app.inject({ method: 'POST', url: '/api/v1/events', headers: admin.auth, payload: { ...body, endDate: future(1), minTeamSize: 5, maxTeamSize: 3 } });
    expect(bad.statusCode).toBe(400);
    const fields = bad.json().errors.map((e: { field: string }) => e.field);
    expect(fields).toEqual(expect.arrayContaining(['endDate', 'maxTeamSize']));
  });

  it('publishes, unpublishes, updates and protects fee changes after registrations', async () => {
    const admin = await createUser(app, { role: 'ADMIN' });
    const e = await createEvent({ status: 'DRAFT' });
    expect((await app.inject({ method: 'POST', url: `/api/v1/events/${e.id}/publish`, headers: admin.auth })).json().data.status).toBe('PUBLISHED');
    const u = await createUser(app);
    await db.registration.create({ data: { registrationNumber: 'SW27-EVT-TEST0001', userId: u.user.id, eventId: e.id, registrationType: 'INDIVIDUAL', paymentStatus: 'NOT_REQUIRED', registrationStatus: 'CONFIRMED' } });
    const fee = await app.inject({ method: 'PATCH', url: `/api/v1/events/${e.id}`, headers: admin.auth, payload: { registrationFee: 50000 } });
    expect(fee.statusCode).toBe(409);
    const ok = await app.inject({ method: 'PATCH', url: `/api/v1/events/${e.id}`, headers: admin.auth, payload: { venue: 'NIT Meghalaya Auditorium' } });
    expect(ok.json().data.venue).toBe('NIT Meghalaya Auditorium');
    expect((await app.inject({ method: 'POST', url: `/api/v1/events/${e.id}/unpublish`, headers: admin.auth })).json().data.status).toBe('DRAFT');
  });

  it('archives instead of deleting when registrations exist', async () => {
    const admin = await createUser(app, { role: 'ADMIN' });
    const empty = await createEvent();
    const used = await createEvent();
    const u = await createUser(app);
    await db.registration.create({ data: { registrationNumber: 'SW27-EVT-TEST0002', userId: u.user.id, eventId: used.id, registrationType: 'INDIVIDUAL', paymentStatus: 'NOT_REQUIRED', registrationStatus: 'CONFIRMED' } });
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/events/${empty.id}`, headers: admin.auth })).json().data.result).toBe('deleted');
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/events/${used.id}`, headers: admin.auth })).json().data.result).toBe('archived');
    expect((await db.event.findUniqueOrThrow({ where: { id: used.id } })).status).toBe('ARCHIVED');
  });

  it('admin listing includes drafts', async () => {
    const admin = await createUser(app, { role: 'EVENT_MANAGER' });
    await createEvent({ status: 'DRAFT' });
    await createEvent();
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/events', headers: admin.auth })).json().data.items).toHaveLength(2);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/events?status=DRAFT', headers: admin.auth })).json().data.items).toHaveLength(1);
  });
});
