import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { getAssetProfile, updateAsset } from "@/server/services/assets";
import { invalid } from "@/server/errors";

export const GET = api<{ id: string }>(async (_req, actor, { id }) => getAssetProfile(db, actor, id));

/** PUT replaces the asset's editable fields. Send "version" from GET to guard against lost updates. */
export const PUT = api<{ id: string }>(async (req, actor, { id }) => {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.version !== "number") throw invalid('Include "version" (from GET) in the body');
  const { version, ...rest } = body;
  return db.transaction((tx) => updateAsset(tx, actor, id, rest, { expectedVersion: version as number, source: "api", ip: ipOf(req) }));
});
