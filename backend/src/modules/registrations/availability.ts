import type { EventStatus, Prisma } from '@prisma/client';

/**
 * Registrations that hold a place: confirmed ones, plus unpaid pending ones
 * that are still inside the payment hold window.
 */
export const holdingSeat = (holdMinutes: number): Prisma.RegistrationWhereInput => ({
  OR: [
    { registrationStatus: 'CONFIRMED' },
    { registrationStatus: 'PENDING', createdAt: { gt: new Date(Date.now() - holdMinutes * 60_000) } },
  ],
});

export const holdingWorkshopSeat = (holdMinutes: number): Prisma.WorkshopRegistrationWhereInput => ({
  OR: [
    { registrationStatus: 'CONFIRMED' },
    { registrationStatus: 'PENDING', createdAt: { gt: new Date(Date.now() - holdMinutes * 60_000) } },
  ],
});

export type Availability = {
  registered: number;
  capacity: number | null;
  remaining: number | null;
  isOpen: boolean;
  reason: 'OPEN' | 'NOT_PUBLISHED' | 'NOT_YET_OPEN' | 'DEADLINE_PASSED' | 'FULL' | 'CLOSED';
};

export function availability(
  item: { status: EventStatus; registrationStart?: Date | null; registrationEnd?: Date | null; startAt: Date },
  capacity: number | null,
  registered: number,
  now = new Date(),
): Availability {
  const remaining = capacity === null ? null : Math.max(0, capacity - registered);
  const base = { registered, capacity, remaining };
  if (item.status !== 'PUBLISHED') return { ...base, isOpen: false, reason: item.status === 'DRAFT' || item.status === 'ARCHIVED' ? 'NOT_PUBLISHED' : 'CLOSED' };
  if (item.registrationStart && now < item.registrationStart) return { ...base, isOpen: false, reason: 'NOT_YET_OPEN' };
  // Without an explicit deadline, registration closes when the event starts.
  const deadline = item.registrationEnd ?? item.startAt;
  if (now > deadline) return { ...base, isOpen: false, reason: 'DEADLINE_PASSED' };
  if (remaining !== null && remaining <= 0) return { ...base, isOpen: false, reason: 'FULL' };
  return { ...base, isOpen: true, reason: 'OPEN' };
}

export const CLOSED_MESSAGES: Record<Exclude<Availability['reason'], 'OPEN'>, string> = {
  NOT_PUBLISHED: 'This is not open for registration',
  NOT_YET_OPEN: 'Registration has not opened yet',
  DEADLINE_PASSED: 'The registration deadline has passed',
  FULL: 'All places have been taken',
  CLOSED: 'Registration is closed',
};
