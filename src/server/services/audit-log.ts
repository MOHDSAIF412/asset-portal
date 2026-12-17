import { and, desc, eq, gte, ilike, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, users } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan } from "@/server/actor";

export const auditQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  entityType: z.string().max(40).optional(),
  actorId: z.uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.coerce.number().int().min(1).default(1),
});

export async function listAudit(db: DbOrTx, actor: Actor, input: Record<string, string | undefined>) {
  assertCan(actor, "audit:view");
  const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v));
  const q = auditQuerySchema.safeParse(clean).data ?? auditQuerySchema.parse({});
  const pageSize = 50;
  const where = and(
    eq(auditLogs.orgId, actor.orgId),
    q.entityType ? eq(auditLogs.entityType, q.entityType) : undefined,
    q.actorId ? eq(auditLogs.actorId, q.actorId) : undefined,
    q.from ? gte(auditLogs.createdAt, new Date(`${q.from}T00:00:00Z`)) : undefined,
    q.to ? lte(auditLogs.createdAt, new Date(`${q.to}T23:59:59Z`)) : undefined,
    q.q ? or(ilike(auditLogs.summary, `%${q.q}%`), ilike(auditLogs.action, `%${q.q}%`)) : undefined,
  );
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(auditLogs).where(where);
  const rows = await db
    .select({ l: auditLogs, actorName: users.fullName, actorCode: users.userCode })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorId))
    .where(where)
    .orderBy(desc(auditLogs.createdAt))
    .limit(pageSize)
    .offset((q.page - 1) * pageSize);
  return { total, page: q.page, pageSize, query: q, rows: rows.map((r) => ({ ...r.l, actorName: r.actorName, actorCode: r.actorCode })) };
}
