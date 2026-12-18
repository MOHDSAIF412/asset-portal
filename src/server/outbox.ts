import { and, eq, isNull, sql } from "drizzle-orm";
import { webhookDeliveries, webhooks } from "@/db/schema";
import type { DbOrTx } from "@/server/db";

export const WEBHOOK_EVENTS = {
  "asset.created": "Asset created",
  "asset.updated": "Asset updated (status, location, condition and other fields)",
  "asset.archived": "Asset archived",
  "work_order.raised": "Work order raised",
  "work_order.completed": "Work order completed (awaiting verification)",
  "work_order.closed": "Work order verified and closed",
  "replacement.approved": "Replacement plan approved",
  "disposal.approved": "Disposal approved",
  "disposal.completed": "Asset disposed",
} as const;
export type WebhookEvent = keyof typeof WEBHOOK_EVENTS;

/** Audit actions that are also announced to webhooks. */
export const AUDIT_EVENTS: Record<string, WebhookEvent> = {
  "asset.create": "asset.created",
  "asset.update": "asset.updated",
  "asset.archive": "asset.archived",
  "work_order.create": "work_order.raised",
  "service_record.create": "work_order.closed",
  "work_order.completed": "work_order.completed",
  "work_order.closed": "work_order.closed",
  "replacement.approve": "replacement.approved",
  "disposal.approve": "disposal.approved",
  "disposal.complete": "disposal.completed",
};

/**
 * Records an event for every active webhook in the organisation that subscribes to it, in the caller's
 * transaction (outbox): nothing is sent for a change that rolls back, nothing is lost for one that commits.
 */
export async function emitEvent(db: DbOrTx, orgId: string, event: WebhookEvent, data: Record<string, unknown>) {
  const hooks = await db
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(and(eq(webhooks.orgId, orgId), eq(webhooks.active, true), isNull(webhooks.archivedAt), sql`${event} = any(${webhooks.events})`));
  if (!hooks.length) return 0;
  const payload = { event, occurredAt: new Date().toISOString(), data };
  await db.insert(webhookDeliveries).values(hooks.map((h) => ({ orgId, webhookId: h.id, event, payload })));
  return hooks.length;
}
