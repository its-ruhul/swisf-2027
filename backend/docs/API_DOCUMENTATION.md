# API reference

Interactive documentation (OpenAPI 3) is served at **`/docs`** (JSON at `/docs/json`) when `SWAGGER_ENABLED=true`. This page summarises the conventions and lists every endpoint.

## Conventions

- **Base URL**: `https://<api-host>/api/v1` (health checks and uploaded files are outside the prefix).
- **Success**: `{ "success": true, "message": "…", "data": … }`
- **Error**: `{ "success": false, "message": "…", "code": "MACHINE_CODE", "errors": [{ "field": "body.email", "message": "…" }] }`
- **Lists**: `data = { items: [...], pagination: { page, limit, total, totalPages } }`; query `?page=1&limit=20` (max 100).
- **Money**: integer paise, currency INR.
- **Dates**: ISO 8601 UTC in responses; send ISO 8601 with offset (e.g. `2027-04-25T09:00:00+05:30`).
- **Auth**: `Authorization: Bearer <accessToken>` (15 minutes). Refresh with `POST /auth/refresh` using the `swisf_rt` HttpOnly cookie, `credentials: 'include'` and the header `X-Requested-With: swisf`.
- **Idempotency**: `POST /registrations` and `POST /workshops/:id/register` accept an `Idempotency-Key` header; a retry with the same key returns the original registration (200 instead of 201).
- **Unknown fields** in a body are rejected with 400.

