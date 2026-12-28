import { and, eq, isNull, sql } from "drizzle-orm";
import { assetCategories, assets } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, scopeFilter } from "@/server/actor";
import { pathLabels } from "./locations";

/** Phase 1 dashboard: counts straight from the register. Every figure links to a filtered register view. */
export async function registerSummary(db: DbOrTx, actor: Actor) {
  assertCan(actor, "dashboard:view");
  const where = and(eq(assets.orgId, actor.orgId), isNull(assets.archivedAt), scopeFilter(actor, assets.locationPath));
  const group = async (col: typeof assets.operationalStatus | typeof assets.condition | typeof assets.criticality | typeof assets.maintenanceClass | typeof assets.lifecycleStage) =>
    db
      .select({ k: col, n: sql<number>`count(*)::int` })
      .from(assets)
      .where(where)
      .groupBy(col);
  const [[totals], byStatus, byCondition, byCriticality, byClass, byStage, byCategory, bySite, matrix] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        noLife: sql<number>`count(*) filter (where ${assets.usefulLifeYears} is null)::int`,
        noDates: sql<number>`count(*) filter (where coalesce(${assets.commissioningDate}, ${assets.inServiceDate}, ${assets.installationDate}, ${assets.acquisitionDate}) is null)::int`,
        noSerial: sql<number>`count(*) filter (where ${assets.maintenanceClass} = 'maintainable' and ${assets.serialNumber} is null)::int`,
        noMake: sql<number>`count(*) filter (where ${assets.manufacturer} is null)::int`,
        criticalEquip: sql<number>`count(*) filter (where ${assets.isCriticalEquipment})::int`,
        warrantyExpired: sql<number>`count(*) filter (where ${assets.warrantyExpiryDate} < current_date)::int`,
        warrantyExpiring: sql<number>`count(*) filter (where ${assets.warrantyExpiryDate} between current_date and current_date + 90)::int`,
      })
      .from(assets)
      .where(where),
    group(assets.operationalStatus),
    group(assets.condition),
    group(assets.criticality),
    group(assets.maintenanceClass),
    group(assets.lifecycleStage),
    db
      .select({ id: assetCategories.id, name: assetCategories.name, n: sql<number>`count(*)::int` })
      .from(assets)
      .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
      .where(where)
      .groupBy(assetCategories.id, assetCategories.name)
      .orderBy(sql`count(*) desc`)
      .limit(12),
    // Group by the third path segment (Site level under the default hierarchy); falls back gracefully if shallower.
    db
      .select({ prefix: sql<string>`substring(${assets.locationPath} from '^(/[^/]+/(?:[^/]+/)?(?:[^/]+/)?)')`, n: sql<number>`count(*)::int` })
      .from(assets)
      .where(where)
      .groupBy(sql`1`)
      .orderBy(sql`2 desc`)
      .limit(12),
    // Condition against criticality: which assets in poor shape are also the ones the site can't lose.
    db
      .select({ condition: assets.condition, criticality: assets.criticality, n: sql<number>`count(*)::int` })
      .from(assets)
      .where(where)
      .groupBy(assets.condition, assets.criticality),
  ]);
  const labels = await pathLabels(db, bySite.map((s) => s.prefix));
  const toMap = (rows: { k: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r.k, r.n]));
  return {
    totals,
    byStatus: toMap(byStatus),
    byCondition: toMap(byCondition),
    byCriticality: toMap(byCriticality),
    byClass: toMap(byClass),
    byStage: toMap(byStage),
    byCategory,
    matrix,
    bySite: bySite.map((s) => ({ locationId: s.prefix.split("/").filter(Boolean).pop()!, label: labels.get(s.prefix) ?? "", n: s.n })),
  };
}
