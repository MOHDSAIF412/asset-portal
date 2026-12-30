import { asc, eq, inArray, sql } from "drizzle-orm";
import { spareParts, stockMovements } from "@/db/schema";
import type { DbOrTx } from "@/server/db";

export type StockUsed = { workOrderId: string; partId: string; code: string; name: string; unit: string; used: number };

/**
 * What each work order took from stock, less what came back. No permission check: callers have already
 * established that the actor may see these work orders.
 */
export async function stockUsedOn(db: DbOrTx, workOrderIds: string[]): Promise<StockUsed[]> {
  if (!workOrderIds.length) return [];
  const net = sql<number>`-sum(${stockMovements.quantity})`.mapWith(Number);
  return db
    .select({ workOrderId: sql<string>`${stockMovements.workOrderId}`, partId: spareParts.id, code: spareParts.code, name: spareParts.name, unit: spareParts.unit, used: net })
    .from(stockMovements)
    .innerJoin(spareParts, eq(spareParts.id, stockMovements.sparePartId))
    .where(inArray(stockMovements.workOrderId, workOrderIds))
    .groupBy(stockMovements.workOrderId, spareParts.id)
    .having(sql`sum(${stockMovements.quantity}) < 0`)
    .orderBy(asc(spareParts.name));
}
