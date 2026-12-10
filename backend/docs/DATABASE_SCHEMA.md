# Database schema

PostgreSQL 14+ through Prisma. The source of truth is [`prisma/schema.prisma`](../prisma/schema.prisma); the migration in `prisma/migrations/` adds the constraints Prisma cannot express. All IDs are UUIDs, all timestamps are UTC, **money is integer paise** (₹1 = 100) in INR.

## Entity relationships

```mermaid
erDiagram
  User ||--o{ RefreshToken : "sessions"
  User ||--o{ EmailToken : "verify / reset"
  User ||--o{ Registration : "registers"
  User ||--o{ Team : "leads"
  User ||--o{ TeamMember : "belongs to"
  User ||--o{ WorkshopRegistration : "registers"
  User ||--o{ Payment : "pays"
  User ||--o{ Certificate : "receives"
  User ||--o{ AuditLog : "acts"

  Event ||--o{ Registration : ""
  Event ||--o{ Team : ""
  Event ||--o{ ScheduleItem : ""
  Team ||--|{ TeamMember : ""
  Team ||--o{ Registration : "one active"
  Registration ||--o{ Payment : ""
  Registration ||--o{ Certificate : "one per member"

  Workshop ||--o{ WorkshopRegistration : ""
  Workshop ||--o{ ScheduleItem : ""
  WorkshopRegistration ||--o{ Payment : ""
  Speaker ||--o{ Workshop : ""
  Speaker ||--o{ ScheduleItem : ""

  SponsorTier ||--o{ Sponsor : ""
  SponsorTier ||--o{ SponsorshipEnquiry : ""
```

Stand-alone tables: `InterestRegistration`, `SchoolRegistration`, `ContactMessage`, `GalleryItem`, `Announcement`, `SiteSetting`, `PaymentWebhookEvent`, `EmailOutbox`.

## Tables

### Accounts

| Table | Purpose | Key rules |
| --- | --- | --- |
| **User** | Participants and staff. `role` ∈ `UserRole`. | `email` unique (stored lower-case). `passwordHash` is Argon2id. `failedLogins` / `lockedUntil` for brute-force lockout. `isActive=false` blocks login and existing tokens. Never hard-deleted when it has registrations or payments (`Restrict`). |
| **RefreshToken** | One row per issued refresh token. | Only `tokenHash` (SHA-256) is stored. `familyId` groups rotations from one login; `revokedAt`, `replacedBy`. Cascades with the user. |
| **EmailToken** | Email-verification and password-reset tokens. | Hash only, `expiresAt` (24 h / 1 h), single use (`usedAt`). |

### Events and registrations

| Table | Purpose | Key rules |
| --- | --- | --- |
| **Event** | Competitions, sessions, any registrable item. | `slug` unique. `registrationFee` paise (0 = free). `maxParticipants` null = unlimited (counts **teams** for team events). `isTeamEvent`, `minTeamSize`, `maxTeamSize`. CHECKs: end ≥ start, fee ≥ 0, 1 ≤ min ≤ max, capacity > 0. |
| **Registration** | A person's (or team's) place in an event. | `registrationNumber` unique (`SW27-EVT-XXXXXXXX`). `registrationStatus` and `paymentStatus` are **separate**. `idempotencyKey` unique. Partial unique indexes: one non-cancelled registration per (user, event) and per team. `details` JSON for event-specific participant fields. Event/user/team deletes are `Restrict`. |
| **Team** | A team for a team event. | `teamCode` unique (shared to join). (`eventId`, `teamName`) unique. |
| **TeamMember** | Membership. | (`teamId`, `userId`) unique; cascades with the team; one team per person per event enforced in the service. |
| **Workshop** / **WorkshopRegistration** | Same pattern as events, individual only. | Partial unique index on (user, workshop) for active registrations. Speaker delete sets `speakerId` null. |

### Payments and certificates

