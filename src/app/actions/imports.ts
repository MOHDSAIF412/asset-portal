"use server";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { clientIp, requireActor, runTx, type ActionState } from "@/server/request";
import { commitImport, discardImport, previewImport } from "@/server/services/import-export";

const MAX_BYTES = 8 * 1024 * 1024;

export async function uploadImportAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("import_export:create");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a .csv or .xlsx file" };
  if (file.size > MAX_BYTES) return { error: "File is larger than 8 MB. Split it and import in parts." };
  let id = "";
  const res = await runTx(async (tx) => {
    const batch = await previewImport(tx, actor, file.name, Buffer.from(await file.arrayBuffer()));
    id = batch.id;
  });
  if (!res.ok) return res;
  redirect(`/assets/import/${id}`);
}

export async function commitImportAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("import_export:create");
  const id = String(form.get("id"));
  const res = await runTx(async (tx) => {
    await commitImport(tx, actor, id, await clientIp());
  });
  if (!res.ok) return res;
  redirect(`/assets/import/${id}?done=1`);
}

export async function discardImportAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor("import_export:create");
  const res = await runTx(async (tx) => {
    await discardImport(tx, actor, String(form.get("id")));
  });
  if (!res.ok) return res;
  redirect("/assets/import");
}
