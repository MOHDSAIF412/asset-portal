import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listUsers } from "@/server/services/users";
import { Badge, Card, EmptyState, LinkButton, PageHeader, Table, td, th } from "@/components/ui";
import { FilterBar, filterSelect } from "@/components/filter-bar";

export const metadata = { title: "Users" };

const STATUS = { active: "Active", invited: "Invited", inactive: "Inactive", locked: "Locked" };
const sites = (names: string[]) => (names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ") || "No sites");

export default async function UsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActor("users:view");
  const sp = await searchParams;
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
  const [q, role, status] = [get("q"), get("role"), get("status")];
  const all = await listUsers(db, actor);
  const now = new Date();
  const locked = (u: (typeof all)[number]) => Boolean(u.lockedUntil && u.lockedUntil > now);
  const users = all.filter(
    (u) =>
      (!q || [u.fullName, u.userCode, u.employeeId, u.email, u.jobTitle].some((v) => v?.toLowerCase().includes(q.toLowerCase()))) &&
      (!role || u.roles.some((r) => r.id === role)) &&
      (!status || (status === "locked" ? locked(u) : u.status === status)),
  );
  const roles = [...new Map(all.flatMap((u) => u.roles).map((r) => [r.id, r.name]))].sort((a, b) => a[1].localeCompare(b[1]));
  const active = [role, status].filter(Boolean).length;
  const filtered = Boolean(q || active);
  return (
    <>
      <PageHeader
        title="Users"
        subtitle={filtered ? `${users.length} of ${all.length} accounts` : `${all.length} account${all.length === 1 ? "" : "s"}`}
        actions={actor.permissions.has("users:create") ? <LinkButton variant="primary" href="/admin/users/new">Add user</LinkButton> : undefined}
      />
      <Card pad={false}>
        <FilterBar q={q} placeholder="Name, ID, email or job title" active={active} clearHref={filtered ? "/admin/users" : undefined}>
          <select name="role" defaultValue={role} aria-label="Role" className={filterSelect}>
            <option value="">All roles</option>
            {roles.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <select name="status" defaultValue={status} aria-label="Status" className={filterSelect}>
            <option value="">Any status</option>
            {Object.entries(STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </FilterBar>
        {users.length === 0 ? (
          <EmptyState title="Nobody matches">Try another name, role or status.</EmptyState>
        ) : (
          <Table stack>
            <thead>
              <tr>
                <th className={th}>Name</th>
                <th className={th}>User ID</th>
                <th className={th}>Employee ID</th>
                <th className={th}>Roles</th>
                <th className={th}>Sites</th>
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
                  <td className={`${td} text-[13px]`} data-label="Roles">
                    {u.roles.map((r, i) => (
                      <span key={r.id}>{i > 0 && ", "}<Link className="hover:text-brand-600 hover:underline" href={`/admin/roles?role=${r.id}`}>{r.name}</Link></span>
                    ))}
                  </td>
                  <td className={`${td} text-[13px]`} data-label="Sites" title={u.allLocations ? undefined : u.locations.join(", ")}>{u.allLocations ? "All locations" : sites(u.locations)}</td>
                  <td className={td} data-label="Status">
                    {u.status === "active" ? <Badge tone="green">Active</Badge> : u.status === "invited" ? <Badge tone="blue">Invited</Badge> : <Badge>Inactive</Badge>}
                    {locked(u) && <span className="ml-1"><Badge tone="red">Locked</Badge></span>}
                  </td>
                  <td className={`${td} text-[13px] text-muted whitespace-nowrap`} data-label="Last sign-in">{u.lastLoginAt ? u.lastLoginAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" }) : "Never"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
