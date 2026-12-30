"use client";
import { useActionState } from "react";
import Link from "next/link";
import { deleteRoleAction, saveRoleAction } from "@/app/actions/admin";
import { ConfirmAction, FormMessage, Submit, TextInput } from "./forms";
import { Badge, Card, LinkButton, cx } from "./ui";
import { ACTIONS, MODULES, isChecked } from "@/lib/permissions";

type Role = { id: string; code: string; name: string; description: string | null; isSystem: boolean; permissions: string[]; userCount: number };
type Person = { id: string; name: string; inactive: boolean };
type Props = { picked: boolean; roles: Role[]; role?: Role; copyOf?: Role; people: Person[]; held: string[]; canManage: boolean };

const item = (on: boolean) => cx("block w-full px-5 py-2.5 text-left text-sm", on ? "bg-brand-50" : "hover:bg-slate-50");
const ROWS = Object.entries(MODULES).filter(([m]) => Object.keys(ACTIONS).some((a) => isChecked(`${m}:${a}`)));

/** The list of roles beside the selected one; on phones one at a time, by whether a role was `picked`. No `role` means a new one, optionally started from `copyOf`. */
export function RoleEditor({ picked, roles, role, copyOf, people, held, canManage }: Props) {
  return (
    <div className="grid items-start gap-5 grid-cols-[minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)]">
      <Card pad={false} title="Roles" className={picked ? "max-lg:hidden" : undefined}>
        <ul className="divide-y divide-line">
          {roles.map((r) => (
            <li key={r.id}>
              <Link href={`/admin/roles?role=${r.id}`} aria-current={r.id === role?.id ? "true" : undefined} className={item(r.id === role?.id)}>
                <span className="font-medium">{r.name}</span>
                <span className="block text-xs text-muted">{r.userCount} user{r.userCount === 1 ? "" : "s"}{r.isSystem ? "" : ", custom"}</span>
              </Link>
            </li>
          ))}
          {canManage && (
            <li>
              <Link href="/admin/roles?role=new" aria-current={role ? undefined : "true"} className={cx(item(!role), "text-brand-600")}>+ New role</Link>
            </li>
          )}
        </ul>
      </Card>
      <div className={cx("min-w-0", !picked && "max-lg:hidden")}>
        <Link href="/admin/roles" className="mb-3 inline-block text-sm text-brand-600 hover:underline lg:hidden">All roles</Link>
        <RoleForm key={role?.id ?? `new-${copyOf?.id ?? ""}`} role={role} copyOf={copyOf} people={people} held={held} canManage={canManage} />
      </div>
    </div>
  );
}

function RoleForm({ role, copyOf, people, held, canManage }: Omit<Props, "roles" | "picked">) {
  const [state, action] = useActionState(saveRoleAction, {});
  const locked = role?.code === "super_admin" || !canManage;
  const ticked = (role ?? copyOf)?.permissions ?? [];
  return (
    <div className="min-w-0 space-y-4">
      {role && (
        <Card
          title={role.name}
          actions={
            canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <LinkButton href={`/admin/roles?role=new&from=${role.id}`}>Copy role</LinkButton>
                {!role.isSystem && role.userCount === 0 && (
                  <ConfirmAction action={deleteRoleAction} label="Delete role" title={`Delete ${role.name}?`} body="Nobody has this role. This can't be undone." confirmLabel="Delete role" hidden={{ id: role.id }} />
                )}
              </div>
            )
          }
        >
          {role.code === "super_admin" && <p className="mb-2"><Badge tone="amber">Always has every permission</Badge></p>}
          <p className="text-sm">
            {people.length === 0
              ? "Nobody has this role yet."
              : people.map((p, i) => (
                  <span key={p.id}>
                    {i > 0 && ", "}
                    <Link href={`/admin/users/${p.id}`} className="text-brand-600 hover:underline">{p.name}</Link>
                    {p.inactive && " (inactive)"}
                  </span>
                ))}
          </p>
        </Card>
      )}
      <form action={action} className="space-y-4">
        {role && <input type="hidden" name="id" value={role.id} />}
        <Card title={role ? "Name and description" : copyOf ? `New role, copied from ${copyOf.name}` : "New role"}>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput name="name" label="Name" required defaultValue={role?.name ?? (copyOf ? `${copyOf.name} (copy)` : undefined)} state={state} />
            <TextInput name="description" label="Description" defaultValue={(role ?? copyOf)?.description} state={state} />
          </div>
        </Card>
        <Card pad={false}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="sticky left-0 border-b border-line bg-slate-50 px-5 py-2.5 text-left text-[13px] font-medium text-muted">Module</th>
                  {Object.values(ACTIONS).map((a) => (
                    <th key={a} className="border-b border-line bg-slate-50 px-2 py-2 text-center text-[13px] font-medium text-muted">{a}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROWS.map(([m, ml]) => (
                  <tr key={m} className="hover:bg-slate-50">
                    <td className="sticky left-0 border-b border-line bg-white px-5 py-2 whitespace-nowrap">{ml}</td>
                    {Object.entries(ACTIONS).map(([a, al]) => {
                      const p = `${m}:${a}`;
                      return (
                        <td key={a} className="border-b border-line p-0 text-center">
                          {isChecked(p) && <input type="checkbox" className="h-4 w-4 align-middle" name="perm" value={p} defaultChecked={ticked.includes(p) && (Boolean(role) || held.includes(p))} disabled={locked || !held.includes(p)} aria-label={`${ml}: ${al}`} />}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        {!locked && <p className="text-xs text-muted">You can only grant permissions you hold.</p>}
        <FormMessage state={state} />
        {!locked && <div className="flex justify-end"><Submit>{role ? "Save role" : "Create role"}</Submit></div>}
      </form>
    </div>
  );
}
