import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listRoles, listUsers } from "@/server/services/users";
import { Alert, PageHeader } from "@/components/ui";
import { RoleEditor } from "@/components/role-matrix";

export const metadata = { title: "Roles and permissions" };
export default async function RolesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActor("users:view");
  const sp = await searchParams;
  const [roles, users] = await Promise.all([listRoles(db, actor), listUsers(db, actor)]);
  const order = ["super_admin", "org_admin", "asset_manager", "facilities_manager", "project_manager", "engineer", "technician", "helpdesk", "contractor", "auditor"];
  roles.sort((a, b) => (order.indexOf(a.code) + 1 || 99) - (order.indexOf(b.code) + 1 || 99));
  const canManage = actor.permissions.has("users:manage");
  const adding = canManage && sp.role === "new";
  const selected = adding ? undefined : (roles.find((r) => r.id === sp.role) ?? roles[0]);
  const copyOf = adding ? roles.find((r) => r.id === sp.from) : undefined;
  const people = selected ? users.filter((u) => u.roles.some((r) => r.id === selected.id)).map((u) => ({ id: u.id, name: u.fullName, inactive: u.status === "inactive" })) : [];
  return (
    <>
      <PageHeader title="Roles and permissions" subtitle="A role decides what someone can do. Which sites they can see is set on each user." />
      {sp.created === "1" && selected && <div className="mb-4"><Alert tone="green">Role created. Give it to people from their user page.</Alert></div>}
      {sp.deleted === "1" && <div className="mb-4"><Alert tone="green">Role deleted.</Alert></div>}
      <RoleEditor picked={adding || roles.some((r) => r.id === sp.role)} roles={roles} role={selected} copyOf={copyOf} people={people} held={[...actor.permissions]} canManage={canManage} />
    </>
  );
}
