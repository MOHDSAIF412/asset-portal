import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { addLifecycleEvent, getAssetProfile } from "@/server/services/assets";

export const GET = api<{ id: string }>(async (_req, actor, { id }) => (await getAssetProfile(db, actor, id)).events);
export const POST = api<{ id: string }>(async (req, actor, { id }) => {
  const body = await req.json().catch(() => null);
  return db.transaction((tx) => addLifecycleEvent(tx, actor, id, body, ipOf(req)));
});
