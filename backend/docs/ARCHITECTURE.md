# Architecture

## Overview

The SWISF 2027 backend is a **modular monolith**: one Fastify process, one PostgreSQL database, no microservices. Each feature is a module with its own routes, schemas and service; modules share infrastructure (database, email outbox, storage, audit log) through a single composition root (`src/services.ts`).

```mermaid
flowchart TB
  subgraph Browser
    FE["Existing website<br/>React + Vite on GitHub Pages / Hostinger"]
  end
  subgraph API["Fastify API (Node 22, TypeScript)"]
    direction TB
    PL["Plugins: helmet · CORS · rate-limit · cookie · JWT · multipart · swagger · error handler"]
    subgraph Modules
      AUTH[auth] --- USERS[users]
      LEADS["leads<br/>(interest, schools,<br/>sponsorship, contact)"]
      CONTENT["content<br/>(speakers, schedule, sponsors,<br/>gallery, announcements, settings)"]
      EVENTS[events] --- REG[registrations] --- TEAMS[teams]
      WS[workshops]
      PAY[payments]
      CERT[certificates]
      ADMIN["admin<br/>(dashboard, analytics,<br/>exports, users, audit)"]
      UP[uploads]
    end
    OUTBOX["Email outbox worker"]
    SWEEP["Payment-hold sweeper"]
  end
  PG[(PostgreSQL)]
  RZP[Razorpay]
  MAIL["Resend / SMTP"]
  STORE["Cloudinary or local disk"]

  FE -- "HTTPS JSON /api/v1" --> PL --> Modules
  Modules --> PG
  OUTBOX --> PG
  OUTBOX --> MAIL
  SWEEP --> PG
  PAY <-- "orders, payments, refunds" --> RZP
  RZP -- "signed webhooks" --> PAY
  UP --> STORE
  CERT --> STORE
```

## Decisions

| Decision | Why |
| --- | --- |
| **Modular monolith** | A three-day event with a small team. One deployable is cheaper to run and easier to reason about; modules keep the code separable if a piece ever needs to move out. |
| **Fastify 5 + TypeBox** | Schemas are written once and give request validation (Ajv), response serialisation (which also strips any field not in the schema), TypeScript types and the OpenAPI document. |
| **Prisma 6 + PostgreSQL** | Typed queries, migrations, parameterised SQL. Constraints Prisma cannot express (partial unique indexes, CHECK constraints) are added by hand in the migration SQL. |
| **Services own business logic** | Route handlers only parse input, call a service and wrap the result. Services receive their dependencies in the constructor, so tests swap in a fake payment gateway and an in-memory mail transport. |
| **Repository layer: Prisma itself** | Prisma's typed client already is a repository; wrapping every call again would add code without adding safety. Queries live in the services; the few raw SQL statements (row locks, analytics) are in the service that needs them. |
| **Email via a database outbox instead of Redis/BullMQ** | Emails are written in the same transaction as the change that triggers them, so a confirmation can never be lost or sent for a rolled-back registration. A worker delivers them with exponential back-off (6 attempts) using `FOR UPDATE SKIP LOCKED`, which is safe with several instances. No Redis to run. |
| **Row locks for capacity** | Registration locks the event row (`SELECT … FOR UPDATE`), counts the places held and inserts inside one transaction. Partial unique indexes are a second line of defence against duplicates. |
| **Payments and certificates behind flags** | The website lists no fees and no certificates. Both modules are complete and tested but stay off (`PAYMENTS_ENABLED`, `CERTIFICATES_ENABLED`) until the organisers decide. |
| **No invented content** | The seed only loads what the website already publishes (countdown, contacts, socials, the six partner categories). Events, speakers and prices are added by admins. |
| **Frontend changes behind `VITE_API_URL`** | Without the variable the site builds exactly as before (Google Forms, mailto links). With it, the three forms become native modals and the partner logo wall reads from the API. |

## Folder layout

