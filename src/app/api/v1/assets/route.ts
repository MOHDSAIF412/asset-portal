import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { createAsset, listAssets, parseListQuery } from "@/server/services/assets";

/** GET /api/v1/assets?q=&locationId=&categoryId=&operationalStatus=&...&page=&pageSize= */
export const GET = api(async (req, actor) => listAssets(db, actor, parseListQuery(Object.fromEntries(req.nextUrl.searchParams.entries()))));

/** POST /api/v1/assets  body: asset fields (JSON). ?allowDuplicates=true to confirm a flagged duplicate. */
export const POST = api(async (req, actor) => {
  const body = await req.json().catch(() => null);
  return db.transaction((tx) => createAsset(tx, actor, body, { allowDuplicates: req.nextUrl.searchParams.get("allowDuplicates") === "true", source: "api", ip: ipOf(req) }));
});
