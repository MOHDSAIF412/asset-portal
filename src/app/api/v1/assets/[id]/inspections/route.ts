import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { addInspection, listInspections } from "@/server/services/inspections";

export const GET = api<{ id: string }>(async (_req, actor, { id }) => (await listInspections(db, actor, id)).map((r) => ({ ...r.i, recordedByName: r.by })));
export const POST = api<{ id: string }>(async (req, actor, { id }) => {
  const body = await req.json().catch(() => null);
  return db.transaction((tx) => addInspection(tx, actor, id, body, ipOf(req)));
});
