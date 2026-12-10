import { PrismaClient } from '@prisma/client';

export function createPrismaClient(url: string) {
  return new PrismaClient({ datasources: { db: { url } }, log: ['warn'] });
}

export type Db = PrismaClient;
/** Interactive-transaction client. */
export type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];
