"use client";
import { useActionState } from "react";
import { setPasswordFromTokenAction } from "@/app/actions/auth";
import { Submit, FormMessage, TextInput } from "./forms";

export function SetPasswordForm({ token, purpose }: { token: string; purpose: "invite" | "reset" }) {
  const [state, action] = useActionState(setPasswordFromTokenAction, {});
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="purpose" value={purpose} />
      <TextInput name="password" label="New password" type="password" autoComplete="new-password" state={state} hint="At least 10 characters, with a letter and a number." />
      <TextInput name="confirm" label="Confirm password" type="password" autoComplete="new-password" state={state} />
      <FormMessage state={state} />
      <Submit className="w-full">{purpose === "invite" ? "Activate account" : "Set password"}</Submit>
    </form>
  );
}