| Status | Meaning |
| --- | --- |
| 200 / 201 | OK / created |
| 400 | Validation failed (see `errors`) |
| 401 | Not signed in, or token expired (`TOKEN_EXPIRED`) |
| 403 | Signed in but not allowed; or `EMAIL_NOT_VERIFIED` |
| 404 | Not found (also used to hide other people's records) |
| 409 | Conflict: duplicate, full, closed, already paid… (see `code`) |
| 413 | Upload too large |
| 422 | Business rule not met (e.g. `TEAM_SIZE`) |
| 423 | Account temporarily locked after failed logins |
| 429 | Rate limited |
| 503 | Feature disabled (payments, certificates) |

### Common error codes

`EMAIL_TAKEN`, `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED`, `REFRESH_TOKEN_REUSED`, `INVALID_TOKEN`, `EMAIL_NOT_VERIFIED`, `ALREADY_REGISTERED`, `REGISTRATION_FULL`, `REGISTRATION_DEADLINE_PASSED`, `REGISTRATION_NOT_YET_OPEN`, `REGISTRATION_NOT_PUBLISHED`, `TEAM_SIZE`, `TEAM_FULL`, `ALREADY_IN_TEAM`, `PAID_REGISTRATION`, `HOLD_EXPIRED`, `INVALID_SIGNATURE`, `PAYMENT_MISMATCH`, `IDEMPOTENCY_KEY_REUSED`, `VALIDATION_FAILED`, `RATE_LIMITED`.

## Admin permissions

| Permission | SUPER_ADMIN | ADMIN | EVENT_MANAGER | REGISTRATION_MANAGER | FINANCE_MANAGER | USER |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| dashboard:read (dashboard, analytics) | ✓ | ✓ | ✓ | ✓ | ✓ | |
| users:manage (roles, activate) | ✓ | | | | | |
| settings:manage | ✓ | ✓ | | | | |
| content:manage (speakers, sponsors, tiers, gallery, announcements) | ✓ | ✓ | ✓ | | | |
| events:manage (events, workshops, schedule) | ✓ | ✓ | ✓ | | | |
| registrations:read (lists, exports, participants) | ✓ | ✓ | ✓ | ✓ | ✓ | |
| registrations:write (admin cancel) | ✓ | ✓ | | ✓ | | |
| leads:read / leads:write (form submissions) | ✓ | ✓ | | ✓ | | |
| payments:read | ✓ | ✓ | | | ✓ | |
| payments:refund | ✓ | | | | ✓ | |
| certificates:issue | ✓ | ✓ | ✓ | | | |
| notifications:send (reminders) | ✓ | ✓ | ✓ | ✓ | | |
| uploads:create | ✓ | ✓ | ✓ | | | |
| audit:read | ✓ | ✓ | | | | |

Defined in `src/common/middleware/rbac.ts`.

## Endpoints

### Health

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/health` | Public | App and database health |
| GET | `/health/live` | Public | Process is up (no dependency checks) |

### Auth

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/v1/auth/forgot-password` | Public | Email a password-reset link |
| POST | `/api/v1/auth/login` | Public | Log in with email and password |
| POST | `/api/v1/auth/logout` | Cookie + `X-Requested-With: swisf` | Revoke the current refresh token |
| GET | `/api/v1/auth/me` | Bearer | Current user |
| POST | `/api/v1/auth/refresh` | Cookie + `X-Requested-With: swisf` | Rotate the refresh-token cookie and get a new access token |
| POST | `/api/v1/auth/register` | Public | Create an account |
| POST | `/api/v1/auth/resend-verification` | Bearer | Send the verification email again |
| GET | `/api/v1/auth/reset-password` | Public | Email link target: password-reset form |
| POST | `/api/v1/auth/reset-password` | Public | Set a new password with the emailed token |
| GET | `/api/v1/auth/verify-email` | Public | Email link target: verifies and shows a result page |
| POST | `/api/v1/auth/verify-email` | Public | Verify an email address with the emailed token |

### Users

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/users/me` | Bearer | My profile |
| PATCH | `/api/v1/users/me` | Bearer | Update my profile |
| PATCH | `/api/v1/users/me/password` | Bearer | Change my password (signs out other devices) |

### Public forms

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/v1/contact` | Public | Send a message to the organisers |
| POST | `/api/v1/interest-registrations` | Public | Register interest in SWISF 2027 (replaces the hero Google Form) |
| GET | `/api/v1/leads/options` | Public | Choices for the public forms |
| POST | `/api/v1/school-registrations` | Public | Register a school for Project Sunray (replaces the mailto link) |
| POST | `/api/v1/sponsorship-enquiries` | Public | Sponsorship / partnership enquiry (replaces the Become a Sponsor Google Form) |

### Site settings

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/settings` | Bearer | All settings |
| PUT | `/api/v1/admin/settings/{key}` | Bearer | Create or replace a setting |
| GET | `/api/v1/site-settings` | Public | Public site settings (countdown, dates, contact, socials) |

### Sponsors

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/sponsor-tiers` | Bearer | List all sponsor-tiers (including unpublished) |
| GET | `/api/v1/admin/sponsors` | Bearer | List all sponsors (including unpublished) |
| POST | `/api/v1/sponsor-tiers` | Bearer | Create SponsorTier |
| DELETE | `/api/v1/sponsor-tiers/{id}` | Bearer | Delete SponsorTier |
| PATCH | `/api/v1/sponsor-tiers/{id}` | Bearer | Update SponsorTier |
| GET | `/api/v1/sponsors` | Public | Partner categories and published sponsors (for /sponsors) |
| POST | `/api/v1/sponsors` | Bearer | Create Sponsor |
| DELETE | `/api/v1/sponsors/{id}` | Bearer | Delete Sponsor |
| PATCH | `/api/v1/sponsors/{id}` | Bearer | Update Sponsor |

### Speakers

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/speakers` | Bearer | List all speakers (including unpublished) |
| GET | `/api/v1/speakers` | Public | List published speakers |
| POST | `/api/v1/speakers` | Bearer | Create Speaker |
| DELETE | `/api/v1/speakers/{id}` | Bearer | Delete Speaker |
| GET | `/api/v1/speakers/{id}` | Public | Get one published Speaker |
| PATCH | `/api/v1/speakers/{id}` | Bearer | Update Speaker |

### Schedule

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/schedule` | Bearer | List all schedule (including unpublished) |
| GET | `/api/v1/schedule` | Public | List published schedule |
| POST | `/api/v1/schedule` | Bearer | Create ScheduleItem |
| DELETE | `/api/v1/schedule/{id}` | Bearer | Delete ScheduleItem |
| GET | `/api/v1/schedule/{id}` | Public | Get one published ScheduleItem |
| PATCH | `/api/v1/schedule/{id}` | Bearer | Update ScheduleItem |

### Gallery

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/gallery` | Bearer | List all gallery (including unpublished) |
| GET | `/api/v1/gallery` | Public | List published gallery |
| POST | `/api/v1/gallery` | Bearer | Create GalleryItem |
| DELETE | `/api/v1/gallery/{id}` | Bearer | Delete GalleryItem |
| GET | `/api/v1/gallery/{id}` | Public | Get one published GalleryItem |
| PATCH | `/api/v1/gallery/{id}` | Bearer | Update GalleryItem |

### Announcements

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/announcements` | Bearer | List all announcements (including unpublished) |
| GET | `/api/v1/announcements` | Public | List published announcements |
| POST | `/api/v1/announcements` | Bearer | Create Announcement |
| DELETE | `/api/v1/announcements/{id}` | Bearer | Delete Announcement |
| GET | `/api/v1/announcements/{id}` | Public | Get one published Announcement |
| PATCH | `/api/v1/announcements/{id}` | Bearer | Update Announcement |

### Events

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/events` | Bearer | All events including drafts |
| GET | `/api/v1/admin/events/{id}` | Bearer | One event (any status) |
| GET | `/api/v1/events` | Public | Published events with availability (search, filter, sort, paginate) |
| POST | `/api/v1/events` | Bearer | Create an event |
| GET | `/api/v1/events/categories` | Public | Categories of published events with counts |
| GET | `/api/v1/events/{idOrSlug}` | Public | One published event by slug or id, with its schedule and availability |
| GET | `/api/v1/events/{idOrSlug}/schedule` | Public | Schedule items for one event |
| DELETE | `/api/v1/events/{id}` | Bearer | Delete an event (archived instead if it has registrations) |
| PATCH | `/api/v1/events/{id}` | Bearer | Update an event |
| POST | `/api/v1/events/{id}/publish` | Bearer | Publish an event |
| POST | `/api/v1/events/{id}/unpublish` | Bearer | Move an event back to draft |

### Registrations

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/registrations` | Bearer | Search and filter registrations |
| GET | `/api/v1/admin/registrations/export` | Bearer | Export registrations as CSV (one row per participant) |
| PATCH | `/api/v1/admin/registrations/{id}/cancel` | Bearer | Cancel a registration (refund paid ones from Payments) |
| POST | `/api/v1/registrations` | Bearer | Register for an event (individual, or a team by its leader) |
| GET | `/api/v1/registrations/me` | Bearer | My event registrations (including teams I am in) |
| GET | `/api/v1/registrations/{id}` | Bearer | One registration (owner, team member or staff) |
| PATCH | `/api/v1/registrations/{id}/cancel` | Bearer | Cancel my free or unpaid registration |

### Teams

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/v1/teams` | Bearer | Create a team for a team event (you become its leader) |
| POST | `/api/v1/teams/join` | Bearer | Join a team with its team code |
| GET | `/api/v1/teams/me` | Bearer | Teams I belong to |
| DELETE | `/api/v1/teams/{id}` | Bearer | Delete an unregistered team (leader only) |
| GET | `/api/v1/teams/{id}` | Bearer | Team details (members and staff only) |
| POST | `/api/v1/teams/{id}/members` | Bearer | Add a member by email (leader only; they need an account) |
| DELETE | `/api/v1/teams/{id}/members/{memberId}` | Bearer | Remove a member (leader), or leave the team (yourself) |

### Workshops

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/workshops` | Bearer | All workshops including drafts |
| PATCH | `/api/v1/admin/workshops/registrations/{id}/cancel` | Bearer | Cancel a workshop registration |
| GET | `/api/v1/workshops` | Public | Published workshops with availability |
| POST | `/api/v1/workshops` | Bearer | Create a workshop |
| GET | `/api/v1/workshops/registrations/me` | Bearer | My workshop registrations |
| GET | `/api/v1/workshops/registrations/{id}` | Bearer | One workshop registration |
| PATCH | `/api/v1/workshops/registrations/{id}/cancel` | Bearer | Cancel my free or unpaid workshop registration |
| GET | `/api/v1/workshops/{idOrSlug}` | Public | One published workshop |
| DELETE | `/api/v1/workshops/{id}` | Bearer | Delete a workshop (archived if it has registrations) |
| PATCH | `/api/v1/workshops/{id}` | Bearer | Update a workshop |
| POST | `/api/v1/workshops/{id}/register` | Bearer | Register for a workshop |

### Payments

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/payments` | Bearer | All payments |
| POST | `/api/v1/admin/payments/{id}/refund` | Bearer | Refund a paid payment in full and cancel its registration |
| GET | `/api/v1/payments/config` | Public | Whether online payment is enabled, and the public Razorpay key |
| POST | `/api/v1/payments/create-order` | Bearer | Create a Razorpay order for my pending registration; returns Checkout options |
| GET | `/api/v1/payments/me` | Bearer | My payments |
| POST | `/api/v1/payments/verify` | Bearer | Verify the Razorpay Checkout response (signature checked on the server) |
| POST | `/api/v1/payments/webhook` | Razorpay signature | Razorpay webhook (X-Razorpay-Signature verified) |

### Certificates

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/v1/admin/certificates` | Bearer | Issue certificates for a registration or a whole event |
| GET | `/api/v1/certificates/me` | Bearer | My certificates |
| GET | `/api/v1/certificates/verify/{certificateNumber}` | Public | Public certificate check (minimum details only) |

### Admin

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/activity-logs` | Bearer | Audit log of sensitive actions |
| GET | `/api/v1/admin/analytics` | Bearer | Registration, revenue and interest trends |
| GET | `/api/v1/admin/dashboard` | Bearer | Headline numbers for the dashboard |
| GET | `/api/v1/admin/leads/{kind}` | Bearer | Form submissions of one kind |
| GET | `/api/v1/admin/leads/{kind}/export` | Bearer | Export submissions as CSV |
| PATCH | `/api/v1/admin/leads/{kind}/{id}` | Bearer | Update the status of a submission |
| POST | `/api/v1/admin/notifications/reminders` | Bearer | Email a reminder to everyone confirmed for an event or workshop |
| GET | `/api/v1/admin/participants` | Bearer | People with active registrations |
| GET | `/api/v1/admin/users` | Bearer | All accounts |
| PATCH | `/api/v1/admin/users/{id}/role` | Bearer | Change a user's role |
| PATCH | `/api/v1/admin/users/{id}/status` | Bearer | Activate or deactivate an account |

### Uploads

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/v1/admin/uploads` | Bearer | Upload an image (PNG, JPEG or WebP) and get its URL |

## Examples

Register interest (the hero form):

```bash
curl -X POST https://api.example.in/api/v1/interest-registrations \
  -H 'Content-Type: application/json' \
  -d '{"fullName":"Asha Lyngdoh","email":"asha@example.com","category":"Student","consent":true}'
# 201 {"success":true,"message":"Thank you! We have received your details.","data":{"referenceNumber":"SW27-INT-7KNM9J4K"}}
```

Register for an event, then pay:

```js
const { data: reg } = await api.post('/registrations', { eventId }, { headers: { 'Idempotency-Key': crypto.randomUUID() } });
if (reg.registrationStatus === 'PENDING') {
  const { data: opts } = await api.post('/payments/create-order', { registrationId: reg.id });
  new Razorpay({
    key: opts.keyId, order_id: opts.orderId, amount: opts.amount, currency: opts.currency,
    name: opts.name, description: opts.description, prefill: opts.prefill,
    handler: (resp) => api.post('/payments/verify', resp), // server verifies the signature
  }).open();
}
```
