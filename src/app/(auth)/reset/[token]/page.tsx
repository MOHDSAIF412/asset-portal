import Link from "next/link";
import { db } from "@/server/db";
import { peekUserToken } from "@/server/auth/core";
import { SetPasswordForm } from "@/components/set-password-form";
import { Alert } from "@/components/ui";

export const metadata = { title: "Reset password" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid = Boolean(await peekUserToken(db, token, "reset"));
  return (
    <>
      <h1 className="mb-2 text-[32px] font-semibold leading-tight tracking-[-0.02em]">Choose a new password</h1>
      {valid ? (
        <>
          <p className="mb-5 text-sm text-muted">Your administrator issued a password reset.</p>
          <SetPasswordForm token={token} purpose="reset" />
        </>
      ) : (
        <div className="mt-4 space-y-4">
          <Alert>This link has expired or was already used. Ask your administrator for a new one.</Alert>
          <Link href="/login" className="text-sm text-brand-600">Go to sign in</Link>
        </div>
      )}
    </>
  );
}
