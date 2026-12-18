import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { listWorkOrders, parseWoQuery, raiseWorkOrder } from "@/server/services/work-orders";
import { ensurePpmGenerated } from "@/server/services/ppm";

/** GET /api/v1/work-orders?status=active|all|open|...&workType=&priority=&contractorId=&assetId=&mine=1&overdue=1&q=&page=&pageSize= */
export const GET = api(async (req, actor) => {
  await db.transaction((tx) => ensurePpmGenerated(tx, actor.orgId));
  return listWorkOrders(db, actor, parseWoQuery(Object.fromEntries(req.nextUrl.searchParams.entries())));
});

/** POST /api/v1/work-orders  body: { assetId, workType, priority, title, reportedOn (YYYY-MM-DD), problem?, reportedBy?, scheduledFor?, dueBy?, contractorId?, assigneeId?, setStatus? } */
export const POST = api(async (req, actor) => {
  const body = await req.json().catch(() => null);
  return db.transaction((tx) => raiseWorkOrder(tx, actor, body, ipOf(req)));
});
