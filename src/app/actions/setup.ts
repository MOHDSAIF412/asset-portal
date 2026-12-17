"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/server/db";
import { requireActor, runTx, type ActionState } from "@/server/request";
import { addLevel, createNode, updateLevel, updateNode } from "@/server/services/locations";
import { saveCategory, saveDiscipline, saveField } from "@/server/services/categories";
import { importLocations } from "@/server/services/location-import";

const s = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
};
const num = (f: FormData, k: string) => (s(f, k) == null ? null : Number(s(f, k)));
const on = (f: FormData, k: string) => f.get(k) === "on";

export async function saveLevelAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("locations:manage");
  const res = await runTx(async (tx) => {
    const data = { name: s(f, "name") ?? "", allowAssets: on(f, "allowAssets"), active: s(f, "id") ? on(f, "active") : true };
    if (s(f, "id")) await updateLevel(tx, actor, s(f, "id")!, data);
    else await addLevel(tx, actor, data);
    return { ok: true, message: "Saved" };
  });
  revalidatePath("/locations");
  return res;
}

export async function saveNodeAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = s(f, "id");
  const actor = await requireActor(id ? "locations:edit" : "locations:create");
  const res = await runTx(async (tx) => {
    const common = { code: s(f, "code") ?? "", name: s(f, "name") ?? "", description: s(f, "description"), gpsLat: num(f, "gpsLat"), gpsLng: num(f, "gpsLng") };
    if (id) await updateNode(tx, actor, id, { ...common, active: on(f, "active") });
    else await createNode(tx, actor, { ...common, parentId: s(f, "parentId"), levelId: s(f, "levelId") });
    return { ok: true, message: "Saved" };
  });
  revalidatePath("/locations");
  return res;
}

export async function saveCategoryAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = s(f, "id");
  const actor = await requireActor(id ? "categories:edit" : "categories:create");
  const res = await runTx(async (tx) => {
    await saveCategory(tx, actor, id, {
      parentId: s(f, "parentId"),
      code: s(f, "code") ?? "",
      name: s(f, "name") ?? "",
      disciplineId: s(f, "disciplineId"),
      defaultUsefulLifeYears: num(f, "defaultUsefulLifeYears"),
      active: id ? on(f, "active") : true,
    });
    return { ok: true, message: "Saved" };
  });
  revalidatePath("/categories");
  return res;
}

export async function saveDisciplineAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = s(f, "id");
  const actor = await requireActor(id ? "categories:edit" : "categories:create");
  const res = await runTx(async (tx) => {
    await saveDiscipline(tx, actor, id, { code: s(f, "code") ?? "", name: s(f, "name") ?? "", active: id ? on(f, "active") : true });
    return { ok: true, message: "Saved" };
  });
  revalidatePath("/categories");
  return res;
}

export async function saveFieldAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("categories:manage");
  const id = s(f, "id");
  const res = await runTx(async (tx) => {
    await saveField(tx, actor, s(f, "categoryId") ?? "", id, {
      key: s(f, "key") ?? "",
      label: s(f, "label") ?? "",
      fieldType: s(f, "fieldType") ?? "text",
      unit: s(f, "unit"),
      options: (s(f, "options") ?? "").split(",").map((o) => o.trim()).filter(Boolean),
      required: on(f, "required"),
      sortOrder: num(f, "sortOrder") ?? 0,
      active: id ? on(f, "active") : true,
    });
    return { ok: true, message: "Saved" };
  });
  revalidatePath("/categories");
  return res;
}

export async function importLocationsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("locations:create");
  const file = f.get("file");
  if (!file || typeof file === "string" || file.size === 0) return { ok: false, error: "Choose a file", fieldErrors: { file: ["Choose a file"] } };
  if (file.size > 10 * 1024 * 1024) return { ok: false, error: "The file is larger than 10 MB" };
  const res = await runTx(async (tx) => {
    const r = await importLocations(tx, actor, file.name, Buffer.from(await file.arrayBuffer()));
    if (r.errors.length) return { ok: false, error: `Nothing was imported: ${r.errors.length} row(s) need fixing.`, data: { errors: r.errors } };
    return { ok: true, message: `Imported: ${r.created} new location(s), ${r.existing} already existed.` };
  });
  if (res.ok) revalidatePath("/locations");
  return res;
}
