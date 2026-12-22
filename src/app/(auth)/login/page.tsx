import { redirect } from "next/navigation";
import { getActor } from "@/server/request";
import { Alert } from "@/components/ui";
import { LoginForm } from "./login-form";
import Link from "next/link";
import { smtpConfigured } from "@/server/services/email";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ set?: string }> }) {
  if (await getActor()) redirect("/");
  const sp = await searchParams;
  return (
    <>
      <h1 className="mb-2 text-[32px] font-semibold leading-tight tracking-[-0.02em]">Sign in</h1>
      <p className="mb-7 text-sm text-muted">With the user ID or employee ID from your administrator.</p>
      {sp.set && (
        <div className="mb-4">
          <Alert tone="green">Password set. Sign in with your new password.</Alert>
        </div>
      )}
      <LoginForm />
      <p className="mt-6 text-sm text-muted">
        {smtpConfigured() ? (
          <Link href="/forgot" className="text-brand-600 hover:underline">Forgot your password?</Link>
        ) : (
          "Forgot your password? Ask your administrator for a reset link."
        )}
      </p>
    </>
  );
}
