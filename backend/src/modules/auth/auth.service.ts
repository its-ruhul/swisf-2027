import { randomUUID } from 'node:crypto';
import type { User, UserRole } from '@prisma/client';
import type { Db } from '../../config/database.js';
import type { Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { normaliseEmail, randomToken, sha256 } from '../../common/utils/crypto.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { EmailService } from '../notifications/email.service.js';
import { templates, type Brand } from '../notifications/templates.js';
import type { AuditService } from '../admin/audit.service.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password.js';

export const USER_PUBLIC_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  role: true,
  institution: true,
  department: true,
  isEmailVerified: true,
  createdAt: true,
} as const;

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const VERIFY_TTL_MS = 24 * 3600_000;
const RESET_TTL_MS = 3600_000;

export type ClientInfo = { ip?: string; userAgent?: string };
export type SignAccess = (payload: { sub: string; role: UserRole; typ: 'access' }) => string;

export type Session = {
  user: Pick<User, keyof typeof USER_PUBLIC_SELECT>;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
};

export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly env: Env,
    private readonly signAccess: SignAccess,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly brand: Brand,
  ) {}

  async register(
    input: { fullName: string; email: string; password: string; phone?: string; institution?: string; department?: string },
    client: ClientInfo,
  ): Promise<Session> {
    const { password, email: rawEmail, ...profile } = input;
    const email = normaliseEmail(rawEmail);
    const passwordHash = await hashPassword(password);
    try {
      const user = await this.db.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { ...profile, fullName: profile.fullName.trim(), email, passwordHash },
          select: USER_PUBLIC_SELECT,
        });
        const token = await this.issueEmailToken(tx, user.id, 'VERIFY_EMAIL', VERIFY_TTL_MS);
        await this.email.enqueue(
          'verify-email',
          email,
          templates.verifyEmail(this.brand, { name: user.fullName, url: this.verifyUrl(token) }),
          tx,
        );
        return user;
      });
      return this.startSession(user, client);
    } catch (e) {
      if (isUniqueViolation(e, 'email')) throw AppError.conflict('An account with this email already exists', 'EMAIL_TAKEN');
      throw e;
    }
  }

  async login(emailInput: string, password: string, client: ClientInfo): Promise<Session> {
    const email = normaliseEmail(emailInput);
    const user = await this.db.user.findUnique({ where: { email } });
    const invalid = AppError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    if (!user) {
      await burnPasswordCheck(password);
      throw invalid;
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new AppError(423, 'Too many failed attempts. Try again in a few minutes or reset your password.', [], 'ACCOUNT_LOCKED');
    }
    if (!(await verifyPassword(user.passwordHash, password))) {
      const failed = user.failedLogins + 1;
      await this.db.user.update({
        where: { id: user.id },
        data:
          failed >= MAX_FAILED_LOGINS
            ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) }
            : { failedLogins: failed },
      });
      throw invalid;
    }
    if (!user.isActive) throw AppError.forbidden('This account has been deactivated');
    const updated = await this.db.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
      select: USER_PUBLIC_SELECT,
    });
    return this.startSession(updated, client);
  }

  /** Rotate a refresh token. Presenting an already-rotated token revokes its whole family (theft detection). */
  async refresh(presented: string | undefined, client: ClientInfo): Promise<Session> {
    if (!presented) throw AppError.unauthorized('Session expired, please log in again', 'NO_REFRESH_TOKEN');
    const tokenHash = sha256(presented);
    const record = await this.db.refreshToken.findUnique({ where: { tokenHash }, include: { user: { select: { ...USER_PUBLIC_SELECT, isActive: true } } } });
    if (!record) throw AppError.unauthorized('Session expired, please log in again', 'INVALID_REFRESH_TOKEN');
    if (record.revokedAt) {
      await this.db.refreshToken.updateMany({ where: { familyId: record.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record({ actorId: record.userId, ip: client.ip }, 'auth.refresh_token_reuse', 'User', record.userId);
      throw AppError.unauthorized('Session expired, please log in again', 'REFRESH_TOKEN_REUSED');
    }
    if (record.expiresAt <= new Date() || !record.user.isActive) {
      throw AppError.unauthorized('Session expired, please log in again', 'REFRESH_TOKEN_EXPIRED');
    }
    const { isActive: _ignored, ...user } = record.user;
    const next = this.newRefreshToken();
    // Conditional update: only one concurrent refresh can win the rotation.
    const rotated = await this.db.$transaction(async (tx) => {
      const { count } = await tx.refreshToken.updateMany({
        where: { id: record.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedBy: next.id },
      });
      if (count === 0) return false;
      await tx.refreshToken.create({
        data: { id: next.id, userId: user.id, tokenHash: sha256(next.token), familyId: record.familyId, expiresAt: next.expiresAt, ip: client.ip, userAgent: client.userAgent?.slice(0, 300) },
      });
      return true;
    });
    if (!rotated) throw AppError.unauthorized('Session expired, please log in again', 'REFRESH_TOKEN_REUSED');
    return { user, accessToken: this.access(user), refreshToken: next.token, refreshExpiresAt: next.expiresAt };
  }

  async logout(presented: string | undefined) {
    if (!presented) return;
    await this.db.refreshToken.updateMany({ where: { tokenHash: sha256(presented), revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async verifyEmail(token: string) {
    const record = await this.consumeEmailToken(token, 'VERIFY_EMAIL');
    const user = await this.db.user.update({ where: { id: record.userId }, data: { isEmailVerified: true }, select: USER_PUBLIC_SELECT });
    await this.email.enqueue('welcome', user.email, templates.welcome(this.brand, { name: user.fullName }));
    return user;
  }

  async resendVerification(userId: string) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.isEmailVerified) throw AppError.conflict('Email is already verified');
    const recent = await this.db.emailToken.count({
      where: { userId, purpose: 'VERIFY_EMAIL', createdAt: { gt: new Date(Date.now() - 60_000) } },
    });
    if (recent) throw AppError.tooMany('Please wait a minute before asking for another email');
    const token = await this.issueEmailToken(this.db, userId, 'VERIFY_EMAIL', VERIFY_TTL_MS);
    await this.email.enqueue('verify-email', user.email, templates.verifyEmail(this.brand, { name: user.fullName, url: this.verifyUrl(token) }));
  }

  /** Always succeeds so the response never reveals whether an email is registered. */
  async forgotPassword(emailInput: string) {
    const user = await this.db.user.findUnique({ where: { email: normaliseEmail(emailInput) } });
    if (!user || !user.isActive) return;
    const token = await this.issueEmailToken(this.db, user.id, 'RESET_PASSWORD', RESET_TTL_MS);
    await this.email.enqueue(
      'password-reset',
      user.email,
      templates.passwordReset(this.brand, { name: user.fullName, url: `${this.env.PUBLIC_API_URL}/api/v1/auth/reset-password?token=${encodeURIComponent(token)}` }),
    );
  }

  async resetPassword(token: string, password: string, client: ClientInfo) {
    const passwordHash = await hashPassword(password);
    await this.db.$transaction(async (tx) => {
      const record = await this.consumeEmailToken(token, 'RESET_PASSWORD', tx);
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash, failedLogins: 0, lockedUntil: null } });
      await tx.refreshToken.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.emailToken.updateMany({ where: { userId: record.userId, purpose: 'RESET_PASSWORD', usedAt: null }, data: { usedAt: new Date() } });
      await this.audit.record({ actorId: record.userId, ip: client.ip }, 'auth.password_reset', 'User', record.userId, undefined, tx);
    });
  }

  async changePassword(userId: string, current: string, next: string, keepTokenHash?: string) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await verifyPassword(user.passwordHash, current))) {
      throw AppError.badRequest('Current password is incorrect', [{ field: 'currentPassword', message: 'Incorrect' }]);
    }
    if (current === next) throw AppError.badRequest('Choose a password you have not used here', [{ field: 'newPassword', message: 'Same as current' }]);
    const passwordHash = await hashPassword(next);
    await this.db.$transaction([
      this.db.user.update({ where: { id: userId }, data: { passwordHash } }),
      // Sign out every other session.
      this.db.refreshToken.updateMany({
        where: { userId, revokedAt: null, ...(keepTokenHash ? { NOT: { tokenHash: keepTokenHash } } : {}) },
        data: { revokedAt: new Date() },
      }),
    ]);
  }

  // ── helpers ──

  private access(user: { id: string; role: UserRole }) {
    return this.signAccess({ sub: user.id, role: user.role, typ: 'access' });
  }

  private newRefreshToken() {
    return {
      id: randomUUID(),
      token: randomToken(48),
      expiresAt: new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86400_000),
    };
  }

  private async startSession(user: Session['user'], client: ClientInfo): Promise<Session> {
    const next = this.newRefreshToken();
    await this.db.refreshToken.create({
      data: { id: next.id, userId: user.id, tokenHash: sha256(next.token), familyId: randomUUID(), expiresAt: next.expiresAt, ip: client.ip, userAgent: client.userAgent?.slice(0, 300) },
    });
    return { user, accessToken: this.access(user), refreshToken: next.token, refreshExpiresAt: next.expiresAt };
  }

  private async issueEmailToken(tx: Pick<Db, 'emailToken'>, userId: string, purpose: 'VERIFY_EMAIL' | 'RESET_PASSWORD', ttlMs: number) {
    const token = randomToken(32);
    await tx.emailToken.create({ data: { userId, purpose, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlMs) } });
    return token;
  }

  private async consumeEmailToken(token: string, purpose: 'VERIFY_EMAIL' | 'RESET_PASSWORD', tx: Pick<Db, 'emailToken'> = this.db) {
    const record = await tx.emailToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!record || record.purpose !== purpose || record.usedAt || record.expiresAt <= new Date()) {
      throw AppError.badRequest('This link is invalid or has expired', [], 'INVALID_TOKEN');
    }
    const { count } = await tx.emailToken.updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: new Date() } });
    if (count === 0) throw AppError.badRequest('This link is invalid or has expired', [], 'INVALID_TOKEN');
    return record;
  }

  private verifyUrl(token: string) {
    return `${this.env.PUBLIC_API_URL}/api/v1/auth/verify-email?token=${encodeURIComponent(token)}`;
  }
}
