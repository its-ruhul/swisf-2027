import type { Prisma } from '@prisma/client';
import type { Db } from '../../config/database.js';

export type AuditContext = { actorId?: string | null; ip?: string | null };

export class AuditService {
  constructor(private readonly db: Db) {}

  async record(
    ctx: AuditContext,
    action: string,
    entity: string,
    entityId?: string | null,
    metadata?: Prisma.InputJsonValue,
    tx?: Pick<Db, 'auditLog'>,
  ) {
    await (tx ?? this.db).auditLog.create({
      data: { actorId: ctx.actorId ?? null, ip: ctx.ip ?? null, action, entity, entityId: entityId ?? null, metadata },
    });
  }
}
