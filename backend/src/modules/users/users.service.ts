import type { Db } from '../../config/database.js';
import { AppError } from '../../common/errors/app-error.js';
import { USER_PUBLIC_SELECT } from '../auth/auth.service.js';

export class UsersService {
  constructor(private readonly db: Db) {}

  async getProfile(id: string) {
    const user = await this.db.user.findUnique({ where: { id }, select: USER_PUBLIC_SELECT });
    if (!user) throw AppError.notFound('User');
    return user;
  }

  updateProfile(id: string, data: { fullName?: string; phone?: string | null; institution?: string | null; department?: string | null }) {
    return this.db.user.update({ where: { id }, data, select: USER_PUBLIC_SELECT });
  }

  /** Users looked up by email, e.g. when a team leader adds members. Only verified, active accounts. */
  async findByEmails(emails: string[]) {
    return this.db.user.findMany({ where: { email: { in: emails }, isActive: true }, select: { id: true, email: true, fullName: true, isEmailVerified: true } });
  }
}
