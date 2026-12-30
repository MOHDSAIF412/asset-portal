"use server";
import { revalidatePath } from "next/cache";
import { clientIp, requireActor, runTx, type ActionState } from "@/server/request";
import { countStock, receiveStock, returnFromWorkOrder, saveSparePart, setSparePartActive, takeForWorkOrder } from "@/server/services/stock";

const fields = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("$")));
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const done = (res: ActionState, id?: string, workOrderId?: string) => {
  if (res.ok) {
    revalidatePath("/spare-parts");
    if (id) revalidatePath(`/spare-parts/${id}`);
    if (workOrderId) revalidatePath(`/work-orders/${workOrderId}`);
  }
  return res;
};

export async function saveSparePartAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = str(f, "id") || null;
  const actor = await requireActor(id ? "stock:edit" : "stock:create");
  return done(await runTx(async (tx) => void (await saveSparePart(tx, actor, id, fields(f), await clientIp()))), id ?? undefined);
}
export async function setSparePartActiveAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("stock:edit");
  const id = str(f, "id");
  return done(await runTx(async (tx) => void (await setSparePartActive(tx, actor, id, str(f, "active") === "1", await clientIp()))), id);
}
export async function receiveStockAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("stock:edit");
  const id = str(f, "id");
  return done(await runTx(async (tx) => void (await receiveStock(tx, actor, id, fields(f), await clientIp()))), id);
}
export async function countStockAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("stock:edit");
  const id = str(f, "id");
  return done(await runTx(async (tx) => void (await countStock(tx, actor, id, fields(f), await clientIp()))), id);
}
export async function takePartAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:edit");
  const wo = str(f, "workOrderId");
  return done(await runTx(async (tx) => void (await takeForWorkOrder(tx, actor, wo, fields(f), await clientIp()))), str(f, "sparePartId"), wo);
}
export async function returnPartAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:edit");
  const wo = str(f, "workOrderId");
  return done(await runTx(async (tx) => void (await returnFromWorkOrder(tx, actor, wo, fields(f), await clientIp()))), str(f, "sparePartId"), wo);
}
