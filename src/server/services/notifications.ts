import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { locationNodes, notifications, rolePermissions, userRoles, users, userScopes } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import type { Actor } from "@/server/actor";
import type { Permission } from "@/lib/permissions";
import { queueNotificationEmails } from "./email";

export type NewNotification = { kind: string; title: string; body?: string | null; link?: string | null };

/** In-app notification (the bell), plus an email copy for users who want one when SMTP is set up. */
export async function notify(db: DbOrTx, orgId: string, userIds: (string | null | undefined)[], n: NewNotification) {
  const ids = [...new Set(userIds.filter((x): x is string => Boolean(x)))];
  if (!ids.length) return;
  await db.insert(notifications).values(ids.map((userId) => ({ orgId, userId, kind: n.kind, title: n.title, body: n.body ?? null, link: n.link ?? null })));
  await queueNotificationEmails(db, orgId, ids, n);
}

/**
 * Active staff who hold a permission and can see a location path. Contractor staff are left out:
 * approvals and verification are the client side's job.
 */
export async function usersWhoCan(db: DbOrTx, orgId: string, perm: Permission, path: string) {
  const [module, action] = perm.split(":");
  const holders = await db
    .selectDistinct({ id: users.id, all: users.allLocations })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(rolePermissions, and(eq(rolePermissions.roleId, userRoles.roleId), eq(rolePermissions.module, module), eq(rolePermissions.action, action)))
    .where(and(eq(users.orgId, orgId), eq(users.status, "active"), isNull(users.contractorId)));
  const scoped = holders.filter((h) => !h.all).map((h) => h.id);
  const scopes = scoped.length
    ? await db
        .select({ userId: userScopes.userId, path: locationNodes.path })
        .from(userScopes)
        .innerJoin(locationNodes, eq(locationNodes.id, userScopes.locationId))
        .where(inArray(userScopes.userId, scoped))
    : [];
  return holders.filter((h) => h.all || scopes.some((s) => s.userId === h.id && path.startsWith(s.path))).map((h) => h.id);
}

export async function listNotifications(db: DbOrTx, actor: Actor, opts: { unreadOnly?: boolean; limit?: number } = {}) {
  return db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, actor.userId), opts.unreadOnly ? isNull(notifications.readAt) : undefined))
    .orderBy(desc(notifications.createdAt))
    .limit(opts.limit ?? 100);
}

export async function unreadCount(db: DbOrTx, actor: Actor) {
  const [r] = await db.select({ n: count() }).from(notifications).where(and(eq(notifications.userId, actor.userId), isNull(notifications.readAt)));
  return r.n;
}

/** Marks one (id) or all of the user's notifications read. Only ever touches the user's own rows. */
export async function markRead(db: DbOrTx, actor: Actor, id?: string) {
  if (id && !z.uuid().safeParse(id).success) return;
  await db
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(and(eq(notifications.userId, actor.userId), isNull(notifications.readAt), id ? eq(notifications.id, id) : undefined));
}
