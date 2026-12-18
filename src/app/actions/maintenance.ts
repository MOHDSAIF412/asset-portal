"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clientIp, requireActor, runTx, type ActionState } from "@/server/request";
import {
  addWorkOrderNote,
  assignWorkOrder,
  cancelWorkOrder,
  completeWorkOrder,
  holdWorkOrder,
  raiseWorkOrder,
  recordPastService,
  rejectWorkOrder,
  saveMaintenanceSettings,
  startWorkOrder,
  verifyWorkOrder,
} from "@/server/services/work-orders";
import { archiveSchedule, createSchedule, setScheduleActive, updateSchedule } from "@/server/services/ppm";
import { saveContractor, setContractorActive } from "@/server/services/contractors";
import { markRead } from "@/server/services/notifications";
import { uploadDocument } from "@/server/services/documents";
import { db } from "@/server/db";
import { invalid } from "@/server/errors";

const fields = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("$")));
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const woDone = (id: string, res: ActionState) => {
  if (res.ok) {
    revalidatePath(`/work-orders/${id}`);
    revalidatePath("/work-orders");
  }
  return res;
};

export async function raiseWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:create");
  let id = "";
  const res = await runTx(async (tx) => {
    id = (await raiseWorkOrder(tx, actor, fields(f), await clientIp())).id;
  });
  if (res.ok) redirect(`/work-orders/${id}?raised=1`);
  return res;
}

export async function assignWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:edit");
  const id = str(f, "id");
  return woDone(id, await runTx(async (tx) => (await assignWorkOrder(tx, actor, id, fields(f), await clientIp()), { ok: true, message: "Assignment saved" })));
}
export async function startWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:edit");
  const id = str(f, "id");
  return woDone(id, await runTx(async (tx) => void (await startWorkOrder(tx, actor, id, { attendedOn: str(f, "attendedOn") || null }, await clientIp()))));
}
export async function holdWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:edit");
  const id = str(f, "id");
  return woDone(id, await runTx(async (tx) => void (await holdWorkOrder(tx, actor, id, str(f, "reason"), await clientIp()))));
}
export async function completeWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:edit");
  const id = str(f, "id");
  return woDone(id, await runTx(async (tx) => (await completeWorkOrder(tx, actor, id, fields(f), await clientIp()), { ok: true, message: "Completed. It now waits for verification." })));
}
export async function verifyWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:approve");
  const id = str(f, "id");
  const res = woDone(id, await runTx(async (tx) => void (await verifyWorkOrder(tx, actor, id, str(f, "notes") || null, await clientIp()))));
  if (res.ok) revalidatePath("/approvals");
  return res;
}
export async function rejectWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:approve");
  const id = str(f, "id");
  const res = woDone(id, await runTx(async (tx) => void (await rejectWorkOrder(tx, actor, id, str(f, "reason"), await clientIp()))));
  if (res.ok) revalidatePath("/approvals");
  return res;
}
export async function cancelWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:edit");
  const id = str(f, "id");
  return woDone(id, await runTx(async (tx) => void (await cancelWorkOrder(tx, actor, id, str(f, "reason"), await clientIp()))));
}
export async function noteWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:view");
  const id = str(f, "id");
  return woDone(id, await runTx(async (tx) => (await addWorkOrderNote(tx, actor, id, str(f, "note"), await clientIp()), { ok: true, message: "Note added" })));
}

/** Before/after photos and reports attached to a work order (stored as asset documents, linked to the order). */
export async function uploadWorkOrderFilesAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("documents:create");
  const id = str(f, "workOrderId");
  return woDone(
    id,
    await runTx(async (tx) => {
      const files = f.getAll("file").filter((x): x is File => typeof x === "object" && x !== null && "arrayBuffer" in x && x.size > 0);
      if (!files.length) throw invalid("Choose a file", { file: ["Choose a file"] });
      if (files.length > 10) throw invalid("Upload up to 10 files at a time", { file: ["Up to 10 files at a time"] });
      if (files.reduce((n, x) => n + x.size, 0) > 50 * 1024 * 1024) throw invalid("Upload up to 50 MB at a time", { file: ["Up to 50 MB at a time"] });
      const ip = await clientIp();
      for (const file of files) {
        await uploadDocument(tx, actor, str(f, "assetId"), { kind: str(f, "kind"), title: "", workOrderId: id }, { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }, ip);
      }
      return { ok: true, message: files.length === 1 ? "Uploaded" : `Uploaded ${files.length} files` };
    }),
  );
}

