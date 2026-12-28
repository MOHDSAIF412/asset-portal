import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listUsers } from "@/server/services/users";
import { Badge, Card, LinkButton, PageHeader, Table, td, th } from "@/components/ui";

export const metadata = { title: "Users" };

export default async function UsersPage() {
  const actor = await requireActor("users:view");
  const users = await listUsers(db, actor);
  const now = new Date();
  return (
    <>
      <PageHeader title="Users" subtitle={`${users.length} account${users.length === 1 ? "" : "s"}`} actions={actor.permissions.has("users:create") ? <LinkButton variant="primary" href="/admin/users/new">Invite user</LinkButton> : undefined} />
      <Card pad={false}>
        <Table stack>
          <thead>
            <tr>
              <th className={th}>Name</th>
              <th className={th}>User ID</th>
              <th className={th}>Employee ID</th>
              <th className={th}>Roles</th>
              <th className={th}>Access</th>
              <th className={th}>Status</th>
              <th className={th}>Last sign-in</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-slate-50">
                <td className={td}><Link className="font-semibold hover:text-brand-600" href={`/admin/users/${u.id}`}>{u.fullName}</Link><div className="text-xs text-muted">{u.jobTitle}</div></td>
                <td className={`${td} font-mono text-[13px]`} data-label="User ID">{u.userCode}</td>
                <td className={`${td} font-mono text-[13px]`} data-label="Employee ID">{u.employeeId}</td>
                <td className={`${td} text-[13px]`} data-label="Roles">{u.roles.join(", ")}</td>
                <td className={`${td} text-[13px]`} data-label="Access">{u.allLocations ? "All locations" : "Limited"}</td>
                <td className={td} data-label="Status">
                  {u.status === "active" ? <Badge tone="green">Active</Badge> : u.status === "invited" ? <Badge tone="blue">Invited</Badge> : <Badge>Inactive</Badge>}
                  {u.lockedUntil && u.lockedUntil > now && <span className="ml-1"><Badge tone="red">Locked</Badge></span>}
                </td>
                <td className={`${td} text-[13px] text-muted whitespace-nowrap`} data-label="Last sign-in">{u.lastLoginAt ? u.lastLoginAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" }) : "Never"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
