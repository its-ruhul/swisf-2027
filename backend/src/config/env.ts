import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

/**
 * Every environment variable the API reads, validated once at start-up.
 * Booleans accept "true"/"false"; lists are comma-separated.
 */
const EnvSchema = Type.Object({
  NODE_ENV: Type.Union([Type.Literal('development'), Type.Literal('test'), Type.Literal('production')], {
    default: 'development',
  }),
  HOST: Type.String({ default: '0.0.0.0' }),
  PORT: Type.Integer({ default: 4000 }),
  LOG_LEVEL: Type.String({ default: 'info' }),
  TRUST_PROXY: Type.Boolean({ default: false }),

  DATABASE_URL: Type.String({ minLength: 1 }),

  /** Public URL of this API, without trailing slash (used in emails and file URLs). */
  PUBLIC_API_URL: Type.String({ default: 'http://localhost:4000' }),
  /** Public URL of the website, without trailing slash. */
  FRONTEND_URL: Type.String({ default: 'http://localhost:5173' }),
  /** Exact origins allowed by CORS (scheme + host + port, no path). */
  CORS_ORIGINS: Type.String({ default: 'http://localhost:5173' }),

  JWT_ACCESS_SECRET: Type.String({ minLength: 32 }),
  /** Access-token lifetime in seconds. */
  JWT_ACCESS_TTL: Type.Integer({ default: 900, minimum: 60 }),
  REFRESH_TOKEN_TTL_DAYS: Type.Integer({ default: 30, minimum: 1 }),
  /** Cookies must be Secure + SameSite=None when the site and API are on different domains. */
  COOKIE_SECURE: Type.Boolean({ default: true }),
  COOKIE_SAMESITE: Type.Union([Type.Literal('none'), Type.Literal('lax'), Type.Literal('strict')], { default: 'none' }),

  /** console logs emails instead of sending (development); memory keeps them for tests. */
  EMAIL_PROVIDER: Type.Union([Type.Literal('console'), Type.Literal('memory'), Type.Literal('resend'), Type.Literal('smtp')], {
    default: 'console',
  }),
  EMAIL_FROM: Type.String({ default: 'SWISF 2027 <no-reply@example.com>' }),
  EMAIL_REPLY_TO: Type.String({ default: 'swisf2027@gmail.com' }),
  /** Shown in email footers. Defaults are the contacts published on the website. */
  CONTACT_EMAIL: Type.String({ default: 'swisf2027@gmail.com' }),
  CONTACT_PHONE: Type.String({ default: '+91-7303618662' }),
  /** Where new form submissions are announced. Empty disables organiser alerts. */
  ORGANISER_EMAIL: Type.String({ default: '' }),
  RESEND_API_KEY: Type.String({ default: '' }),
  SMTP_HOST: Type.String({ default: '' }),
  SMTP_PORT: Type.Integer({ default: 587 }),
  SMTP_SECURE: Type.Boolean({ default: false }),
  SMTP_USER: Type.String({ default: '' }),
  SMTP_PASS: Type.String({ default: '' }),
  EMAIL_WORKER_INTERVAL_MS: Type.Integer({ default: 10000, minimum: 1000 }),

  STORAGE_DRIVER: Type.Union([Type.Literal('local'), Type.Literal('cloudinary')], { default: 'local' }),
  UPLOAD_DIR: Type.String({ default: 'uploads' }),
  MAX_UPLOAD_MB: Type.Number({ default: 5, minimum: 0.1 }),
  CLOUDINARY_CLOUD_NAME: Type.String({ default: '' }),
  CLOUDINARY_API_KEY: Type.String({ default: '' }),
  CLOUDINARY_API_SECRET: Type.String({ default: '' }),
  CLOUDINARY_FOLDER: Type.String({ default: 'swisf-2027' }),

  PAYMENTS_ENABLED: Type.Boolean({ default: false }),
  RAZORPAY_KEY_ID: Type.String({ default: '' }),
  RAZORPAY_KEY_SECRET: Type.String({ default: '' }),
  RAZORPAY_WEBHOOK_SECRET: Type.String({ default: '' }),
  /** Unpaid registrations hold a seat for this long, then expire. */
  PAYMENT_HOLD_MINUTES: Type.Integer({ default: 30, minimum: 5 }),

  CERTIFICATES_ENABLED: Type.Boolean({ default: false }),
  /** Participants must verify their email before registering for events or workshops. */
  REQUIRE_EMAIL_VERIFICATION: Type.Boolean({ default: true }),

  /** Cloudflare Turnstile secret. Empty disables the captcha check on public forms. */
  TURNSTILE_SECRET: Type.String({ default: '' }),

  /** Requests per minute per IP for the whole API. */
  RATE_LIMIT_MAX: Type.Integer({ default: 300, minimum: 1 }),
  SWAGGER_ENABLED: Type.Boolean({ default: true }),

  /** Used only by `npm run db:seed` to create the first SUPER_ADMIN. */
  SEED_ADMIN_EMAIL: Type.String({ default: '' }),
  SEED_ADMIN_PASSWORD: Type.String({ default: '' }),
  SEED_ADMIN_NAME: Type.String({ default: 'SWISF Admin' }),
});

export type Env = Static<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  // Drop empty strings so defaults apply, then convert "true"/"4000" etc.
  const raw: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(source)) if (v !== undefined && v !== '') raw[k] = v;
  const withDefaults = Value.Default(EnvSchema, raw);
  const converted = Value.Convert(EnvSchema, withDefaults);
  const cleaned = Value.Clean(EnvSchema, converted);
  if (!Value.Check(EnvSchema, cleaned)) {
    const problems = [...Value.Errors(EnvSchema, cleaned)].map((e) => `${e.path.slice(1) || '(root)'}: ${e.message}`);
    throw new Error(`Invalid environment configuration:\n  ${problems.join('\n  ')}`);
  }
  const env = cleaned as Env;
  assertProductionSafety(env);
  return env;
}

function assertProductionSafety(env: Env) {
  const problems: string[] = [];
  if (env.PAYMENTS_ENABLED && (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_WEBHOOK_SECRET)) {
    problems.push('PAYMENTS_ENABLED=true needs RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET');
  }
  if (env.EMAIL_PROVIDER === 'resend' && !env.RESEND_API_KEY) problems.push('EMAIL_PROVIDER=resend needs RESEND_API_KEY');
  if (env.EMAIL_PROVIDER === 'smtp' && !env.SMTP_HOST) problems.push('EMAIL_PROVIDER=smtp needs SMTP_HOST');
  if (env.STORAGE_DRIVER === 'cloudinary' && (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET)) {
    problems.push('STORAGE_DRIVER=cloudinary needs CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET');
  }
  if (env.NODE_ENV === 'production') {
    if (!env.COOKIE_SECURE) problems.push('COOKIE_SECURE must be true in production');
    if (corsOrigins(env).some((o) => o === '*')) problems.push('CORS_ORIGINS must list exact origins in production, not *');
    if (['console', 'memory'].includes(env.EMAIL_PROVIDER)) problems.push('EMAIL_PROVIDER must be resend or smtp in production');
  }
  if (problems.length) throw new Error(`Invalid environment configuration:\n  ${problems.join('\n  ')}`);
}

export function corsOrigins(env: Pick<Env, 'CORS_ORIGINS'>): string[] {
  return env.CORS_ORIGINS.split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
}
