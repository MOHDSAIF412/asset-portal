"use client";
import { useActionState, useState } from "react";
import { inviteUserAction, updateUserAction, resetLinkAction, setActiveAction, unlockAction, resetMfaAction } from "@/app/actions/admin";
import { ConfirmAction, FormMessage, Submit, TextInput } from "./forms";
import { Alert, Button, Card, Field, inputClass } from "./ui";

type Role = { id: string; name: string; description: string | null };
type Loc = { id: string; label: string; depth: number; inScope: boolean };
type U = { id: string; userCode: string; employeeId: string | null; email: string | null; fullName: string; jobTitle: string | null; roleIds: string[]; allLocations: boolean; locationIds: string[]; contractorId?: string | null };

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex gap-2">
      <input readOnly value={link} className="w-full rounded border border-line bg-white px-2 py-1 font-mono text-xs" onFocus={(e) => e.target.select()} />
      <Button type="button" size="sm" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</Button>
    </div>
  );
}

export function UserForm({ user, roles, locations, canGrantAll, contractors = [] }: { user?: U; roles: Role[]; locations: Loc[]; canGrantAll: boolean; contractors?: { id: string; name: string }[] }) {
  const [state, action] = useActionState(user ? updateUserAction : inviteUserAction, {});
  const [all, setAll] = useState(user?.allLocations ?? false);
  const link = state.data?.link as string | undefined;
  if (!user && state.ok && link)
    return (
      <Card>
        <Alert tone="green">
          {state.message} Send them this one-time link to set their password. It works for 72 hours and is shown only now.
          <CopyLink link={link} />
        </Alert>
        <a href={`/admin/users/${state.data?.userId}`} className="mt-3 inline-block text-sm text-brand-600">Open the user record</a>
      </Card>
    );
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-4" noValidate>
      {user && <input type="hidden" name="id" value={user.id} />}
      <Card title="Identity">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TextInput name="fullName" label="Full name" required defaultValue={user?.fullName} state={state} />
          <TextInput name="userCode" label="User ID (login)" required defaultValue={user?.userCode} state={state} hint="Letters, numbers, dot, dash" />
          <TextInput name="employeeId" label="Employee ID" defaultValue={user?.employeeId} state={state} hint="Can also be used to log in" />
          <TextInput name="email" label="Email" type="email" defaultValue={user?.email} state={state} hint="Optional; can also be used to log in" />
          <TextInput name="jobTitle" label="Job title" defaultValue={user?.jobTitle} state={state} />
        </div>
      </Card>
      <Card title="Roles">
        {fe.roleIds && <p className="mb-2 text-xs text-red-700">{fe.roleIds[0]}</p>}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {roles.map((r) => (
            <label key={r.id} className="flex gap-2.5 rounded-md border border-line p-3 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50">
              <input type="checkbox" name="roleIds" value={r.id} defaultChecked={user?.roleIds.includes(r.id)} className="mt-[3px] self-start" />
              <span>
                <span className="font-medium">{r.name}</span>
                {r.description && <span className="block text-xs text-muted">{r.description}</span>}
              </span>
            </label>
          ))}
        </div>
      </Card>
      <Card title="Data access">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="allLocations" checked={all} onChange={(e) => setAll(e.target.checked)} disabled={!canGrantAll} /> All clients, projects and sites
        </label>
        {!all && (
          <Field label="Limit to these locations (and everything inside them)" error={fe.locationIds} className="mt-3">
            <div className="max-h-72 overflow-y-auto rounded-md border border-line p-3">
              {locations.map((l) => (
                <label key={l.id} className={`flex items-center gap-2 py-0.5 text-sm ${l.inScope ? "" : "opacity-40"}`} style={{ paddingLeft: l.depth * 16 }}>
                  <input type="checkbox" name="locationIds" value={l.id} defaultChecked={user?.locationIds.includes(l.id)} disabled={!l.inScope} /> {l.label}
                </label>
              ))}
            </div>
          </Field>
        )}
        <p className="mt-2 text-xs text-muted">Contractors and site staff should be limited to the sites they work on. Checked on the server for every request.</p>
        <Field label="Works for contractor" htmlFor="contractorId" error={fe.contractorId} className="mt-4 max-w-md" hint="Contractor staff see only the work orders given to their company or to them. Required for the Contractor role.">
          <select id="contractorId" name="contractorId" defaultValue={user?.contractorId ?? ""} className={inputClass}>
            <option value="">— Our own staff —</option>
            {contractors.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </Field>
      </Card>
      <FormMessage state={state} />
      <div className="flex justify-end"><Submit>{user ? "Save user" : "Create and get invitation link"}</Submit></div>
    </form>
  );
}

export function UserAdminActions({ id, status, locked, canManage, mfaEnabled = false }: { id: string; status: string; locked: boolean; canManage: boolean; mfaEnabled?: boolean }) {
  const [state, action] = useActionState(resetLinkAction, {});
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {status !== "inactive" && (
          <form action={action}>
            <input type="hidden" name="id" value={id} />
            <Submit variant="secondary" pendingText="Issuing…">{status === "invited" ? "New invitation link" : "Issue password reset link"}</Submit>
          </form>
        )}
        {locked && <ConfirmAction action={unlockAction} label="Unlock account" variant="secondary" title="Unlock this account?" body="Clears the failed-login lockout." confirmLabel="Unlock" hidden={{ id }} />}
        {mfaEnabled && <ConfirmAction action={resetMfaAction} label="Switch off two-factor" variant="secondary" title="Switch off two-factor sign-in?" body="Use this when they have lost their authenticator and recovery codes. Their sessions are signed out and they sign in with the password alone until they set it up again." confirmLabel="Switch off" hidden={{ id }} />}
        {canManage && status === "active" && <ConfirmAction action={setActiveAction} label="Deactivate" title="Deactivate this user?" body="They are signed out immediately and can't sign in until reactivated. Their history is kept." confirmLabel="Deactivate" hidden={{ id, active: "false" }} />}
        {canManage && status === "inactive" && <ConfirmAction action={setActiveAction} label="Reactivate" variant="secondary" title="Reactivate this user?" body="They can sign in again with their existing password." confirmLabel="Reactivate" hidden={{ id, active: "true" }} />}
      </div>
      {state.error && <Alert>{state.error}</Alert>}
      {state.ok && typeof state.data?.link === "string" && (
        <Alert tone="green">
          {state.message} Shown only now.
          <CopyLink link={state.data.link} />
        </Alert>
      )}
    </div>
  );
}
