import { and, asc, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { assets, lifecycleEvents, users, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, can, scopeFilter } from "@/server/actor";
import { pathLabels } from "./locations";
import { getMaintenanceSettings } from "./work-orders";

const completer = alias(users, "completer");
const recorder = alias(users, "recorder");

export const canSeeApprovals = (actor: Actor) => !actor.contractorId && (can(actor, "maintenance:approve") || can(actor, "lifecycle:approve"));

/** Everything waiting on the actor's sign-off, in their scope. */
export async function approvalInbox(db: DbOrTx, actor: Actor) {
  if (!canSeeApprovals(actor)) return { workOrders: [], events: [], total: 0 };
  const settings = await getMaintenanceSettings(db, actor.orgId);
  const wos = can(actor, "maintenance:approve")
    ? await db
        .select({ wo: workOrders, assetCode: assets.assetCode, assetName: assets.name, locationPath: assets.locationPath, completedByName: completer.fullName })
        .from(workOrders)
        .innerJoin(assets, eq(assets.id, workOrders.assetId))
        .leftJoin(completer, eq(completer.id, workOrders.completedBy))
        .where(and(eq(workOrders.orgId, actor.orgId), eq(workOrders.status, "completed"), scopeFilter(actor, assets.locationPath)))
        .orderBy(asc(workOrders.completedOn))
    : [];
  const events = can(actor, "lifecycle:approve")
    ? await db
        .select({ e: lifecycleEvents, assetCode: assets.assetCode, assetName: assets.name, locationPath: assets.locationPath, recordedByName: recorder.fullName })
        .from(lifecycleEvents)
        .innerJoin(assets, eq(assets.id, lifecycleEvents.assetId))
        .leftJoin(recorder, eq(recorder.id, lifecycleEvents.recordedBy))
        .where(and(eq(assets.orgId, actor.orgId), eq(lifecycleEvents.approvalRequired, true), isNull(lifecycleEvents.approvedAt), scopeFilter(actor, assets.locationPath)))
        .orderBy(asc(lifecycleEvents.createdAt))
    : [];
  const labels = await pathLabels(db, [...wos.map((w) => w.locationPath), ...events.map((e) => e.locationPath)]);
  return {
    workOrders: wos.map(({ locationPath, ...w }) => ({ ...w, locationLabel: labels.get(locationPath) ?? "", own: w.wo.completedBy === actor.userId && !settings.selfVerify })),
    events: events.map(({ locationPath, ...e }) => ({ ...e, locationLabel: labels.get(locationPath) ?? "", own: e.e.recordedBy === actor.userId })),
    total: wos.filter((w) => !(w.wo.completedBy === actor.userId && !settings.selfVerify)).length + events.filter((e) => e.e.recordedBy !== actor.userId).length,
  };
}
