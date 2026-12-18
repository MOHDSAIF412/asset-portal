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
      <h1 className="mb-1 text-lg font-semibold">Sign in</h1>
      <p className="mb-5 text-sm text-muted">Use the User ID or employee ID your administrator gave you.</p>
      {sp.set && (
        <div className="mb-4">
          <Alert tone="green">Password set. Sign in with your new password.</Alert>
        </div>
      )}
      <LoginForm />
      <p className="mt-5 text-xs text-muted">
        {smtpConfigured() ? (
          <Link href="/forgot" className="text-brand-600 hover:underline">Forgot your password?</Link>
        ) : (
          "Forgot your password? Ask your administrator for a reset link."
        )}
      </p>
    </>
  );
}
