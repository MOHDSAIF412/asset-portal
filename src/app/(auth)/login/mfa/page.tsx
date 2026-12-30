import Link from "next/link";
import { redirect } from "next/navigation";
import { getActor, getMfaCookie } from "@/server/request";
import { scanReturn } from "@/lib/labels";
import { MfaForm } from "./mfa-form";

export const metadata = { title: "Two-factor sign-in" };

export default async function MfaPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = scanReturn((await searchParams).next);
  if (await getActor()) redirect(next ?? "/");
  if (!(await getMfaCookie())) redirect("/login");
  return (
    <>
      <h1 className="mb-2 text-[32px] font-semibold leading-tight tracking-[-0.02em]">Enter your code</h1>
      <p className="mb-5 text-sm text-muted">Open your authenticator app and enter the 6-digit code for Asset Portal. Lost your phone? Use one of your recovery codes.</p>
      <MfaForm next={next} />
      <p className="mt-5 text-xs text-muted">
        <Link href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"} className="text-brand-600 hover:underline">Start again</Link>. No codes left? Ask an administrator to switch two-factor sign-in off for your account.
      </p>
    </>
  );
}
