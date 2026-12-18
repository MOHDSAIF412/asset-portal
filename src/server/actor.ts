import { and, eq, inArray, like, or, sql, type SQL, type Column } from "drizzle-orm";
import { locationNodes, rolePermissions, roles, userRoles, users, userScopes } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import type { Permission } from "@/lib/permissions";
import { forbidden, notFound } from "./errors";

/** Everything the server needs to decide what the signed-in user may do. Built per request from the database. */
export type Actor = {
  userId: string;
  orgId: string;
  userCode: string;
  fullName: string;
  email: string | null;
  mustChangePassword: boolean;
  roleNames: string[];
  permissions: Set<string>;
  allLocations: boolean;
  /** Materialised paths of the location nodes this user is limited to. */
  scopePaths: string[];
  /** Set for contractor staff: they only see work orders given to their company (or to them). */
  contractorId: string | null;
};

export async function loadActor(db: DbOrTx, userId: string): Promise<Actor | null> {
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!u || u.status !== "active") return null;
  const roleRows = await db
    .select({ id: roles.id, name: roles.name })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(userRoles.userId, u.id));
  const perms = roleRows.length
    ? await db
        .select({ module: rolePermissions.module, action: rolePermissions.action })
        .from(rolePermissions)
        .where(inArray(rolePermissions.roleId, roleRows.map((r) => r.id)))
    : [];
  const scopes = u.allLocations
    ? []
    : await db
        .select({ path: locationNodes.path })
        .from(userScopes)
        .innerJoin(locationNodes, eq(locationNodes.id, userScopes.locationId))
        .where(eq(userScopes.userId, u.id));
  return {
    userId: u.id,
    orgId: u.orgId,
    userCode: u.userCode,
    fullName: u.fullName,
    email: u.email,
    mustChangePassword: u.mustChangePassword,
    roleNames: roleRows.map((r) => r.name),
    permissions: new Set(perms.map((p) => `${p.module}:${p.action}`)),
    allLocations: u.allLocations,
    scopePaths: scopes.map((s) => s.path),
    contractorId: u.contractorId ?? null,
  };
}

export const can = (actor: Actor, perm: Permission) => actor.permissions.has(perm);

export function assertCan(actor: Actor, perm: Permission) {
  if (!can(actor, perm)) throw forbidden();
}

export function canSeePath(actor: Actor, path: string) {
  return actor.allLocations || actor.scopePaths.some((p) => path.startsWith(p));
}

/**
 * Out-of-scope records are reported as "not found" rather than "forbidden",
 * so a restricted user can't probe for the existence of other sites' assets.
 */
export function assertPathInScope(actor: Actor, path: string) {
  if (!canSeePath(actor, path)) throw notFound();
}

/** SQL filter limiting a materialised-path column to the actor's locations. */
export function scopeFilter(actor: Actor, pathColumn: Column): SQL | undefined {
  if (actor.allLocations) return undefined;
  if (!actor.scopePaths.length) return sql`false`;
  return or(...actor.scopePaths.map((p) => like(pathColumn, `${p}%`)));
}

export const orgFilter = (actor: Actor, orgColumn: Column) => eq(orgColumn, actor.orgId);
export { and };
