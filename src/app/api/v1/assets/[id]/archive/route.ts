import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { archiveAsset, restoreAsset } from "@/server/services/assets";

/** POST {reason} archives; DELETE restores. Records are never hard-deleted. */
export const POST = api<{ id: string }>(async (req, actor, { id }) => {
  const body = (await req.json().catch(() => ({}))) as { reason?: string };
  return db.transaction((tx) => archiveAsset(tx, actor, id, body.reason ?? "", ipOf(req)));
});
export const DELETE = api<{ id: string }>(async (req, actor, { id }) => db.transaction((tx) => restoreAsset(tx, actor, id, ipOf(req))));
