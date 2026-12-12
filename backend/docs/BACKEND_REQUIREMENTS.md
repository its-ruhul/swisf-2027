# SWISF 2027 Backend Requirements

Phase 1 deliverable: an audit of the existing frontend and the backend it needs.

- **Source audited:** `github.com/its-ruhul/swisf-2027`, branch `main`, commit `1bfe80b` ("minor tweaks to team page…"). GitHub Pages deploys straight from `main`, so this is what is live at `its-ruhul.github.io/swisf-2027`. (The live URL itself was not reachable from the audit environment; the source was audited instead.)
- **Audit date:** 10 December 2026.

---

## 1. Headline finding

The frontend is a **fully static brochure site**. It has:

- **no** `fetch`/API calls, **no** `<form>` or `<input>` elements, **no** login or user state;
- **no** events list, competitions with rules/fees, workshops, speakers, schedule/agenda, gallery, announcements or contact form;
- **no** prices, registration fees, capacities, deadlines, team sizes or certificates mentioned anywhere.

Every "action" on the site today leaves it: two **Google Forms**, **mailto:** links, a **tel:** link, a **PDF download** and **social links**.

So most of the master prompt's modules (events, registrations, teams, workshops, speakers, schedule, payments, certificates, gallery, announcements) have **no frontend to plug into yet and no data to seed**. Per the rule "do not invent event data, speaker information or registration policies", those modules can be built as empty, admin-managed, fully configurable systems, but nothing can be pre-filled and the frontend would need new UI to show them (see §9, open questions).

---

## 2. Frontend stack

| Item | Finding |
| --- | --- |
| Framework | React 18.3 + Vite 5.4 + TypeScript 5.6 |
| Styling / motion | Tailwind 3.4, Framer Motion 11, lucide-react |
| Routing | React Router 6 (`BrowserRouter`, runtime base detection in `src/lib/base.ts`) |
| Content | Typed data files in `src/data/*.ts` and `src/data/organising-team.json`, compiled into the bundle |
| Env vars | Only `VITE_SITE_URL` (canonical/OG/JSON-LD). `.env` is gitignored and **not** tracked. |
| Hosting | GitHub Pages via `.github/workflows/deploy.yml` (Node 20, `npm ci && npm run build`, `404.html` fallback); README also documents Hostinger |
| API client / auth state | None |

---

## 3. Route and section audit

Legend: **S** static · **D** needs DB · **A** admin-editable · **Auth** user login needed · **API** · **Up** file upload · **Mail** email notifications

