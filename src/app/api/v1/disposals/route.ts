import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { listDisposals } from "@/server/services/disposals";

/** GET /api/v1/disposals?status=open|all|requested|approved|completed|rejected|cancelled&q=&assetId= */
export const GET = api(async (req, actor) => listDisposals(db, actor, Object.fromEntries(req.nextUrl.searchParams.entries())));
