"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clientIp, requireActor, runTx, type ActionState } from "@/server/request";
import { addFinancialEntry, saveFinancialSettings, voidFinancialEntry } from "@/server/services/financials";
import { approvePlan, cancelPlan, completePlan, deferPlan, markOrdered, proposePlan, updatePlan } from "@/server/services/replacement";
import { approveDisposal, cancelDisposal, completeDisposal, rejectDisposal, requestDisposal } from "@/server/services/disposals";
import { uploadDocument } from "@/server/services/documents";
import { invalid } from "@/server/errors";

const fields = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("$")));
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

const assetDone = (assetId: string, res: ActionState) => {
  if (res.ok) {
    revalidatePath(`/assets/${assetId}`);
    revalidatePath("/replacement");
    revalidatePath("/disposals");
    revalidatePath("/approvals");
  }
  return res;
};

/* Ledger ----------------------------------------------------------- */

export async function addFinancialEntryAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("financials:create");
  const assetId = str(f, "assetId");
  return assetDone(assetId, await runTx(async (tx) => (await addFinancialEntry(tx, actor, assetId, fields(f), await clientIp()), { ok: true, message: "Recorded" })));
}
export async function voidFinancialEntryAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("financials:edit");
  return assetDone(str(f, "assetId"), await runTx(async (tx) => void (await voidFinancialEntry(tx, actor, str(f, "id"), str(f, "reason"), await clientIp()))));
}

/* Replacement plans ------------------------------------------------ */

export async function savePlanAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("replacement:view");
  const id = str(f, "id");
  const assetId = str(f, "assetId");
  return assetDone(
    assetId,
    await runTx(async (tx) => {
      if (id) await updatePlan(tx, actor, id, fields(f), await clientIp());
      else await proposePlan(tx, actor, assetId, fields(f), await clientIp());
      return { ok: true, message: id ? "Plan updated" : "Replacement proposed" };
    }),
  );
}
export async function approvePlanAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("replacement:approve");
  return assetDone(str(f, "assetId"), await runTx(async (tx) => void (await approvePlan(tx, actor, str(f, "id"), str(f, "reason") || null, await clientIp()))));
}
export async function orderPlanAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("replacement:edit");
  return assetDone(str(f, "assetId"), await runTx(async (tx) => void (await markOrdered(tx, actor, str(f, "id"), str(f, "reason") || null, await clientIp()))));
}
export async function deferPlanAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("replacement:edit");
  return assetDone(str(f, "assetId"), await runTx(async (tx) => (await deferPlan(tx, actor, str(f, "id"), fields(f), await clientIp()), { ok: true, message: "Deferred" })));
}
export async function completePlanAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("replacement:edit");
  return assetDone(str(f, "assetId"), await runTx(async (tx) => (await completePlan(tx, actor, str(f, "id"), fields(f), await clientIp()), { ok: true, message: "Replacement recorded" })));
}
export async function cancelPlanAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("replacement:view");
  return assetDone(str(f, "assetId"), await runTx(async (tx) => void (await cancelPlan(tx, actor, str(f, "id"), str(f, "reason"), await clientIp()))));
}

/* Disposal --------------------------------------------------------- */

const disposalDone = (id: string, assetId: string, res: ActionState) => {
  if (res.ok) revalidatePath(`/disposals/${id}`);
  return assetDone(assetId, res);
};

export async function requestDisposalAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("disposal:create");
  let id = "";
  const res = await runTx(async (tx) => {
    id = (await requestDisposal(tx, actor, str(f, "assetId"), fields(f), await clientIp())).id;
  });
  if (res.ok) redirect(`/disposals/${id}?requested=1`);
  return res;
}
export async function approveDisposalAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("disposal:approve");
  const id = str(f, "id");
  return disposalDone(id, str(f, "assetId"), await runTx(async (tx) => void (await approveDisposal(tx, actor, id, str(f, "reason") || null, await clientIp()))));
}
export async function rejectDisposalAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("disposal:approve");
  const id = str(f, "id");
  return disposalDone(id, str(f, "assetId"), await runTx(async (tx) => void (await rejectDisposal(tx, actor, id, str(f, "reason"), await clientIp()))));
}
export async function completeDisposalAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("disposal:edit");
  const id = str(f, "id");
  return disposalDone(id, str(f, "assetId"), await runTx(async (tx) => (await completeDisposal(tx, actor, id, fields(f), await clientIp()), { ok: true, message: "Disposal completed" })));
}
export async function cancelDisposalAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("disposal:view");
  const id = str(f, "id");
  return disposalDone(id, str(f, "assetId"), await runTx(async (tx) => void (await cancelDisposal(tx, actor, id, str(f, "reason"), await clientIp()))));
}
export async function uploadDisposalFilesAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("documents:create");
  const id = str(f, "disposalId");
  return disposalDone(
    id,
    str(f, "assetId"),
    await runTx(async (tx) => {
      const files = f.getAll("file").filter((x): x is File => typeof x === "object" && x !== null && "arrayBuffer" in x && x.size > 0);
      if (!files.length) throw invalid("Choose a file", { file: ["Choose a file"] });
      if (files.length > 10) throw invalid("Upload up to 10 files at a time", { file: ["Up to 10 files at a time"] });
      if (files.reduce((n, x) => n + x.size, 0) > 50 * 1024 * 1024) throw invalid("Upload up to 50 MB at a time", { file: ["Up to 50 MB at a time"] });
      const ip = await clientIp();
      for (const file of files)
        await uploadDocument(tx, actor, str(f, "assetId"), { kind: str(f, "kind") || "disposal_certificate", title: "", disposalId: id }, { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }, ip);
      return { ok: true, message: files.length === 1 ? "Uploaded" : `Uploaded ${files.length} files` };
    }),
  );
}

/* Settings --------------------------------------------------------- */

export async function saveFinancialSettingsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("settings:manage");
  const res = await runTx(async (tx) => (await saveFinancialSettings(tx, actor, fields(f), await clientIp()), { ok: true, message: "Saved" }));
  if (res.ok) {
    revalidatePath("/admin/financials");
    revalidatePath("/replacement");
  }
  return res;
}