| # | Area (prompt checklist) | Where | What exists today | S/D | A | Auth | API | Up | Mail |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Homepage hero | `/` `Hero.tsx`, `home.ts` | Title, ticker, **countdown** (target `2027-04-25T09:00+05:30`, "Dates to be announced"), **Register Interest → Google Form** (`registerHref`, hard-coded), Explore → `/experience` | S, countdown/dates could be D | Optional (dates, TBA flag) | No | Optional `GET /site-settings` | No | — |
| 2 | Navigation | `Navbar`, `MobileSidebar`, `site.ts navLinks` | 6 internal links, Partner With Us CTA, mobile drawer with mailto/tel | S | No | No | No | No | — |
| 3 | About / welcome | `Welcome`, `AboutSwisf`, `WhyNortheast`, `StatesRing`, `HomeCta` | Brochure copy, pillars, "At a glance" stats, 8 states | S | Not needed | No | No | No | — |
| 4 | Summit information | `/experience` `SummitByDay`, `summit.ts` | 8 activity **descriptions** (Keynotes, Panels, Startup Pitch Arena, Investor Connect, Student Innovation Challenge, Schools Showcase, Financial Literacy, Expo) and conversation topics | S | — | No | No | No | — |
| 5 | Events & competitions | — | **None as data.** Pitch Arena and Student Innovation Challenge are described as activities only; no rules, fees, dates, team sizes | n/a | — | — | — | — | — |
| 6 | Workshops & sessions | — | **None** | n/a | | | | | |
| 7 | Speakers & guests | — | **None** | n/a | | | | | |
| 8 | Schedule & agenda | — | **None** (only "three days", "Late April – Early May 2027") | n/a | | | | | |
| 9 | Registration forms | Hero, Project Sunray | **No native forms.** (a) General "Register Interest" → Google Form; (b) Project Sunray schools "Register Interest" → `mailto:` with subject "Project Sunray – School Registration" | Would be D | Yes (view/export) | No (interest forms don't need accounts) | Yes | No | Yes (ack + organiser alert) |
| 10 | Team | `/team`, `organising-team.json`, `TeamGrid` | 14 departments, 38 people, photos bundled as WebP, generated crest fallback | S (JSON) | Optional | No | Optional `GET /team` | Photos if made dynamic | — |
| 11 | Sponsors & partners | `/sponsors`, `partners.ts`, `Partners.tsx` | BSE co-organiser card, 6 tiers marked "Coming soon", **Become a Sponsor → Google Form**, mailto/tel, brochure download, logo wall **hidden while `partners` is empty** | D (partner list, tier status) | Yes | No | `GET /sponsors`, `POST /sponsorship-enquiries` | Logos | Yes (enquiry ack) |
| 12 | Gallery | — | **None** | n/a | | | | | |
| 13 | Announcements | — | **None** (hero ticker is static marketing copy) | n/a | | | | | |
| 14 | Contact | `Footer`, `MobileSidebar`, `Partners` | Phone `+91-7303618662`, email `swisf2027@gmail.com`, socials (Instagram, LinkedIn, YouTube). **No contact form** | S | Optional (contact & social settings) | No | Optional | No | — |
| 15 | Footer | `Footer.tsx` | Contact rows, socials, nav, copyright | S | — | No | No | No | — |
| — | Mascots | `/mascots` | Static art and copy | S | No | No | No | No | — |
| — | Project Sunray | `/project-sunray`, `sunray.ts` | 4-step journey, schools CTA (mailto) | S + form | Yes (school leads) | No | `POST /school-registrations` | No | Yes |
| — | 404 | `NotFound.tsx` | Static | S | | | | | |

### 3.1 Every outbound action (item 16)

| Element | File | Target today | Backend opportunity |
| --- | --- | --- | --- |
| Hero **Register Interest** | `components/sections/Hero.tsx:79` | Google Form `…1FAIpQLSdiSS…` | Native interest form → `POST /interest-registrations` |
| Sunray **Register Interest** | `components/sections/NextGeneration.tsx:136` | `mailto:` | Native school form → `POST /school-registrations` |
| **Become a Sponsor** | `components/sections/Partners.tsx:92` | Google Form `…1FAIpQLSc7I0…` | Native enquiry form → `POST /sponsorship-enquiries` |
| Email / phone links | Footer, sidebar, Partners | `mailto:` / `tel:` | Keep; optionally a contact form |
| **Download Brochure (PDF)** | Partners | `public/swisf-2027-brochure.pdf` | Keep static (optionally count downloads) |
| Partner logos | Partners | external URLs | Served from `GET /sponsors` |
| Social links | `SocialLinks.tsx` | external | Optional `GET /site-settings` |

Note: `hero.register.subject` and `partnersPage.collaborate.becomeSponsor.subject` in the data files are now unused, because both buttons were switched to Google Forms.

---

## 4. Feature list

**A. Needed by the current frontend (real integration points)**

1. Interest registration (replaces the hero Google Form).
2. Project Sunray school registration (replaces the mailto).
3. Sponsorship / partnership enquiry (replaces the sponsor Google Form).
4. Partners/sponsors list with tiers, so the logo wall and "Coming soon" tiers update without a rebuild.
5. Site settings: countdown target, "dates to be announced" flag, dates text, contact phone/email, social URLs.
6. Admin: view, search, filter, update status of and CSV-export the three lead types; manage sponsors and settings.
7. Email: acknowledgement to the submitter, alert to organisers.
8. `GET /health`, Swagger docs, audit log.

**B. Requested in the master prompt, with no frontend or data yet (build empty and configurable)**

9. Accounts and auth (register, login, refresh rotation, verify email, reset password, profile) with RBAC.
10. Events/competitions with capacity, deadlines, fees, team-size limits; registrations (individual/team) with transactional capacity checks and idempotency.
11. Workshops and workshop registration.
12. Speakers, schedule, gallery, announcements CMS.
13. Payments (Razorpay), **disabled by default** (`PAYMENTS_ENABLED=false`) because no fee exists anywhere on the site.
14. Certificates (PDF + public verify), **disabled by default** because certificates are never mentioned.
15. Admin dashboard analytics and activity log.

Group B is implementable, but it will be invisible on the site until UI is added for it (see §9).

---

## 5. Database entities

Adjusted from the master prompt after the audit.

**Added (from the frontend):**

- `InterestRegistration`: fullName, email, phone, role (student / founder / investor / professional / other, configurable), organisation, city/state, message, consent, status, source, createdAt. Unique on (email) to dedupe; resubmits update.
- `SchoolRegistration`: schoolName, board, address, city, state, contactName, contactRole, email, phone, expectedStudents, gradeRange, message, status.
- `SponsorshipEnquiry`: organisation, contactName, email, phone, website, interestedTier (nullable FK to `SponsorTier`), budgetRange (optional), message, status.
- `SponsorTier`: name (Associate, Startup Arena, Festival, Knowledge, Hospitality, Media, seeded from `partners.ts`), icon key, accent, displayOrder, isAnnounced ("Coming soon" while false).
- `AuditLog`: actorId, action, entity, entityId, before/after (JSON), ip, createdAt.
- `EmailOutbox` (transactional outbox; chosen over BullMQ so no Redis is needed): template, to, payload, status, attempts, lastError.

**Kept from the prompt (Group B):** `User`, `RefreshToken`, `EmailToken` (verify/reset, hashed), `Event`, `Registration`, `Team`, `TeamMember`, `Workshop`, `WorkshopRegistration`, `Speaker`, `ScheduleItem`, `Payment`, `Certificate`, `GalleryItem`, `Announcement`, `ContactMessage`, `SiteSetting`.

**Changed:**

- `Sponsor` gets `tierId` FK instead of a free-text `category`, plus `isPublished`. **Seeded only with BSE** (the one confirmed partner).
- `Event` gets `minTeamSize`, `maxTeamSize`, `isTeamEvent`, `currency`, `isPublished`. Fee stored as integer paise.
- `Registration` and `WorkshopRegistration` get `idempotencyKey` (unique) and a partial unique index on (userId, eventId) where status ≠ CANCELLED.
- `Payment` gets `purpose` + a polymorphic-free design: nullable `registrationId` and `workshopRegistrationId` with a check that exactly one is set; unique `gatewayOrderId` and `gatewayPaymentId`; `PaymentEvent` table storing processed webhook event IDs for dedupe.
- `TeamMember` unique on (teamId, userId); `Team.teamCode` unique.
- `Schedule` → `ScheduleItem` with optional `eventId`, `workshopId` and many-to-many speakers.
- **Team (organising committee) stays in the JSON file** for now: it's already well structured, its photos are bundled build assets, and making it dynamic needs upload + image pipeline. Can be added later as `Department` / `OrganiserMember`.

**Enums:** `UserRole`, `EventStatus` (DRAFT, PUBLISHED, REGISTRATION_CLOSED, COMPLETED, ARCHIVED), `RegistrationStatus` (PENDING, CONFIRMED, CANCELLED, WAITLISTED), `PaymentStatus` (NOT_REQUIRED, PENDING, PAID, FAILED, REFUNDED), `RegistrationType` (INDIVIDUAL, TEAM), `LeadStatus` (NEW, CONTACTED, CONFIRMED, DECLINED, SPAM).

**Delete rules:** users are soft-deactivated, never hard-deleted when they have registrations/payments (`Restrict`); `RefreshToken`, `EmailToken`, `TeamMember` cascade from their parent; `Payment` → `Restrict`; events with registrations can only be archived.

---

## 6. API requirements (`/api/v1`)

**Public (Group A)**

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` (unversioned) | app + DB status only |
| GET | `/site-settings` | countdown, dates text, contacts, socials |
| GET | `/sponsors` | published sponsors grouped by tier, plus tiers with `isAnnounced` |
| POST | `/interest-registrations` | rate-limited, honeypot field, returns reference number |
| POST | `/school-registrations` | same |
| POST | `/sponsorship-enquiries` | same |
| POST | `/contact` | optional; no UI today |

**Group B:** the master prompt's auth, users, events, registrations, teams, workshops, payments, speakers, schedule, gallery, announcements and certificates endpoints, as proposed.

**Admin:** `/admin/dashboard`, `/admin/leads/{interest|schools|sponsorship}` (list, filter, search, PATCH status, `…/export` CSV), CRUD for sponsors, tiers, settings and every Group B entity, `/admin/registrations(/export)`, `/admin/analytics`, `/admin/activity-logs`, `/admin/users` (role changes, SUPER_ADMIN only).

Response envelope `{ success, message, data }` / `{ success:false, message, errors }`, Swagger at `/docs`.

---

## 7. Authentication and permissions

- The **public site needs no login** for anything it does today. Interest, school and sponsor forms are anonymous, protected by rate limiting, a honeypot field, and optional Cloudflare Turnstile (`TURNSTILE_SECRET`, off by default).
- Accounts are needed for the **admin panel** and for Group B participant features.
- Access token: JWT, 15 min, `Authorization: Bearer`. Refresh token: opaque random, 30 days, SHA-256 hash in DB, rotated on every refresh, reuse detection revokes the family, `HttpOnly; Secure; SameSite=None` cookie scoped to `/api/v1/auth` (needed because GitHub Pages and the API are on different sites), plus CSRF protection via a double-submit token on cookie-auth routes.
- Argon2id hashing; login rate limits per IP and per email with lockout backoff.

| Permission | SUPER_ADMIN | ADMIN | EVENT_MANAGER | REGISTRATION_MANAGER | FINANCE_MANAGER | USER |
|---|---|---|---|---|---|---|
| Manage users & roles | ✓ | | | | | |
| Site settings, sponsors, CMS | ✓ | ✓ | | | | |
| Events, workshops, speakers, schedule | ✓ | ✓ | ✓ | | | |
| View/export registrations | ✓ | ✓ | ✓ | ✓ | read-only | |
| View/triage form submissions (leads) | ✓ | ✓ | | ✓ | | |
| Update lead/registration status | ✓ | ✓ | | ✓ | | |
| Payments, refunds, revenue | ✓ | ✓ (view) | | | ✓ | |
| Issue certificates | ✓ | ✓ | ✓ | | | |
| Audit log | ✓ | ✓ | | | | |
| Own profile & registrations | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

The first SUPER_ADMIN is created by the seed script from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`.

---

## 8. Third-party integrations and deployment

| Service | Use | Default |
| --- | --- | --- |
| PostgreSQL 16 (Neon / Render / Railway / Supabase) | primary DB | required |
| Resend (Nodemailer SMTP fallback) | transactional email | required for notifications; logs to console in dev |
| Redis + BullMQ | email retries, reminders | optional; falls back to a DB outbox worker |
| Cloudinary (or S3-compatible) | sponsor logos, gallery, certificates | optional until uploads are used |
| Razorpay | paid registrations | **off** (`PAYMENTS_ENABLED=false`) |
| Cloudflare Turnstile | bot protection on public forms | off |

**Deployment:** Node 20/22 LTS, `npm ci && npx prisma migrate deploy && npm run build && npm start`, Dockerfile + `render.yaml`. CORS allowlist: `https://its-ruhul.github.io`, the future production domain (README says Hostinger launch; domain not yet set: `VITE_SITE_URL` is still `https://example.com`), and `http://localhost:5173` in development. Frontend reads `VITE_API_URL`; the Pages workflow passes it from an optional repository variable.

---

## 9. Assumptions and open questions

| # | Question | Assumption until answered |
|---|---|---|
| 1 | Where should the backend live: `backend/` in `swisf-2027`, or a separate repo? | **Decided:** `backend/` folder in the same repo |
| 2 | Should the Google Forms (hero Register Interest, Become a Sponsor) and the Sunray mailto be replaced by native forms on the site? This adds a small modal/form styled like the site; nothing else changes. | **Implemented behind `VITE_API_URL`**: unset (the default) keeps the Google Forms and mailto; set it and the native forms are used |
| 3 | What fields do the two Google Forms collect today? I can't read them from here. | Fields in §5; adjust to match yours |
| 4 | Will there be ticketed/paid passes, competitions with fees, workshops, speakers, a schedule, or certificates in 2027? | Build Group B empty and configurable; payments and certificates off |
| 5 | Should participant accounts exist on the public site at all yet? | Admin accounts now; participant sign-up API built but no UI until events exist |
| 6 | Production domain and hosting for the API | Render (web service + managed Postgres) |
| 7 | Which email sender domain (Resend needs a verified domain; `swisf2027@gmail.com` can't be a Resend sender) | Configurable `EMAIL_FROM`; Gmail SMTP app password as fallback |
| 8 | Organising team: keep the JSON, or move to the DB? | Keep JSON |

---

## 10. Next phases

1. ARCHITECTURE.md and DATABASE_SCHEMA.md (Mermaid diagrams), project scaffold, Prisma schema + migration + seed (BSE, tiers, settings from `site.ts`, first admin).
2. Core: config, plugins (helmet, CORS, rate-limit, JWT, swagger, multipart), error handler, health, auth, RBAC, audit log.
3. Group A modules (leads, sponsors, settings, admin exports, email).
4. Group B modules (events, registrations with transactional capacity, teams, workshops, CMS, payments behind flag, certificates behind flag, analytics).
5. Frontend: API client, the three forms, sponsors + settings fetch with fallback to the bundled data so the site never breaks if the API is down.
6. Vitest + Fastify inject integration tests against a real Postgres, docs, deployment guide, final report.
