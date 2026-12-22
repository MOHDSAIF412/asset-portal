import "server-only";
import { codeAndName } from "@/lib/domain";
import { db } from "@/server/db";
import type { Actor } from "@/server/actor";
import { listCategories, listDisciplines, listFields } from "@/server/services/categories";
import { listNodes } from "@/server/services/locations";
import type { FormCategory, FormField, FormLocation } from "@/components/asset-form";

/** Reference data for the asset form, limited to what the actor can see. */
export async function assetFormData(actor: Actor) {
  const [cats, fields, nodes, discs] = await Promise.all([listCategories(db, actor), listFields(db, actor), listNodes(db, actor), listDisciplines(db, actor)]);
  const locations: FormLocation[] = nodes.map((n) => ({
    id: n.id,
    label: `${codeAndName(n.code, n.name)}${n.allowAssets ? "" : ` (${n.levelName})`}`,
    selectable: n.inScope && n.allowAssets,
    depth: n.path.split("/").filter(Boolean).length - 1,
  }));
  return {
    categories: cats as FormCategory[],
    fields: fields as FormField[],
    locations,
    disciplines: discs.filter((d) => d.active).map((d) => ({ id: d.id, code: d.code, name: d.name })),
  };
}