```
backend/
  prisma/            schema.prisma, migrations/, seed.ts
  src/
    app.ts           builds the Fastify instance (used by server and tests)
    server.ts        starts it, runs background workers, graceful shutdown
    services.ts      composition root: creates every service once
    config/          env.ts (validated env), database.ts
    plugins/         errors, security (helmet/cors/rate-limit/cookie), auth (JWT + RBAC), swagger, health
    common/
      errors/        AppError
      middleware/    rbac.ts (role → permission map)
      schemas/       shared TypeBox schemas and response envelopes
      utils/         crypto, csv, http helpers, captcha, slug, prisma error helpers
    modules/
      auth/ users/ leads/ content/ events/ registrations/ teams/ workshops/
      payments/ certificates/ notifications/ uploads/ admin/
        *.routes.ts    HTTP layer (thin)
        *.schema.ts    request/response schemas (where not inline)
        *.service.ts   business logic and data access
  tests/             Vitest + fastify.inject integration tests against real Postgres
  docs/              this documentation
```

## Request lifecycle

1. **Security plugins** set headers (helmet), apply CORS (exact origin allow-list, credentials) and rate limits (global per IP plus tighter per-route limits).
2. **Validation**: Ajv validates params, query, headers and body against TypeBox schemas. Unknown body fields are rejected (`removeAdditional: false`).
3. **Auth** (`preHandler`): `app.authenticate` verifies the JWT and re-reads the user, so deactivation and role changes apply at once. `app.authorize('permission')` also checks the role's permissions.
4. **Handler** calls one service method.
5. **Serialisation** through the response schema. Errors go through one handler that returns `{ success: false, message, code, errors }` and hides internals in production.

## Background work (in `server.ts`)

| Job | Interval | What it does |
| --- | --- | --- |
| Email outbox | `EMAIL_WORKER_INTERVAL_MS` (10 s) | Sends due emails, retries failures with back-off, marks permanent failures. |
| Hold sweeper | 60 s | Cancels unpaid registrations older than `PAYMENT_HOLD_MINUTES`, releasing their places. |

Both are safe to run on several instances at once.

## Registration flow

```mermaid
sequenceDiagram
  autonumber
  actor P as Participant
  participant FE as Website
  participant API as API
  participant DB as PostgreSQL
  participant RZ as Razorpay

  P->>FE: Choose event
  FE->>API: POST /auth/register or /auth/login
  API-->>FE: access token (+ HttpOnly refresh cookie)
  opt Team event
    FE->>API: POST /teams, POST /teams/:id/members or /teams/join
  end
  FE->>API: POST /registrations {eventId, teamId?} + Idempotency-Key
  API->>DB: BEGIN; SELECT event FOR UPDATE
  API->>DB: check status, window, capacity, duplicates, team size
  alt Free event
    API->>DB: INSERT registration CONFIRMED + confirmation email (outbox); COMMIT
    API-->>FE: 201 CONFIRMED, registration number
  else Paid event
    API->>DB: INSERT registration PENDING (holds a place for 30 min); COMMIT
    API-->>FE: 201 PENDING
    FE->>API: POST /payments/create-order
    API->>RZ: create order (amount from DB, never from the browser)
    API-->>FE: Checkout options
    FE->>RZ: Razorpay Checkout
    RZ-->>FE: order_id, payment_id, signature
    FE->>API: POST /payments/verify
    API->>API: HMAC signature check
    API->>RZ: fetch payment, compare order/amount/status
    API->>DB: lock payment; PAID; registration CONFIRMED; emails; COMMIT
    RZ-)API: webhook payment.captured (signed, deduplicated)
    API->>DB: already PAID → no-op
  end
  API--)P: Confirmation email (outbox worker)
```

## Authentication flow

```mermaid
sequenceDiagram
  participant FE as Website
  participant API as API
  participant DB as PostgreSQL
  FE->>API: POST /auth/login {email, password}
  API->>DB: Argon2id verify, reset failed-login counter
  API->>DB: store SHA-256(refresh token), familyId
  API-->>FE: {accessToken (15 min)} + Set-Cookie swisf_rt (HttpOnly, Secure, Path=/api/v1/auth)
  FE->>API: GET /registrations/me (Authorization: Bearer)
  Note over FE,API: access token expires
  FE->>API: POST /auth/refresh (cookie, X-Requested-With: swisf)
  API->>DB: revoke old token, insert new one in same family
  API-->>FE: new access token + rotated cookie
  Note over API,DB: A revoked token presented again = theft:<br/>the whole family is revoked
```
