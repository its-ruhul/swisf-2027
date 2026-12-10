import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, createEvent, createUser, db, resetDb, type TestApp } from './helpers.js';

let app: TestApp;
beforeAll(async () => {
  ({ app } = await buildTestApp());
});
afterAll(async () => app.close());
beforeEach(resetDb);

const register = (auth: Record<string, string>, payload: Record<string, unknown>, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/api/v1/registrations', headers: { ...auth, ...headers }, payload });
const ago = (days: number) => new Date(Date.now() - days * 86400_000);
const ahead = (days: number) => new Date(Date.now() + days * 86400_000);

describe('individual registration', () => {
  it('confirms a free registration with a unique number and queues the confirmation email', async () => {
    const e = await createEvent();
    const u = await createUser(app);
    const res = await register(u.auth, { eventId: e.id, details: { yearOfStudy: '3', rollNumber: 'B21CS001' } });
    expect(res.statusCode).toBe(201);
    const reg = res.json().data;
    expect(reg).toMatchObject({ registrationStatus: 'CONFIRMED', paymentStatus: 'NOT_REQUIRED', registrationType: 'INDIVIDUAL' });
    expect(reg.registrationNumber).toMatch(/^SW27-EVT-[0-9A-Z]{8}$/);
    const mail = await db.emailOutbox.findFirst({ where: { to: u.email, template: 'registration-confirmed' } });
    expect(mail?.text).toContain(reg.registrationNumber);
    const mine = (await app.inject({ method: 'GET', url: '/api/v1/registrations/me', headers: u.auth })).json().data;
    expect(mine).toHaveLength(1);
  });

  it('prevents duplicate registrations', async () => {
    const e = await createEvent();
    const u = await createUser(app);
    await register(u.auth, { eventId: e.id });
    const dup = await register(u.auth, { eventId: e.id });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe('ALREADY_REGISTERED');
  });

  it('replays the same response for a repeated Idempotency-Key', async () => {
    const e = await createEvent();
    const u = await createUser(app);
    const key = { 'idempotency-key': 'retry-abc-12345' };
    const first = await register(u.auth, { eventId: e.id }, key);
    const second = await register(u.auth, { eventId: e.id }, key);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    expect(second.json().data.id).toBe(first.json().data.id);
    expect(await db.registration.count()).toBe(1);
  });

  it('enforces capacity', async () => {
    const e = await createEvent({ maxParticipants: 1 });
    const a = await createUser(app);
    const b = await createUser(app);
    expect((await register(a.auth, { eventId: e.id })).statusCode).toBe(201);
    const full = await register(b.auth, { eventId: e.id });
    expect(full.statusCode).toBe(409);
    expect(full.json().code).toBe('REGISTRATION_FULL');
  });

  it('enforces the registration window', async () => {
    const closed = await createEvent({ registrationStart: ago(10), registrationEnd: ago(1) });
    const later = await createEvent({ registrationStart: ahead(5), registrationEnd: ahead(10) });
    const draft = await createEvent({ status: 'DRAFT' });
    const u = await createUser(app);
    expect((await register(u.auth, { eventId: closed.id })).json().code).toBe('REGISTRATION_DEADLINE_PASSED');
    expect((await register(u.auth, { eventId: later.id })).json().code).toBe('REGISTRATION_NOT_YET_OPEN');
    expect((await register(u.auth, { eventId: draft.id })).json().code).toBe('REGISTRATION_NOT_PUBLISHED');
  });

  it('requires a verified email', async () => {
    const e = await createEvent();
    const u = await createUser(app, { verified: false });
    const res = await register(u.auth, { eventId: e.id });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('never overbooks under concurrent requests', async () => {
    const e = await createEvent({ maxParticipants: 3 });
    const users = await Promise.all(Array.from({ length: 12 }, () => createUser(app)));
    const results = await Promise.all(users.map((u) => register(u.auth, { eventId: e.id })));
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 201)).toHaveLength(3);
    expect(codes.filter((c) => c === 409)).toHaveLength(9);
    expect(await db.registration.count({ where: { eventId: e.id } })).toBe(3);
  });

  it('a single user hammering the same event gets exactly one registration', async () => {
    const e = await createEvent();
    const u = await createUser(app);
    const results = await Promise.all(Array.from({ length: 8 }, () => register(u.auth, { eventId: e.id })));
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(await db.registration.count()).toBe(1);
  });

  it('lets the participant cancel a free registration, freeing the seat', async () => {
    const e = await createEvent({ maxParticipants: 1 });
    const a = await createUser(app);
    const b = await createUser(app);
    const reg = (await register(a.auth, { eventId: e.id })).json().data;
    const other = await createUser(app);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/registrations/${reg.id}/cancel`, headers: other.auth })).statusCode).toBe(404);
    const cancel = await app.inject({ method: 'PATCH', url: `/api/v1/registrations/${reg.id}/cancel`, headers: a.auth });
    expect(cancel.json().data.registrationStatus).toBe('CANCELLED');
    expect((await register(b.auth, { eventId: e.id })).statusCode).toBe(201);
    // And the first user may register again after cancelling.
    expect((await register(a.auth, { eventId: e.id })).json().code).toBe('REGISTRATION_FULL');
  });

  it('hides other people’s registrations', async () => {
    const e = await createEvent();
    const a = await createUser(app);
    const b = await createUser(app);
    const staff = await createUser(app, { role: 'REGISTRATION_MANAGER' });
    const reg = (await register(a.auth, { eventId: e.id })).json().data;
    expect((await app.inject({ method: 'GET', url: `/api/v1/registrations/${reg.id}`, headers: b.auth })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/registrations/${reg.id}`, headers: staff.auth })).statusCode).toBe(200);
  });
});

