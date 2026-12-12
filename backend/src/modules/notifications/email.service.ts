import type { FastifyBaseLogger } from 'fastify';
import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import type { Db } from '../../config/database.js';
import type { Env } from '../../config/env.js';
import type { Rendered } from './templates.js';

export type OutgoingEmail = { to: string; subject: string; html: string; text: string };

export interface EmailTransport {
  send(mail: OutgoingEmail): Promise<void>;
}

/** Keeps sent mail in memory. Used by tests. */
export class MemoryTransport implements EmailTransport {
  readonly sent: OutgoingEmail[] = [];
  async send(mail: OutgoingEmail) {
    this.sent.push(mail);
  }
}

export function createTransport(env: Env, log: FastifyBaseLogger): EmailTransport {
  switch (env.EMAIL_PROVIDER) {
    case 'resend': {
      const resend = new Resend(env.RESEND_API_KEY);
      return {
        async send(m) {
          const { error } = await resend.emails.send({ from: env.EMAIL_FROM, replyTo: env.EMAIL_REPLY_TO, ...m });
          if (error) throw new Error(`Resend: ${error.name}: ${error.message}`);
        },
      };
    }
    case 'smtp': {
      const t = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      });
      return {
        async send(m) {
          await t.sendMail({ from: env.EMAIL_FROM, replyTo: env.EMAIL_REPLY_TO, ...m });
        },
      };
    }
    case 'memory':
      return new MemoryTransport();
    default:
      return {
        async send(m) {
          log.info({ to: m.to, subject: m.subject, text: m.text }, 'email (console provider, not sent)');
        },
      };
  }
}

const MAX_ATTEMPTS = 6;

/**
 * Transactional outbox: emails are written to the database (inside the same
 * transaction as the change that caused them, when a tx is passed) and a
 * worker delivers them with exponential back-off. No Redis needed.
 */
export class EmailService {
  constructor(
    private readonly db: Db,
    private readonly transport: EmailTransport,
    private readonly log: FastifyBaseLogger,
  ) {}

  async enqueue(template: string, to: string, rendered: Rendered, tx?: Pick<Db, 'emailOutbox'>) {
    await (tx ?? this.db).emailOutbox.create({ data: { template, to, ...rendered } });
  }

  /** Deliver due emails. Returns how many were sent. Safe to run from several instances. */
  async processDue(batch = 20): Promise<number> {
    // Claim rows with SKIP LOCKED so two workers never send the same email.
    const due = await this.db.$queryRaw<Array<{ id: string }>>`
      UPDATE "EmailOutbox" SET "nextAttempt" = NOW() + INTERVAL '5 minutes'
      WHERE id IN (
        SELECT id FROM "EmailOutbox"
        WHERE status = 'PENDING' AND "nextAttempt" <= NOW()
        ORDER BY "createdAt" LIMIT ${batch}
        FOR UPDATE SKIP LOCKED
      ) RETURNING id`;
    let sent = 0;
    for (const { id } of due) {
      const mail = await this.db.emailOutbox.findUnique({ where: { id } });
      if (!mail) continue;
      try {
        await this.transport.send({ to: mail.to, subject: mail.subject, html: mail.html, text: mail.text });
        await this.db.emailOutbox.update({ where: { id }, data: { status: 'SENT', sentAt: new Date(), attempts: { increment: 1 }, lastError: null } });
        sent++;
      } catch (err) {
        const attempts = mail.attempts + 1;
        const failed = attempts >= MAX_ATTEMPTS;
        this.log.error({ err, emailId: id, template: mail.template, attempts }, 'email delivery failed');
        await this.db.emailOutbox.update({
          where: { id },
          data: {
            attempts,
            lastError: String((err as Error).message).slice(0, 1000),
            status: failed ? 'FAILED' : 'PENDING',
            nextAttempt: new Date(Date.now() + 2 ** attempts * 30_000),
          },
        });
      }
    }
    return sent;
  }

  startWorker(intervalMs: number): () => void {
    let running = false;
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await this.processDue();
      } catch (err) {
        this.log.error({ err }, 'email worker tick failed');
      } finally {
        running = false;
      }
    }, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}
