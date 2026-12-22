"use client";
import { useActionState, useState } from "react";
import { saveRoleAction } from "@/app/actions/admin";
import { FormMessage, Submit, TextInput } from "./forms";
import { Badge, Card, cx } from "./ui";
import { ACTIONS, MODULES } from "@/lib/permissions";

type Role = { id: string; code: string; name: string; description: string | null; isSystem: boolean; permissions: string[]; userCount: number };

export function RoleEditor({ roles, held, canManage }: { roles: Role[]; held: string[]; canManage: boolean }) {
  const [sel, setSel] = useState<string>(roles[0]?.id ?? "new");
  const role = roles.find((r) => r.id === sel);
  const [state, action] = useActionState(saveRoleAction, {});
  const locked = role?.code === "super_admin" || !canManage;
  return (
    <div className="grid items-start gap-5 grid-cols-[minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)]">
      <Card pad={false} title="Roles">
        <ul className="divide-y divide-line">
          {roles.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setSel(r.id)} className={cx("w-full px-5 py-2.5 text-left text-sm", sel === r.id ? "bg-brand-50" : "hover:bg-slate-50")}>
                <span className="font-medium">{r.name}</span>
                <span className="block text-xs text-muted">{r.userCount} user{r.userCount === 1 ? "" : "s"}{r.isSystem ? "" : ", custom"}</span>
              </button>
            </li>
          ))}
          {canManage && (
            <li>
              <button type="button" onClick={() => setSel("new")} className={cx("w-full px-5 py-2.5 text-left text-sm text-brand-600", sel === "new" && "bg-brand-50")}>+ New role</button>
            </li>
          )}
        </ul>
      </Card>
      <form action={action} key={sel} className="min-w-0 space-y-4">
        {role && <input type="hidden" name="id" value={role.id} />}
        <Card title={role ? role.name : "New role"} actions={role?.code === "super_admin" ? <Badge tone="amber">Always has every permission</Badge> : undefined}>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput name="name" label="Name" defaultValue={role?.name} state={state} />
            <TextInput name="description" label="Description" defaultValue={role?.description} state={state} />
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
                {Object.entries(MODULES).map(([m, ml]) => (
                  <tr key={m} className="hover:bg-slate-50">
                    <td className="sticky left-0 border-b border-line bg-white px-5 py-2 whitespace-nowrap">{ml}</td>
                    {Object.keys(ACTIONS).map((a) => {
                      const p = `${m}:${a}`;
                      return (
                        <td key={a} className="border-b border-line p-0 text-center">
                          <input type="checkbox" className="h-4 w-4 align-middle" name="perm" value={p} defaultChecked={role?.permissions.includes(p)} disabled={locked || !held.includes(p)} aria-label={`${ml} ${a}`} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <p className="text-xs text-muted">You can only grant permissions you hold.</p>
        <FormMessage state={state} />
        {!locked && <div className="flex justify-end"><Submit>{role ? "Save role" : "Create role"}</Submit></div>}
      </form>
    </div>
  );
}
