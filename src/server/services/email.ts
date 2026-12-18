import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { emailOutbox, users } from "@/db/schema";
import type { DbOrTx } from "@/server/db";

/*
 * Email through any SMTP server (Office 365, Gmail/Workspace relay, SES, a local relay). Messages go to
 * an outbox in the caller's transaction and a dispatcher sends them with retries, so a slow or down mail
 * server never blocks or breaks a save. Without SMTP_HOST nothing is queued and the portal works as
 * before: in-app notifications, and password links handed out by an administrator.
 */

export const smtpConfigured = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

const BACKOFF_MIN = [1, 5, 30, 120];
const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;

export type OutgoingEmail = { to: string; subject: string; body: string; kind: string; orgId?: string | null; userId?: string | null };

export async function queueEmail(db: DbOrTx, m: OutgoingEmail) {
  if (!smtpConfigured() || !m.to) return false;
  await db.insert(emailOutbox).values({ toAddress: m.to, subject: m.subject.slice(0, 250), body: m.body, kind: m.kind, orgId: m.orgId ?? null, userId: m.userId ?? null });
  return true;
}

/** Email copies of in-app notifications, for users who have an address and haven't turned them off. */
export async function queueNotificationEmails(db: DbOrTx, orgId: string, userIds: string[], n: { kind: string; title: string; body?: string | null; link?: string | null }) {
  if (!smtpConfigured() || !userIds.length) return 0;
  const rows = await db
    .select({ id: users.id, email: users.email, name: users.fullName })
    .from(users)
    .where(and(eq(users.orgId, orgId), eq(users.status, "active"), eq(users.emailNotifications, true), sql`${users.email} is not null`, inArray(users.id, userIds)));
  for (const u of rows) {
    const link = n.link ? `${appUrl()}${n.link.startsWith("/") ? n.link : `/${n.link}`}` : appUrl();
    await queueEmail(db, {
      to: u.email!,
      subject: n.title,
      body: `Hello ${u.name},\n\n${n.title}${n.body ? `\n\n${n.body}` : ""}\n\nOpen: ${link}\n\nYou get this because email notifications are on for your account. Turn them off under Account > Security and notifications.`,
      kind: `notify:${n.kind}`,
      orgId,
      userId: u.id,
    });
  }
  return rows.length;
}

/** Password-reset emails per user in the last hour, to stop the form being used to flood someone's inbox. */
export async function recentEmails(db: DbOrTx, userId: string, kind: string) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(emailOutbox)
    .where(and(eq(emailOutbox.userId, userId), eq(emailOutbox.kind, kind), gte(emailOutbox.createdAt, new Date(Date.now() - 3600_000))));
  return r.n;
}

type Transport = { sendMail: (m: { from: string; to: string; subject: string; text: string }) => Promise<unknown> };
let cached: Transport | null = null;

async function transport(): Promise<Transport> {
  if (cached) return cached;
  const nodemailer = (await import("nodemailer")).default;
  const port = Number(process.env.SMTP_PORT ?? 587);
  cached = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD ?? "" } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    tls: process.env.SMTP_TLS_REJECT_UNAUTHORIZED === "false" ? { rejectUnauthorized: false } : undefined,
  }) as Transport;
  return cached;
}

/** Sends due emails. Rows are claimed with SKIP LOCKED, so several processes can run it at once. */
export async function dispatchEmails(db: DbOrTx, opts: { limit?: number; now?: Date; transport?: Transport } = {}) {
  if (!smtpConfigured()) return { sent: 0, failed: 0 };
  const now = opts.now ?? new Date();
  const claimed = await db.execute<{ id: string }>(sql`
    update email_outbox set next_attempt_at = ${new Date(now.getTime() + 5 * 60_000)}
    where id in (
      select id from email_outbox where status = 'pending' and next_attempt_at <= ${now}
      order by next_attempt_at limit ${opts.limit ?? 50} for update skip locked
    ) returning id`);
  let sent = 0;
  let failed = 0;
  for (const { id } of claimed.rows) {
    const [m] = await db.select().from(emailOutbox).where(eq(emailOutbox.id, id));
    try {
      await (opts.transport ?? (await transport())).sendMail({ from: process.env.SMTP_FROM!, to: m.toAddress, subject: m.subject, text: m.body });
      sent++;
      await db.update(emailOutbox).set({ status: "succeeded", attempts: m.attempts + 1, sentAt: now, error: null }).where(eq(emailOutbox.id, id));
    } catch (e) {
      const attempts = m.attempts + 1;
      const final = attempts >= MAX_ATTEMPTS;
      if (final) failed++;
      await db
        .update(emailOutbox)
        .set({ status: final ? "failed" : "pending", attempts, error: (e as Error).message.slice(0, 300), nextAttemptAt: new Date(now.getTime() + BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] * 60_000) })
        .where(eq(emailOutbox.id, id));
    }
  }
  return { sent, failed };
}
