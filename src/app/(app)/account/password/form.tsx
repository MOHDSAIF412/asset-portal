"use client";
import { useActionState } from "react";
import { changePasswordAction } from "@/app/actions/auth";
import { FormMessage, Submit, TextInput } from "@/components/forms";

export function ChangePasswordForm() {
  const [state, action] = useActionState(changePasswordAction, {});
  return (
    <form action={action} className="max-w-sm space-y-4">
      <TextInput name="current" label="Current password" type="password" autoComplete="current-password" state={state} />
      <TextInput name="password" label="New password" type="password" autoComplete="new-password" state={state} hint="At least 10 characters, with a letter and a number." />
      <TextInput name="confirm" label="Confirm new password" type="password" autoComplete="new-password" state={state} />
      <FormMessage state={state} />
      <Submit>Change password</Submit>
    </form>
  );
}