export async function recordPastServiceAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("service_records:create");
  const assetId = str(f, "assetId");
  const res = await runTx(async (tx) => {
    const wo = await recordPastService(tx, actor, fields(f), await clientIp());
    return { ok: true, message: `Recorded as ${wo.woNumber}` };
  });
  if (res.ok) revalidatePath(`/assets/${assetId}`);
  return res;
}

/* PPM schedules ---------------------------------------------------- */

const assetDone = (assetId: string, res: ActionState) => {
  if (res.ok) {
    revalidatePath(`/assets/${assetId}`);
    revalidatePath("/ppm");
  }
  return res;
};
export async function saveScheduleAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = str(f, "id");
  const actor = await requireActor(id ? "ppm:edit" : "ppm:create");
  const assetId = str(f, "assetId");
  return assetDone(
    assetId,
    await runTx(async (tx) => {
      if (id) await updateSchedule(tx, actor, id, fields(f), await clientIp());
      else await createSchedule(tx, actor, assetId, fields(f), await clientIp());
      return { ok: true, message: "Schedule saved" };
    }),
  );
}
export async function pauseScheduleAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("ppm:edit");
  return assetDone(str(f, "assetId"), await runTx(async (tx) => void (await setScheduleActive(tx, actor, str(f, "id"), false, str(f, "reason"), await clientIp()))));
}
export async function resumeScheduleAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("ppm:edit");
  return assetDone(str(f, "assetId"), await runTx(async (tx) => void (await setScheduleActive(tx, actor, str(f, "id"), true, null, await clientIp()))));
}
export async function archiveScheduleAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("ppm:edit");
  return assetDone(str(f, "assetId"), await runTx(async (tx) => void (await archiveSchedule(tx, actor, str(f, "id"), str(f, "reason"), await clientIp()))));
}

/* Contractors ------------------------------------------------------ */

export async function saveContractorAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = str(f, "id") || null;
  const actor = await requireActor(id ? "contractors:edit" : "contractors:create");
  let newId = "";
  const res = await runTx(async (tx) => {
    const c = await saveContractor(tx, actor, id, { ...fields(f), locationIds: f.getAll("locationIds").map(String) }, await clientIp());
    newId = c.id;
    return { ok: true, message: "Contractor saved" };
  });
  if (res.ok) {
    revalidatePath("/contractors");
    if (!id) redirect(`/contractors/${newId}`);
    revalidatePath(`/contractors/${id}`);
  }
  return res;
}
export async function setContractorActiveAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("contractors:edit");
  const id = str(f, "id");
  const res = await runTx(async (tx) => void (await setContractorActive(tx, actor, id, str(f, "active") === "1", await clientIp())));
  if (res.ok) revalidatePath(`/contractors/${id}`);
  return res;
}

/* Settings, approvals, notifications ------------------------------- */

export async function saveMaintenanceSettingsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("settings:manage");
  return runTx(async (tx) => {
    await saveMaintenanceSettings(tx, actor, { selfVerify: f.get("selfVerify") === "on", ppmLeadDays: str(f, "ppmLeadDays") }, await clientIp());
    return { ok: true, message: "Saved" };
  });
}

export async function markReadAction(f: FormData) {
  const actor = await requireActor();
  await markRead(db, actor, str(f, "id") || undefined);
  revalidatePath("/notifications");
  const link = str(f, "link");
  if (link.startsWith("/")) redirect(link);
}