describe('team registration', () => {
  async function setup(over = {}) {
    const e = await createEvent({ isTeamEvent: true, minTeamSize: 2, maxTeamSize: 3, maxParticipants: 10, ...over });
    const leader = await createUser(app);
    const m1 = await createUser(app);
    const m2 = await createUser(app);
    const m3 = await createUser(app);
    const team = (await app.inject({ method: 'POST', url: '/api/v1/teams', headers: leader.auth, payload: { eventId: e.id, teamName: 'Cloud Riders' } })).json().data;
    return { e, leader, m1, m2, m3, team };
  }

  it('creates a team, adds members by email and code, and registers it', async () => {
    const { e, leader, m1, m2, team } = await setup();
    expect(team.teamCode).toMatch(/^[0-9A-Z]{8}$/);
    expect(team.members).toHaveLength(1);

    // Too small to register yet.
    const small = await register(leader.auth, { eventId: e.id, teamId: team.id });
    expect(small.statusCode).toBe(422);
    expect(small.json().code).toBe('TEAM_SIZE');

    const added = await app.inject({ method: 'POST', url: `/api/v1/teams/${team.id}/members`, headers: leader.auth, payload: { email: m1.email } });
    expect(added.json().data.members).toHaveLength(2);
    const joined = await app.inject({ method: 'POST', url: '/api/v1/teams/join', headers: m2.auth, payload: { teamCode: team.teamCode.toLowerCase() } });
    expect(joined.json().data.members).toHaveLength(3);

    // Only the leader registers.
    expect((await register(m1.auth, { eventId: e.id, teamId: team.id })).statusCode).toBe(403);
    const reg = await register(leader.auth, { eventId: e.id, teamId: team.id });
    expect(reg.statusCode).toBe(201);
    expect(reg.json().data).toMatchObject({ registrationType: 'TEAM', registrationStatus: 'CONFIRMED' });

    // Every member sees it and gets an email.
    const memberView = (await app.inject({ method: 'GET', url: '/api/v1/registrations/me', headers: m2.auth })).json().data;
    expect(memberView).toHaveLength(1);
    expect(await db.emailOutbox.count({ where: { template: 'registration-confirmed' } })).toBe(3);
  });

  it('enforces the maximum team size and one team per person per event', async () => {
    const { e, leader, m1, m2, m3, team } = await setup();
    for (const m of [m1, m2]) await app.inject({ method: 'POST', url: `/api/v1/teams/${team.id}/members`, headers: leader.auth, payload: { email: m.email } });
    const full = await app.inject({ method: 'POST', url: `/api/v1/teams/${team.id}/members`, headers: leader.auth, payload: { email: m3.email } });
    expect(full.json().code).toBe('TEAM_FULL');
    const second = await app.inject({ method: 'POST', url: '/api/v1/teams', headers: m1.auth, payload: { eventId: e.id, teamName: 'Second Team' } });
    expect(second.json().code).toBe('ALREADY_IN_TEAM');
  });

  it('requires a team for team events and refuses non-members adding people', async () => {
    const { e, m1, m2, team } = await setup();
    expect((await register(m1.auth, { eventId: e.id })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/api/v1/teams/${team.id}/members`, headers: m1.auth, payload: { email: m2.email } })).statusCode).toBe(403);
  });

  it('stops a registered team dropping below the minimum size', async () => {
    const { e, leader, m1, team } = await setup();
    await app.inject({ method: 'POST', url: `/api/v1/teams/${team.id}/members`, headers: leader.auth, payload: { email: m1.email } });
    await register(leader.auth, { eventId: e.id, teamId: team.id });
    const t = await db.team.findUniqueOrThrow({ where: { id: team.id }, include: { members: true } });
    const member = t.members.find((m) => m.userId === m1.user.id)!;
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/teams/${team.id}/members/${member.id}`, headers: m1.auth });
    expect(res.json().code).toBe('TEAM_SIZE');
  });
});

describe('admin registration views', () => {
  it('filters and exports CSV with formula-injection protection', async () => {
    const e = await createEvent({ title: 'Pitch Arena' });
    const evil = await createUser(app, { fullName: '=HYPERLINK("http://evil")' });
    const normal = await createUser(app, { fullName: 'Ibashisha Kharkongor' });
    await register(evil.auth, { eventId: e.id });
    await register(normal.auth, { eventId: e.id });
    const mgr = await createUser(app, { role: 'REGISTRATION_MANAGER' });
    const list = await app.inject({ method: 'GET', url: `/api/v1/admin/registrations?eventId=${e.id}&search=ibashisha`, headers: mgr.auth });
    expect(list.json().data.items).toHaveLength(1);
    const csv = await app.inject({ method: 'GET', url: `/api/v1/admin/registrations/export?eventId=${e.id}`, headers: mgr.auth });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('attachment');
    expect(csv.body).toContain('Ibashisha Kharkongor');
    expect(csv.body).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv.body.split('\r\n').filter(Boolean)).toHaveLength(3);
    const user = await createUser(app);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/registrations/export', headers: user.auth })).statusCode).toBe(403);
  });
});
