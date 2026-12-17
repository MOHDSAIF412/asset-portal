import "server-only";
import { db } from "@/server/db";
import type { Actor } from "@/server/actor";
import { listRoles } from "@/server/services/users";
import { listNodes } from "@/server/services/locations";

/** Roles the actor may assign (no permission beyond their own) and locations they may grant. */
export async function userFormData(actor: Actor) {
  const [roles, nodes] = await Promise.all([listRoles(db, actor), listNodes(db, actor)]);
  return {
    roles: roles.filter((r) => r.permissions.every((p) => actor.permissions.has(p))).map((r) => ({ id: r.id, name: r.name, description: r.description })),
    locations: nodes.map((n) => ({ id: n.id, label: `${n.code} – ${n.name} (${n.levelName})`, depth: n.path.split("/").filter(Boolean).length - 1, inScope: n.inScope })),
    canGrantAll: actor.allLocations,
  };
}
