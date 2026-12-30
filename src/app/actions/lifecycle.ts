"use server";
import { revalidatePath } from "next/cache";
import { clientIp, requireActor, runTx, type ActionState } from "@/server/request";
import { addAssessment, voidAssessment } from "@/server/services/condition";
import { addInspection, voidInspection } from "@/server/services/inspections";
import { addPartRecord, voidPartRecord } from "@/server/services/parts";
import { archiveDocument, uploadDocument } from "@/server/services/documents";
import { addClaim, addWarranty, archiveWarranty, updateClaim, updateWarranty } from "@/server/services/warranties";
import { resetEngineSettings, saveEngineSettings } from "@/server/services/lifecycle";
import { invalid } from "@/server/errors";

const fields = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("$")));
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const done = (assetId: string, res: ActionState) => {
  if (res.ok) revalidatePath(`/assets/${assetId}`);
  return res;
};

export async function addAssessmentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("condition:create");
  const id = str(f, "assetId");
  return done(id, await runTx(async (tx) => (await addAssessment(tx, actor, id, fields(f), await clientIp()), { ok: true, message: "Assessment recorded" })));
}
export async function voidAssessmentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("condition:edit");
  return done(str(f, "assetId"), await runTx(async (tx) => void (await voidAssessment(tx, actor, str(f, "id"), str(f, "reason"), await clientIp()))));
}

export async function addInspectionAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("inspections:create");
  const id = str(f, "assetId");
  return done(id, await runTx(async (tx) => (await addInspection(tx, actor, id, fields(f), await clientIp()), { ok: true, message: "Inspection recorded" })));
}
export async function voidInspectionAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("inspections:edit");
  return done(str(f, "assetId"), await runTx(async (tx) => void (await voidInspection(tx, actor, str(f, "id"), str(f, "reason"), await clientIp()))));
}

export async function uploadDocumentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("documents:create");
  const id = str(f, "assetId");
  return done(
    id,
    await runTx(async (tx) => {
      const files = f.getAll("file").filter((x): x is File => typeof x === "object" && x !== null && "arrayBuffer" in x && x.size > 0);
      if (!files.length) throw invalid("Choose a file", { file: ["Choose a file"] });
      if (files.length > 10) throw invalid("Upload up to 10 files at a time", { file: ["Up to 10 files at a time"] });
      if (files.reduce((n, x) => n + x.size, 0) > 50 * 1024 * 1024) throw invalid("Upload up to 50 MB at a time", { file: ["Up to 50 MB at a time"] });
      const ip = await clientIp();
      // Several photos at once share the type; each keeps its own name as title unless one title is given for a single file.
      for (const file of files) {
        await uploadDocument(tx, actor, id, { ...fields(f), title: files.length === 1 ? str(f, "title") : "" }, { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }, ip);
      }
      return { ok: true, message: files.length === 1 ? "Uploaded" : `Uploaded ${files.length} files` };
    }),
  );
}
export async function archiveDocumentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("documents:delete");
  return done(str(f, "assetId"), await runTx(async (tx) => void (await archiveDocument(tx, actor, str(f, "id"), await clientIp()))));
}

export async function saveWarrantyAction(_: ActionState, f: FormData): Promise<ActionState> {
  const wid = str(f, "id");
  const actor = await requireActor(wid ? "warranty:edit" : "warranty:create");
  const id = str(f, "assetId");
  return done(
    id,
    await runTx(async (tx) => {
      if (wid) await updateWarranty(tx, actor, wid, fields(f), await clientIp());
      else await addWarranty(tx, actor, id, fields(f), await clientIp());
      return { ok: true, message: "Warranty saved" };
    }),
  );
}
export async function archiveWarrantyAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("warranty:delete");
  return done(str(f, "assetId"), await runTx(async (tx) => void (await archiveWarranty(tx, actor, str(f, "id"), await clientIp()))));
}
export async function addClaimAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("warranty:create");
  return done(str(f, "assetId"), await runTx(async (tx) => (await addClaim(tx, actor, str(f, "warrantyId"), fields(f), await clientIp()), { ok: true, message: "Claim raised" })));
}
export async function updateClaimAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("warranty:edit");
  return done(str(f, "assetId"), await runTx(async (tx) => (await updateClaim(tx, actor, str(f, "id"), fields(f), await clientIp()), { ok: true, message: "Claim updated" })));
}

export async function saveEngineSettingsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("settings:manage");
  const g = (k: string) => str(f, k);
  const input = {
    thresholds: Object.fromEntries(["planLifePct", "replaceCost12Pct", "planCost36Pct", "planBreakdowns12", "overhaulLifePct", "staleConditionDays", "warrantyWarnDays", "trendPlanMonths"].map((k) => [k, g(`thresholds.${k}`)])),
    weights: Object.fromEntries(["condition", "life", "ppm", "reliability"].map((k) => [k, g(`weights.${k}`)])),
    environmentFactors: Object.fromEntries(["indoor", "outdoor", "harsh"].map((k) => [k, g(`environmentFactors.${k}`)])),
    criticalityFactors: Object.fromEntries(["critical", "high", "medium", "low"].map((k) => [k, g(`criticalityFactors.${k}`)])),
  };
  const res = await runTx(async (tx) => {
    const n = f.get("reset") ? await resetEngineSettings(tx, actor, await clientIp()) : await saveEngineSettings(tx, actor, input, await clientIp());
    return { ok: true, message: `Saved. ${n} asset(s) re-scored.` };
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

export async function addPartRecordAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("condition:create");
  const id = str(f, "assetId");
  return done(id, await runTx(async (tx) => (await addPartRecord(tx, actor, id, fields(f), await clientIp()), { ok: true, message: "Recorded" })));
}
export async function voidPartRecordAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("condition:edit");
  return done(str(f, "assetId"), await runTx(async (tx) => void (await voidPartRecord(tx, actor, str(f, "id"), str(f, "reason"), await clientIp()))));
}
