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
      <PageHeader title="Users" subtitle={`${users.length} account(s)`} actions={actor.permissions.has("users:create") ? <LinkButton variant="primary" href="/admin/users/new">Invite user</LinkButton> : undefined} />
      <Card pad={false}>
        <Table>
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
                <td className={td}><Link className="font-medium text-brand-600 hover:underline" href={`/admin/users/${u.id}`}>{u.fullName}</Link><div className="text-xs text-muted">{u.jobTitle}</div></td>
                <td className={`${td} font-mono text-xs`}>{u.userCode}</td>
                <td className={`${td} font-mono text-xs`}>{u.employeeId}</td>
                <td className={`${td} text-xs`}>{u.roles.join(", ")}</td>
                <td className={`${td} text-xs`}>{u.allLocations ? "All locations" : "Limited"}</td>
                <td className={td}>
                  {u.status === "active" ? <Badge tone="green">Active</Badge> : u.status === "invited" ? <Badge tone="blue">Invited</Badge> : <Badge>Inactive</Badge>}
                  {u.lockedUntil && u.lockedUntil > now && <span className="ml-1"><Badge tone="red">Locked</Badge></span>}
                </td>
                <td className={`${td} text-xs text-muted`}>{u.lastLoginAt ? u.lastLoginAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" }) : "Never"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
