import { z } from "zod";
import type { DbOrTx } from "@/server/db";
import type { Actor } from "@/server/actor";
import { invalid } from "@/server/errors";
import { keys, WORK_PRIORITY } from "@/lib/domain";
import { todayIso } from "@/lib/dates";
import { zodFieldErrors } from "@/server/validation/asset";
import { uploadDocument } from "./documents";
import { raiseWorkOrder } from "./work-orders";

const faultSchema = z.object({
  assetId: z.uuid({ error: "Choose the asset" }),
  title: z.string().trim().min(3, "Say what is wrong in a few words").max(200),
  problem: z.string().trim().max(4000).optional(),
  priority: z.enum(keys(WORK_PRIORITY), { error: "Choose how urgent it is" }),
  running: z.enum(["yes", "no"], { error: "Say whether it still works" }),
});

/**
 * A fault reported from a scanned label: an ordinary work order from the few things someone standing at
 * the equipment knows. Equipment that stopped is a breakdown and goes out of service; anything else is reactive work.
 */
export async function reportFault(db: DbOrTx, actor: Actor, input: unknown, photos: { name: string; bytes: Buffer }[], ip?: string | null) {
  const p = faultSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const { running, ...d } = p.data;
  const stopped = running === "no";
  const wo = await raiseWorkOrder(
    db,
    actor,
    { ...d, workType: stopped ? "breakdown" : "reactive", reportedOn: todayIso(), reportedBy: actor.fullName, contractorId: actor.contractorId, setStatus: stopped ? "out_of_service" : "" },
    ip,
  );
  for (const f of photos) await uploadDocument(db, actor, d.assetId, { kind: "before_photo", title: "", workOrderId: wo.id }, f, ip);
  return wo;
}
