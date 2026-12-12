# Security

## Summary of controls

| Area | Control | Where |
| --- | --- | --- |
| Passwords | Argon2id (19 MiB, t=2), min 8 chars with a letter and a number; unknown emails take the same time as wrong passwords | `modules/auth/password.ts` |
| Brute force | 10 login/register attempts per minute per IP; account locked 15 min after 5 wrong passwords; forgot-password 5 per 15 min | `auth.routes.ts`, `auth.service.ts` |
| Access tokens | HS256 JWT, 15 min, issuer/audience/algorithm pinned; user re-read on every request (deactivation and role changes apply at once) | `plugins/auth.ts` |
| Refresh tokens | 48 random bytes, only SHA-256 stored, rotated on every use, reuse revokes the whole family, revoked on logout / password change / reset / deactivation | `auth.service.ts` |
| Cookies | `HttpOnly`, `Secure` (enforced in production), `SameSite=None` (cross-site) or `Lax`, `Path=/api/v1/auth` | `auth.routes.ts` |
| CSRF | Cookie-authenticated routes (refresh, logout) need `X-Requested-With: swisf`, which cross-site forms cannot send and CORS blocks for other origins. Everything else uses Bearer tokens. | `auth.routes.ts` |
| Account enumeration | Same message for wrong password and unknown email; forgot-password always returns 200 | `auth.service.ts` |
| Email / reset tokens | 32 random bytes, hash stored, 24 h / 1 h expiry, single use | `auth.service.ts` |
| Authorization | Permission-based RBAC in one map; `app.authorize(...)` on every admin route; other users' records answer 404 | `common/middleware/rbac.ts` |
| Validation | Every params/query/header/body validated by JSON Schema; unknown body fields rejected; lengths and formats bounded | TypeBox schemas |
| Output | Response schemas whitelist fields (password hashes and token hashes can never be serialised); Prisma `select` everywhere for users | `USER_PUBLIC_SELECT` |
| SQL injection | Prisma parameterised queries; raw SQL only via tagged templates (parameterised) | services |
| Headers | helmet: HSTS, `nosniff`, frame-ancestors none, CSP for the two server-rendered pages | `plugins/security.ts` |
| CORS | Exact origin allow-list from `CORS_ORIGINS`; credentials allowed only for those; `*` refused in production | `plugins/security.ts`, `config/env.ts` |
| Rate limiting | Global `RATE_LIMIT_MAX`/min per IP, tighter per route (auth, forms, payments, certificate lookup) | `@fastify/rate-limit` |
| Public forms | Honeypot field, rate limits, optional Cloudflare Turnstile, input limits | `modules/leads` |
| Payments | Amount always from the database; checkout signature HMAC-verified **and** payment fetched from Razorpay (order, amount, currency, status must match); webhook HMAC on the raw body; webhook event IDs stored for exactly-once; payment row locked while marking paid; payment and registration statuses kept separate | `modules/payments` |
| Uploads | Admin-only; one file; size limit `MAX_UPLOAD_MB`; type decided by magic bytes (PNG/JPEG/WebP), never the filename or client MIME; random UUID names; served with `nosniff`; strict filename pattern prevents path traversal | `modules/uploads` |
| CSV exports | Cells starting with `= + - @` are prefixed with `'` (formula injection); every export audit-logged | `common/utils/csv.ts` |
| Errors | One handler; production responses never include stack traces or internal messages | `plugins/errors.ts` |
| Logging | Pino JSON; `Authorization`, cookies, passwords and tokens redacted | `app.ts` |
| Audit log | Admin writes, exports, role/status changes, refunds, certificates, refresh-token reuse, invalid payment signatures | `AuditLog` table |
| Secrets | Only from environment variables; validated at start-up; `.env` ignored by git; production refuses unsafe settings (insecure cookies, wildcard CORS, console email) | `config/env.ts` |
| Certificates | Issued only by permitted staff, only for confirmed registrations of finished events; public check shows name, event and date only | `modules/certificates` |

## Operating checklist

- [ ] Generate `JWT_ACCESS_SECRET` with at least 48 random bytes; rotate it to sign everyone out.
- [ ] `NODE_ENV=production`, `COOKIE_SECURE=true`, `COOKIE_SAMESITE=none` (site and API on different domains), `TRUST_PROXY=true` behind a load balancer.
- [ ] `CORS_ORIGINS` lists only the live site origin(s), e.g. `https://its-ruhul.github.io` and the final domain.
- [ ] Use a database user with rights only on this database; enable provider backups.
- [ ] Create the first super admin with the seed script and a strong password (≥ 12 chars), then remove `SEED_ADMIN_PASSWORD` from the environment.
- [ ] If payments are enabled: use live keys only in production, set the webhook URL to `/api/v1/payments/webhook` with events `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, and set **auto-capture** in Razorpay.
- [ ] Consider `TURNSTILE_SECRET` if the public forms attract spam.
- [ ] Review `/api/v1/admin/activity-logs` periodically.

## Known limitations and dependency notes

- `npm audit` reports advisories in `effect`/`deepmerge-ts`, pulled in by the **Prisma CLI's** config loader (`@prisma/config`). They affect the CLI used for migrations, not the running API's request handling. Re-check when upgrading Prisma.
- Access tokens stay valid until they expire (≤ 15 min) after logout; deactivation and role changes still apply immediately because the user is re-read on each request.
- Local file storage serves files by unguessable URL without authentication (certificates included). Use Cloudinary in production; certificate URLs are equally unguessable there.
- The CSRF header check relies on CORS; never add `*` or untrusted origins to `CORS_ORIGINS`.

## Reporting

Report vulnerabilities privately to the organising committee (swisf2027@gmail.com), not in a public issue.
