import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listRoles } from "@/server/services/users";
import { PageHeader } from "@/components/ui";
import { RoleEditor } from "@/components/role-matrix";

export const metadata = { title: "Roles & Permissions" };
export default async function RolesPage() {
  const actor = await requireActor("users:view");
  const roles = await listRoles(db, actor);
  const order = ["super_admin", "org_admin", "asset_manager", "facilities_manager", "project_manager", "engineer", "technician", "helpdesk", "contractor", "auditor"];
  roles.sort((a, b) => (order.indexOf(a.code) + 1 || 99) - (order.indexOf(b.code) + 1 || 99));
  return (
    <>
      <PageHeader title="Roles & Permissions" subtitle="Permissions by module and action: view, create, edit, approve, delete, export, manage." />
      <RoleEditor roles={roles} held={[...actor.permissions]} canManage={actor.permissions.has("users:manage")} />
    </>
  );
}
