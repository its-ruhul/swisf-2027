import { execSync } from 'node:child_process';

/**
 * Applies migrations to the test database (TEST_DATABASE_URL, default
 * postgresql://swisf:swisf@localhost:5432/swisf_test). Tables are truncated between tests.
 */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://swisf:swisf@localhost:5432/swisf_test';
  process.env.TEST_DATABASE_URL = url;
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
}
