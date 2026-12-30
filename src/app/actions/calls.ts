"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/server/db";
import { clientIp, requireActor, runAction, runTx, type ActionState } from "@/server/request";
import { recordCall, setCallPlace, setNoAsset, syncCafmNow } from "@/server/services/cafm-calls";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const done = (res: ActionState) => {
  if (res.ok) revalidatePath("/calls", "layout");
  return res;
};

export async function syncCafmAction(): Promise<ActionState> {
  const actor = await requireActor("maintenance:edit");
  return done(
    await runAction(async () => {
      const r = await syncCafmNow(db, actor, await clientIp());
      const skipped = r.unreadable ? ` ${r.unreadable} could not be read.` : "";
      return { ok: true, message: `${r.reactive.toLocaleString()} reactive calls read.${skipped}` };
    }),
  );
}
export async function recordCallAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("service_records:create");
  const assetId = str(f, "assetId");
  const res = done(await runTx(async (tx) => void (await recordCall(tx, actor, str(f, "id"), { assetId, stopped: f.get("stopped") }, await clientIp()))));
  if (res.ok) revalidatePath(`/assets/${assetId}`);
  return res;
}
export async function noAssetAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("service_records:create");
  return done(await runTx(async (tx) => void (await setNoAsset(tx, actor, str(f, "id"), str(f, "noAsset") === "1", await clientIp()))));
}
export async function callPlaceAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("locations:edit");
  return done(await runTx(async (tx) => void (await setCallPlace(tx, actor, str(f, "id"), str(f, "locationId"), await clientIp()))));
}
