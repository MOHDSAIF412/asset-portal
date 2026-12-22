import Link from "next/link";
import { db } from "@/server/db";
import { peekUserToken } from "@/server/auth/core";
import { SetPasswordForm } from "@/components/set-password-form";
import { Alert } from "@/components/ui";

export const metadata = { title: "Activate account" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid = Boolean(await peekUserToken(db, token, "invite"));
  return (
    <>
      <h1 className="mb-2 text-[32px] font-semibold leading-tight tracking-[-0.02em]">Activate your account</h1>
      {valid ? (
        <>
          <p className="mb-5 text-sm text-muted">Set a password to finish setting up your account.</p>
          <SetPasswordForm token={token} purpose="invite" />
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
