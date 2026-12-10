# Deployment

The API is a standard Node.js service: any host that runs Node 20.11+ (22 LTS recommended) and reaches PostgreSQL 14+ works. The website stays on GitHub Pages (or Hostinger) and calls the API over HTTPS.

## Commands

| Step | Command |
| --- | --- |
| Install | `npm ci` |
| Build | `npm run build` (TypeScript → `dist/`) |
| Migrate | `npx prisma migrate deploy` |
| Seed (once, idempotent) | `SEED_ADMIN_EMAIL=… SEED_ADMIN_PASSWORD=… npm run db:seed` |
| Start | `npm start` (`node dist/server.js`) |
| Health | `GET /health` → 200 `{status:"ok",database:"ok"}` or 503 |
| API docs | `GET /docs` |

## Required production environment

See [`.env.example`](../.env.example) for every variable. Minimum:

```
NODE_ENV=production
DATABASE_URL=postgresql://…?sslmode=require
JWT_ACCESS_SECRET=<48+ random bytes>
PUBLIC_API_URL=https://api.your-domain.in
FRONTEND_URL=https://its-ruhul.github.io/swisf-2027
CORS_ORIGINS=https://its-ruhul.github.io
COOKIE_SECURE=true
COOKIE_SAMESITE=none
TRUST_PROXY=true
EMAIL_PROVIDER=resend            # or smtp
RESEND_API_KEY=…                 # needs a verified sending domain
EMAIL_FROM="SWISF 2027 <no-reply@your-domain.in>"
ORGANISER_EMAIL=swisf2027@gmail.com
STORAGE_DRIVER=cloudinary        # local disk is lost on most PaaS redeploys
CLOUDINARY_CLOUD_NAME=… CLOUDINARY_API_KEY=… CLOUDINARY_API_SECRET=…
```

The server refuses to start with unsafe production settings (insecure cookies, `*` CORS, console email) or incomplete payment / email / storage configuration.

> **Email sender**: Resend cannot send *from* a `@gmail.com` address. Either verify a domain you own in Resend, or use `EMAIL_PROVIDER=smtp` with Gmail (`smtp.gmail.com`, port 465, `SMTP_SECURE=true`, an App Password) for low volumes.

## Option A: Render (Blueprint)

1. Push the repository with `backend/render.yaml`.
2. Render → **New → Blueprint** → choose the repository. It creates the web service (root `backend/`) and a PostgreSQL 16 database in Singapore.
3. Fill in the `sync: false` variables (`PUBLIC_API_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `ORGANISER_EMAIL`, Cloudinary keys).
4. Deploy. `preDeployCommand` runs migrations; the health check is `/health`.
5. Seed once from the service **Shell**: `SEED_ADMIN_EMAIL=… SEED_ADMIN_PASSWORD=… npm run db:seed`.
6. Optional: add a custom domain such as `api.your-domain.in`.

## Option B: Railway

1. New project → **Deploy from GitHub repo**, set the root directory to `backend`.
2. Add the **PostgreSQL** plugin; reference its `DATABASE_URL`.
3. Build: `npm ci --include=dev && npm run build`; Start: `npx prisma migrate deploy && node dist/server.js`.
4. Set the environment variables above, then seed from a Railway shell.

## Option C: VPS (Docker)

```bash
cd backend
docker build -t swisf-api .
docker run -d --name swisf-api --restart unless-stopped -p 127.0.0.1:4000:4000 --env-file .env.production swisf-api
```

The container applies migrations on start, runs as the `node` user and has a health check. Put Nginx or Caddy in front for HTTPS:

```
api.your-domain.in {
  reverse_proxy 127.0.0.1:4000
}
```

Without Docker: install Node 22, `npm ci && npm run build && npx prisma migrate deploy`, then run `node dist/server.js` under systemd or PM2 with the environment file. SIGTERM triggers a graceful shutdown (in-flight requests finish, workers stop, DB disconnects; forced after 15 s).

Several instances can run at once: the email worker and hold sweeper use row locks.

## Connect the website

1. In the frontend repository settings → **Secrets and variables → Actions → Variables**, add `VITE_API_URL` = `https://api.your-domain.in`.
2. The Pages workflow passes it to `npm run build` (see `.github/workflows/deploy.yml`). Push to `main`.
3. With the variable set, Register Interest, the Project Sunray school sign-up and Become a Sponsor open native forms, and the partner logo wall reads published sponsors from the API. Without it, the site keeps the Google Forms and mailto links.
4. For Hostinger builds, put `VITE_API_URL=…` in `.env` before `npm run build`, and add the final domain to `CORS_ORIGINS`.

## Payments (when needed)

1. Razorpay Dashboard → API keys → set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`.
2. Webhooks → URL `https://api.your-domain.in/api/v1/payments/webhook`, secret → `RAZORPAY_WEBHOOK_SECRET`, events `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`.
3. Settings → Payment capture → **automatic**.
4. `PAYMENTS_ENABLED=true`, redeploy, test with test keys first.

## Backups and monitoring

- Enable daily backups / point-in-time recovery on the managed database.
- Point an uptime monitor at `/health`.
- Logs are JSON (Pino) on stdout; ship them with the platform's log drain.
- Watch `EmailOutbox` rows with `status = 'FAILED'` (SQL or the admin dashboard's recent activity).

## Upgrading the schema

1. Change `prisma/schema.prisma` locally, run `npx prisma migrate dev --name <change>`, commit the new migration folder.
2. Deploy: migrations run before the new code starts (`preDeployCommand` / container start).
