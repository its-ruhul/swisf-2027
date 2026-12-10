import { Prisma } from '@prisma/client';

export const isUniqueViolation = (e: unknown, target?: string): boolean => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    if (!target) return true;
    return JSON.stringify(e.meta?.target ?? '').includes(target);
  }
  // Raw-SQL partial unique indexes surface as P2010 / 23505.
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2010' && String(e.meta?.code) === '23505';
};

export const isNotFound = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025';

export const isForeignKeyViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2003' || e.code === 'P2014');
