"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { assets } from "@/db/schema";
import { clientIp, requireActor, runTx, type ActionState } from "@/server/request";
import { addLifecycleEvent, approveLifecycleEvent, archiveAsset, createAsset, restoreAsset, updateAsset } from "@/server/services/assets";
import { invalid } from "@/server/errors";

const BOOL_FIELDS = ["isCriticalEquipment", "ppmRequired"];

/** FormData → plain payload. Custom fields arrive as "cf.<key>". */
function formToPayload(form: FormData) {
  const out: Record<string, unknown> = {};
  const custom: Record<string, string> = {};
  for (const [k, v] of form.entries()) {
    if (typeof v !== "string" || k.startsWith("$") || k.startsWith("_")) continue;
    if (k.startsWith("cf.")) custom[k.slice(3)] = v;
    else out[k] = v;
  }
  for (const b of BOOL_FIELDS) out[b] = form.get(b) === "on" || form.get(b) === "true";
  out.customFields = custom;
  return out;
}

export async function saveAssetAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = String(form.get("_id") ?? "") || null;
  const actor = await requireActor(id ? "assets:edit" : "assets:create");
  const ip = await clientIp();
  let savedId = id;
  const res = await runTx(async (tx) => {
    const payload = formToPayload(form);
    const parentCode = String(payload.parentAssetCode ?? "").trim();
    delete payload.parentAssetCode;
    if (parentCode) {
      const [p] = await tx.select({ id: assets.id }).from(assets).where(and(eq(assets.orgId, actor.orgId), eq(assets.assetCode, parentCode.toUpperCase())));
      if (!p) throw invalid("Parent asset not found", { parentAssetCode: [`No asset with code ${parentCode}`] });
      payload.parentAssetId = p.id;
    }
    const allowDuplicates = form.get("_allowDuplicates") === "on";
    if (id) {
      await updateAsset(tx, actor, id, payload, { expectedVersion: Number(form.get("_version")), allowDuplicates, ip });
    } else {
      const a = await createAsset(tx, actor, payload, { allowDuplicates, ip });
      savedId = a.id;
    }
  });
  if (!res.ok) return { ...res, data: { duplicate: Boolean(res.error?.startsWith("Possible duplicate")) } };
  revalidatePath("/assets");
  redirect(`/assets/${savedId}?saved=1`);
}

export async function archiveAssetAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("assets:delete");
  const id = String(form.get("id"));
  const res = await runTx(async (tx) => {
    await archiveAsset(tx, actor, id, String(form.get("reason") ?? ""), await clientIp());
  });
  if (res.ok) revalidatePath(`/assets/${id}`);
  return res;
}

export async function restoreAssetAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("assets:delete");
  const id = String(form.get("id"));
  const res = await runTx(async (tx) => {
    await restoreAsset(tx, actor, id, await clientIp());
  });
  if (res.ok) revalidatePath(`/assets/${id}`);
  return res;
}

export async function addEventAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("lifecycle:create");
  const id = String(form.get("assetId"));
  const res = await runTx(async (tx) => {
    await addLifecycleEvent(tx, actor, id, Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")), await clientIp());
    return { ok: true, message: "Event recorded" };
  });
  if (res.ok) revalidatePath(`/assets/${id}`);
  return res;
}

export async function approveEventAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("lifecycle:approve");
  const res = await runTx(async (tx) => {
    await approveLifecycleEvent(tx, actor, String(form.get("eventId")), await clientIp());
  });
  if (res.ok) {
    revalidatePath(`/assets/${String(form.get("assetId"))}`);
    revalidatePath("/approvals");
  }
  return res;
}
