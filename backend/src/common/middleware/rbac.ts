import type { UserRole } from '@prisma/client';

/**
 * Every protected action maps to one permission; roles are sets of permissions.
 * Change access here, never in route handlers.
 */
export const PERMISSIONS = [
  'dashboard:read',
  'users:manage',
  'settings:manage',
  'content:manage',
  'events:manage',
  'registrations:read',
  'registrations:write',
  'leads:read',
  'leads:write',
  'payments:read',
  'payments:refund',
  'certificates:issue',
  'notifications:send',
  'uploads:create',
  'audit:read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL = new Set<Permission>(PERMISSIONS);

export const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<Permission>> = {
  SUPER_ADMIN: ALL,
  ADMIN: new Set<Permission>([
    'dashboard:read',
    'settings:manage',
    'content:manage',
    'events:manage',
    'registrations:read',
    'registrations:write',
    'leads:read',
    'leads:write',
    'payments:read',
    'certificates:issue',
    'notifications:send',
    'uploads:create',
    'audit:read',
  ]),
  EVENT_MANAGER: new Set<Permission>([
    'dashboard:read',
    'content:manage',
    'events:manage',
    'registrations:read',
    'certificates:issue',
    'notifications:send',
    'uploads:create',
  ]),
  REGISTRATION_MANAGER: new Set<Permission>([
    'dashboard:read',
    'registrations:read',
    'registrations:write',
    'leads:read',
    'leads:write',
    'notifications:send',
  ]),
  FINANCE_MANAGER: new Set<Permission>(['dashboard:read', 'registrations:read', 'payments:read', 'payments:refund']),
  USER: new Set<Permission>(),
};

export const can = (role: UserRole, permission: Permission) => ROLE_PERMISSIONS[role].has(permission);

export const isStaff = (role: UserRole) => role !== 'USER';