| Table | Purpose | Key rules |
| --- | --- | --- |
| **Payment** | One Razorpay order and its outcome. | Exactly one of `registrationId` / `workshopRegistrationId` (CHECK). `gatewayOrderId` and `gatewayPaymentId` unique. `amount` > 0, `refundedAmount` ≤ `amount`. Restrict deletes. |
| **PaymentWebhookEvent** | Webhook event IDs already processed. | Primary key = Razorpay event id → exactly-once processing. |
| **Certificate** | Issued participation certificates. | `certificateNumber` unique (`SW27-CERT-XXXXXXXX`); (`registrationId`, `userId`) unique, so each team member gets one. |

### Content

| Table | Purpose |
| --- | --- |
| **Speaker** | Name, designation, organisation, bio, photo URL, social links JSON, `isPublished`, `displayOrder`. |
| **ScheduleItem** | Agenda entries, optionally linked to an event, workshop and speaker. |
| **SponsorTier** | The six partner categories on `/sponsors` (`isAnnounced` replaces "Coming soon"). Seeded. |
| **Sponsor** | Partner logo, website, tier, `isPublished`. |
| **GalleryItem** | Image URL, category, order, `isPublished`. |
| **Announcement** | Title, text, optional link, `publishAt` / `expiresAt` window. |
| **SiteSetting** | Key → JSON (`countdown`, `dates`, `contact`, `socials`, `registration`). Known keys are validated; `isPublic` controls exposure. |

### Public forms (from the website)

| Table | Replaces | Key rules |
| --- | --- | --- |
| **InterestRegistration** | Hero "Register Interest" Google Form | `email` unique: a resubmission updates the row and increments `submissions`. `consent` required. |
| **SchoolRegistration** | Project Sunray `mailto:` | (`email`, `schoolName`) unique. |
| **SponsorshipEnquiry** | "Become a Sponsor" Google Form | Optional tier. |
| **ContactMessage** | (no form on the site yet) | — |

All four have `status` ∈ `LeadStatus` (NEW, CONTACTED, CONFIRMED, DECLINED, SPAM) for triage.

### Operations

| Table | Purpose |
| --- | --- |
| **AuditLog** | Who did what to which record, with IP and JSON metadata. Written for every admin write, export, role change, refund, certificate and security event (refresh-token reuse, invalid payment signature). Actor delete sets null. |
| **EmailOutbox** | Transactional outbox for emails: rendered subject/HTML/text, status, attempts, `nextAttempt`, `lastError`. |

## Enums

| Enum | Values |
| --- | --- |
| UserRole | SUPER_ADMIN, ADMIN, EVENT_MANAGER, REGISTRATION_MANAGER, FINANCE_MANAGER, USER |
| EventStatus | DRAFT, PUBLISHED, REGISTRATION_CLOSED, COMPLETED, ARCHIVED (also used by workshops) |
| RegistrationStatus | PENDING, CONFIRMED, CANCELLED |
| PaymentStatus | NOT_REQUIRED, PENDING, PAID, FAILED, REFUNDED |
| RegistrationType | INDIVIDUAL, TEAM |
| TeamMemberRole | LEADER, MEMBER |
| LeadStatus | NEW, CONTACTED, CONFIRMED, DECLINED, SPAM |
| EmailTokenPurpose, OutboxStatus, PaymentPurpose | internal |

## Changes from the initial proposal

- **Added** the four public-form tables, `SponsorTier`, `AuditLog`, `EmailOutbox`, `EmailToken`, `PaymentWebhookEvent`, `TeamMember.memberRole`.
- **Sponsor.category** became a foreign key to `SponsorTier`, matching the six categories on the site.
- **Schedule** became `ScheduleItem` with optional links to event and workshop.
- **Event** gained team-size limits, `rules`, `summary`, `currency`; **Registration** gained `details`, `amount`, `idempotencyKey`, `confirmedAt`, `cancelledAt`.
- **Certificate** is unique per (registration, user) instead of per registration, for team events.
- **Organising team** stays in the website's `organising-team.json` (photos are bundled build assets).

## Migrations and seed

```bash
npx prisma migrate dev --name <change>   # development: create + apply a migration
npx prisma migrate deploy                # production: apply pending migrations
npm run db:seed                          # settings, partner categories, first SUPER_ADMIN (idempotent)
```
