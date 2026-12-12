# SWISF 2027 API

Backend for **SUNRAY – World Innovation Summit & Festival 2027** (Shillong). Fastify 5 · TypeScript · PostgreSQL · Prisma 6 · TypeBox · Vitest.

It powers the website's forms (interest registration, Project Sunray schools, sponsorship), the partner logo wall and site settings today, and is ready for event and workshop registration (individual and team), Razorpay payments, certificates, a CMS and an admin dashboard when the organisers publish that information.

| Document | Contents |
| --- | --- |
| [docs/BACKEND_REQUIREMENTS.md](docs/BACKEND_REQUIREMENTS.md) | Frontend audit and requirements |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Design decisions, modules, flows (Mermaid) |
| [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) | Tables, relationships, constraints |
| [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md) | Conventions, permissions, every endpoint |
| [docs/SECURITY.md](docs/SECURITY.md) | Controls and production checklist |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Render, Railway, Docker/VPS, connecting the website |

## Quick start

Requires Node 20.11+ (22 recommended) and PostgreSQL 14+.

```bash
cd backend
cp .env.example .env               # set DATABASE_URL and JWT_ACCESS_SECRET
npm install
npx prisma migrate dev             # create tables
SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='a-long-password' npm run db:seed
npm run dev                        # http://localhost:4000, docs at /docs
```

Run the website against it: in the repository root, `VITE_API_URL=http://localhost:4000 npm run dev`, and add `http://localhost:5173` to `CORS_ORIGINS`.

No local Postgres? `docker run -d --name swisf-pg -e POSTGRES_USER=swisf -e POSTGRES_PASSWORD=swisf -e POSTGRES_DB=swisf -p 5432:5432 postgres:16`.

## Scripts

| Script | Does |
| --- | --- |
| `npm run dev` | Watch mode with `.env` |
| `npm run build` / `npm start` | Compile to `dist/`, run it |
| `npm test` | Integration tests (needs Postgres; database from `TEST_DATABASE_URL`, default `postgresql://swisf:swisf@localhost:5432/swisf_test`) |
| `npm run typecheck` | TypeScript only |
| `npm run db:migrate` / `db:deploy` / `db:seed` | Prisma migrate dev / deploy / seed |

## Feature switches

| Variable | Default | Turns on |
| --- | --- | --- |
| `PAYMENTS_ENABLED` | `false` | Razorpay orders, verification, webhooks, refunds. Paid registrations are refused while off. |
| `CERTIFICATES_ENABLED` | `false` | PDF certificate issuing and download. |
| `REQUIRE_EMAIL_VERIFICATION` | `true` | Verified email needed before registering for events. |
| `TURNSTILE_SECRET` | empty | Captcha on public forms. |
| `SWAGGER_ENABLED` | `true` | `/docs`. |

## What is seeded

Only facts already on the website: countdown (25 April 2027, "dates to be announced"), "Late April – Early May 2027", contact phone and email, Instagram/LinkedIn/YouTube links, and the six partner categories. No events, speakers, fees or policies are invented; admins add them through the API.
