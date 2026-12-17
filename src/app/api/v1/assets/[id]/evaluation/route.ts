import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { assertCan } from "@/server/actor";
import { getAssetRow } from "@/server/services/assets";
import { getEvaluation } from "@/server/services/lifecycle";

/** Health score, stage, recommendation, reasons and flags for one asset. */
export const GET = api<{ id: string }>(async (_req, actor, { id }) => {
  assertCan(actor, "lifecycle:view");
  await getAssetRow(db, actor, id);
  return getEvaluation(db, id);
});
