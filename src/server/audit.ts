import { auditLogs } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import type { Actor } from "./actor";
import { AUDIT_EVENTS, emitEvent } from "./outbox";

export type AuditEntry = {
  action: string;
  entityType: string;
  entityId?: string | null;
  summary?: string;
  changes?: Record<string, { from: unknown; to: unknown }>;
  meta?: Record<string, unknown>;
  ip?: string | null;
};

/** Writes an audit row in the caller's transaction, so the change and its audit entry commit together. */
export async function audit(db: DbOrTx, actor: Pick<Actor, "userId" | "orgId"> | null, e: AuditEntry) {
  await db.insert(auditLogs).values({
    orgId: actor?.orgId ?? null,
    actorId: actor?.userId ?? null,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId ?? null,
    summary: e.summary ?? null,
    changes: e.changes && Object.keys(e.changes).length ? e.changes : null,
    meta: e.meta ?? null,
    ip: e.ip ?? null,
  });
  const event = AUDIT_EVENTS[e.action];
  if (event && actor?.orgId) {
    await emitEvent(db, actor.orgId, event, {
      entityType: e.entityType,
      id: e.entityId ?? null,
      summary: e.summary ?? null,
      changes: e.changes && Object.keys(e.changes).length ? e.changes : undefined,
      assetId: e.entityType === "asset" ? e.entityId : ((e.meta?.assetId as string | undefined) ?? undefined),
      byUserId: actor.userId,
    });
  }
}
