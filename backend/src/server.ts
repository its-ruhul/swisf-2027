import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';

const env = loadEnv();
const app = await buildApp({ env });

// Background work: email delivery with retries, and releasing seats held by unpaid registrations.
const stopEmail = app.services.email.startWorker(env.EMAIL_WORKER_INTERVAL_MS);
const sweeper = setInterval(async () => {
  try {
    const events = await app.services.registrations.expireStaleHolds();
    const workshops = await app.services.workshops.expireStaleHolds();
    if (events || workshops) app.log.info({ events, workshops }, 'released expired payment holds');
  } catch (err) {
    app.log.error({ err }, 'hold sweeper failed');
  }
}, 60_000);
sweeper.unref();

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  const force = setTimeout(() => process.exit(1), 15_000);
  force.unref();
  stopEmail();
  clearInterval(sweeper);
  await app.close(); // stops accepting connections, waits for in-flight requests, disconnects Prisma
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (err) => app.log.error({ err }, 'unhandled rejection'));

try {
  await app.listen({ host: env.HOST, port: env.PORT });
} catch (err) {
  app.log.fatal({ err }, 'failed to start');
  process.exit(1);
}
