"use client";
import { useActionState } from "react";
import { loginAction } from "@/app/actions/auth";
import { Submit, FormMessage } from "@/components/forms";
import { Field, inputClass } from "@/components/ui";

export function LoginForm({ next }: { next?: string | null }) {
  const [state, action] = useActionState(loginAction, {});
  return (
    <form action={action} className="space-y-4">
      {next && <input type="hidden" name="next" value={next} />}
      <Field label="User ID, employee ID or email" htmlFor="identifier">
        <input id="identifier" name="identifier" autoComplete="username" autoCapitalize="none" spellCheck={false} required className={inputClass} autoFocus />
      </Field>
      <Field label="Password" htmlFor="password">
        <input id="password" name="password" type="password" autoComplete="current-password" required className={inputClass} />
      </Field>
      <FormMessage state={state} />
      <Submit className="w-full" pendingText="Signing in…">
        Sign in
      </Submit>
    </form>
  );
}
