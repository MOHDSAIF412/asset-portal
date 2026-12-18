import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getUser } from "@/server/services/users";
import { userFormData } from "@/server/admin-data";
import { AppError } from "@/server/errors";
import { Alert, Badge, Card, DL, PageHeader } from "@/components/ui";
import { UserAdminActions, UserForm } from "@/components/user-form";

export const metadata = { title: "User" };
const dt = (d: Date | null) => (d ? d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" }) : "Never");

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("users:view");
  const { id } = await params;
  const u = await getUser(db, actor, id).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const data = await userFormData(actor);
  const locked = Boolean(u.lockedUntil && u.lockedUntil > new Date());
  const self = u.id === actor.userId;
  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-2">{u.fullName} {u.status === "active" ? <Badge tone="green">Active</Badge> : u.status === "invited" ? <Badge tone="blue">Invited</Badge> : <Badge>Inactive</Badge>}{locked && <Badge tone="red">Locked</Badge>}</span>}
        crumbs={[{ href: "/admin/users", label: "Users" }, { label: u.userCode }]}
      />
      <div className="space-y-4">
        <Card title="Account">
          <DL items={[["Last sign-in", dt(u.lastLoginAt)], ["Active sessions", String(u.activeSessions)], ["Password set", u.hasPassword ? "Yes" : "No"], ["Two-factor sign-in", u.mfaEnabled ? "On" : "Off"], ["Locked until", locked ? dt(u.lockedUntil) : null], ["Created", dt(u.createdAt)]]} />
          {actor.permissions.has("users:edit") && !self && <div className="mt-4"><UserAdminActions id={u.id} status={u.status} locked={locked} canManage={actor.permissions.has("users:manage")} mfaEnabled={u.mfaEnabled} /></div>}
          {self && <p className="mt-3 text-xs text-muted">This is your account. Another administrator must change your roles or access.</p>}
        </Card>
        {actor.permissions.has("users:edit") ? (
          <UserForm user={u} {...data} />
        ) : (
          <Alert tone="blue">You can view this user but not edit them.</Alert>
        )}
      </div>
    </>
  );
}
