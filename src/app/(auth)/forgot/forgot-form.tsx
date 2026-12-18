"use client";
import { useActionState } from "react";
import { forgotPasswordAction } from "@/app/actions/auth";
import { FormMessage, Submit } from "@/components/forms";
import { Field, inputClass } from "@/components/ui";

export function ForgotForm() {
  const [state, action] = useActionState(forgotPasswordAction, {});
  const err = state.fieldErrors?.identifier;
  return (
    <form action={action} className="space-y-4" noValidate>
      <Field label="User ID, employee ID or email" htmlFor="identifier" error={err}>
        <input id="identifier" name="identifier" autoComplete="username" autoCapitalize="none" spellCheck={false} aria-invalid={Boolean(err)} className={inputClass} autoFocus />
      </Field>
      <FormMessage state={state} />
      <Submit className="w-full" pendingText="Sending…">Send reset link</Submit>
    </form>
  );
}
