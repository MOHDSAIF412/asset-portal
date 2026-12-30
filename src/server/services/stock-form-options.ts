import type { DbOrTx } from "@/server/db";
import { type Actor, can } from "@/server/actor";
import { codeAndName } from "@/lib/domain";
import { listCategories } from "./categories";
import { listNodes } from "./locations";

/** Choices for the add and edit form. The current values stay listed even if they were switched off since. */
export async function stockFormOptions(db: DbOrTx, actor: Actor, current?: { locationId: string | null; categoryId: string | null }) {
  const [nodes, cats] = await Promise.all([can(actor, "locations:view") ? listNodes(db, actor, { includeInactive: true }) : [], can(actor, "categories:view") ? listCategories(db, actor) : []]);
  const pad = (n: number) => "\u00a0\u00a0\u00a0".repeat(n);
  return {
    central: actor.allLocations,
    locations: nodes
      .filter((n) => n.inScope && (n.active || n.id === current?.locationId))
      .map((n): [string, string] => [n.id, `${pad(n.path.split("/").filter(Boolean).length - 1)}${codeAndName(n.code, n.name)}`]),
    categories: cats.filter((c) => c.active || c.id === current?.categoryId).map((c): [string, string] => [c.id, c.name]),
  };
}
