import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { addAssessment, listAssessments } from "@/server/services/condition";

export const GET = api<{ id: string }>(async (_req, actor, { id }) => (await listAssessments(db, actor, id)).map((r) => ({ ...r.a, recordedByName: r.by })));
export const POST = api<{ id: string }>(async (req, actor, { id }) => {
  const body = await req.json().catch(() => null);
  return db.transaction((tx) => addAssessment(tx, actor, id, body, ipOf(req)));
});
