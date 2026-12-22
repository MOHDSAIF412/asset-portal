import Link from "next/link";
import { redirect } from "next/navigation";
import { getActor } from "@/server/request";
import { smtpConfigured } from "@/server/services/email";
import { ForgotForm } from "./forgot-form";

export const metadata = { title: "Forgot password" };

export default async function ForgotPage() {
  if (await getActor()) redirect("/");
  return (
    <>
      <h1 className="mb-2 text-[32px] font-semibold leading-tight tracking-[-0.02em]">Forgot your password?</h1>
      {smtpConfigured() ? (
        <>
          <p className="mb-5 text-sm text-muted">Enter your user ID, employee ID or email. If your account has an email address we will send a link to set a new password.</p>
          <ForgotForm />
        </>
      ) : (
        <p className="mb-2 text-sm text-muted">Email isn&apos;t set up on this portal, so ask your administrator for a reset link.</p>
      )}
      <p className="mt-5 text-xs"><Link href="/login" className="text-brand-600 hover:underline">Back to sign in</Link></p>
    </>
  );
}
