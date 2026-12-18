"use client";
import { useActionState } from "react";
import { beginMfaAction, confirmMfaAction, disableMfaAction, emailPrefsAction, recoveryCodesAction } from "@/app/actions/account";
import { FormMessage, Submit } from "./forms";
import { Alert, Field, inputClass } from "./ui";

function Codes({ codes }: { codes: string[] }) {
  return (
    <div className="space-y-2">
      <Alert tone="amber">Save these recovery codes somewhere safe now. Each works once if you lose your phone. They won&apos;t be shown again.</Alert>
      <ul className="grid grid-cols-2 gap-1 rounded-md border border-line bg-slate-50 p-3 font-mono text-sm sm:grid-cols-5" data-testid="recovery-codes">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </div>
  );
}

const CodeInput = ({ err, label = "Code from your app" }: { err?: string[]; label?: string }) => (
  <Field label={label} htmlFor="code" error={err}>
    <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" aria-invalid={Boolean(err)} className={`${inputClass} max-w-40 font-mono`} />
  </Field>
);

export function StartMfa() {
  const [state, action] = useActionState(beginMfaAction, {});
  return (
    <form action={action} className="space-y-2">
      <FormMessage state={state} />
      <Submit pendingText="Starting…">Set up two-factor sign-in</Submit>
    </form>
  );
}

export function ConfirmMfa() {
  const [state, action] = useActionState(confirmMfaAction, {});
  if (state.ok && Array.isArray(state.data?.codes)) {
    return (
      <div className="space-y-3">
        <Alert tone="green">Two-factor sign-in is on. You&apos;ll be asked for a code each time you sign in.</Alert>
        <Codes codes={state.data.codes as string[]} />
        <a href="/account/security" className="text-sm text-brand-600 hover:underline">I&apos;ve saved them</a>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-3" noValidate>
      <CodeInput err={state.fieldErrors?.code} label="Enter the 6-digit code the app shows" />
      <FormMessage state={state} />
      <Submit pendingText="Checking…">Turn on</Submit>
    </form>
  );
}

export function RecoveryCodes() {
  const [state, action] = useActionState(recoveryCodesAction, {});
  if (state.ok && Array.isArray(state.data?.codes)) return <Codes codes={state.data.codes as string[]} />;
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" noValidate>
      <CodeInput err={state.fieldErrors?.code} />
      <Submit variant="secondary" pendingText="Making…">Make new recovery codes</Submit>
      <div className="w-full"><FormMessage state={state} /></div>
    </form>
  );
}

export function DisableMfa() {
  const [state, action] = useActionState(disableMfaAction, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" noValidate>
      <Field label="Password" htmlFor="mfa-password" error={state.fieldErrors?.password}>
        <input id="mfa-password" name="password" type="password" autoComplete="current-password" aria-invalid={Boolean(state.fieldErrors?.password)} className={`${inputClass} max-w-56`} />
      </Field>
      <CodeInput err={state.fieldErrors?.code} label="Code or recovery code" />
      <Submit variant="danger" pendingText="Turning off…">Turn off</Submit>
      <div className="w-full"><FormMessage state={state} /></div>
    </form>
  );
}

export function EmailPrefs({ on, hasEmail, smtp }: { on: boolean; hasEmail: boolean; smtp: boolean }) {
  const [state, action] = useActionState(emailPrefsAction, {});
  return (
    <form action={action} className="space-y-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="emailNotifications" defaultChecked={on} disabled={!hasEmail || !smtp} /> Email me a copy of my notifications
      </label>
      {!hasEmail && <p className="text-xs text-muted">Your account has no email address. Ask an administrator to add one.</p>}
      {hasEmail && !smtp && <p className="text-xs text-muted">Email isn&apos;t set up on this portal yet; notifications stay in the bell.</p>}
      <FormMessage state={state} />
      {hasEmail && smtp && <Submit variant="secondary">Save</Submit>}
    </form>
  );
}
