import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { capexForecast, listPlans } from "@/server/services/replacement";

/** GET /api/v1/replacement-plans?status=open|all|proposed|approved|ordered|deferred|completed|cancelled&year=&q=&assetId=
 *  Adds the 10-year capex forecast when ?forecast=1. */
export const GET = api(async (req, actor) => {
  const p = Object.fromEntries(req.nextUrl.searchParams.entries());
  const plans = await listPlans(db, actor, p);
  return p.forecast === "1" ? { plans, forecast: await capexForecast(db, actor) } : plans;
});
