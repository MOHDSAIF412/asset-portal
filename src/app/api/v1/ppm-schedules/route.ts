import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { listSchedules } from "@/server/services/ppm";

/** GET /api/v1/ppm-schedules?due=overdue|30|90|all|paused&assetId=&q= */
export const GET = api(async (req, actor) => listSchedules(db, actor, Object.fromEntries(req.nextUrl.searchParams.entries())));
