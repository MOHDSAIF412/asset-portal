import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { assetDisposals, assets, lifecycleEvents, replacementPlans, users, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, can, scopeFilter } from "@/server/actor";
import { pathLabels } from "./locations";
import { getMaintenanceSettings } from "./work-orders";

const completer = alias(users, "completer");
const recorder = alias(users, "recorder");
const proposer = alias(users, "proposer");

export const canSeeApprovals = (actor: Actor) => !actor.contractorId && (can(actor, "maintenance:approve") || can(actor, "lifecycle:approve") || can(actor, "replacement:approve") || can(actor, "disposal:approve"));

/** Everything waiting on the actor's sign-off, in their scope. */
export async function approvalInbox(db: DbOrTx, actor: Actor) {
  if (!canSeeApprovals(actor)) return { workOrders: [], events: [], plans: [], disposals: [], total: 0 };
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
  const plans = can(actor, "replacement:approve")
    ? await db
        .select({ p: replacementPlans, assetCode: assets.assetCode, assetName: assets.name, locationPath: assets.locationPath, byName: proposer.fullName })
        .from(replacementPlans)
        .innerJoin(assets, eq(assets.id, replacementPlans.assetId))
        .leftJoin(proposer, eq(proposer.id, replacementPlans.proposedBy))
        .where(and(eq(replacementPlans.orgId, actor.orgId), inArray(replacementPlans.status, ["proposed", "deferred"]), scopeFilter(actor, assets.locationPath)))
        .orderBy(asc(replacementPlans.plannedYear))
    : [];
  const disposals = can(actor, "disposal:approve")
    ? await db
        .select({ d: assetDisposals, assetCode: assets.assetCode, assetName: assets.name, locationPath: assets.locationPath, byName: proposer.fullName })
        .from(assetDisposals)
        .innerJoin(assets, eq(assets.id, assetDisposals.assetId))
        .leftJoin(proposer, eq(proposer.id, assetDisposals.requestedBy))
        .where(and(eq(assetDisposals.orgId, actor.orgId), eq(assetDisposals.status, "requested"), scopeFilter(actor, assets.locationPath)))
        .orderBy(asc(assetDisposals.createdAt))
    : [];
  const labels = await pathLabels(db, [...wos.map((w) => w.locationPath), ...events.map((e) => e.locationPath), ...plans.map((p) => p.locationPath), ...disposals.map((d) => d.locationPath)]);
  return {
    workOrders: wos.map(({ locationPath, ...w }) => ({ ...w, locationLabel: labels.get(locationPath) ?? "", own: w.wo.completedBy === actor.userId && !settings.selfVerify })),
    events: events.map(({ locationPath, ...e }) => ({ ...e, locationLabel: labels.get(locationPath) ?? "", own: e.e.recordedBy === actor.userId })),
    plans: plans.map(({ locationPath, ...p }) => ({ ...p, locationLabel: labels.get(locationPath) ?? "", own: p.p.proposedBy === actor.userId })),
    disposals: disposals.map(({ locationPath, ...d }) => ({ ...d, locationLabel: labels.get(locationPath) ?? "", own: d.d.requestedBy === actor.userId })),
    total:
      wos.filter((w) => !(w.wo.completedBy === actor.userId && !settings.selfVerify)).length +
      events.filter((e) => e.e.recordedBy !== actor.userId).length +
      plans.filter((p) => p.p.proposedBy !== actor.userId).length +
      disposals.filter((d) => d.d.requestedBy !== actor.userId).length,
  };
}
