"use client";
import { useActionState } from "react";
import { mfaLoginAction } from "@/app/actions/auth";
import { FormMessage, Submit } from "@/components/forms";
import { Field, inputClass } from "@/components/ui";

export function MfaForm({ next }: { next?: string | null }) {
  const [state, action] = useActionState(mfaLoginAction, {});
  const err = state.fieldErrors?.code;
  return (
    <form action={action} className="space-y-4" noValidate>
      {next && <input type="hidden" name="next" value={next} />}
      <Field label="Code" htmlFor="code" error={err}>
        <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus aria-invalid={Boolean(err)} className={`${inputClass} text-center font-mono text-lg tracking-widest`} />
      </Field>
      <FormMessage state={state} />
      <Submit className="w-full" pendingText="Checking…">Verify</Submit>
    </form>
  );
}
