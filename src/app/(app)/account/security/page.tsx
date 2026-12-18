import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { users } from "@/db/schema";
import { requireActor } from "@/server/request";
import { mfaStatus, pendingMfaSetup } from "@/server/services/mfa";
import { smtpConfigured } from "@/server/services/email";
import { SECRETS_HINT } from "@/server/secrets";
import { Alert, Card, PageHeader } from "@/components/ui";
import { ConfirmMfa, DisableMfa, EmailPrefs, RecoveryCodes, StartMfa } from "@/components/account-forms";

export const metadata = { title: "Security and notifications" };

export default async function SecurityPage({ searchParams }: { searchParams: Promise<{ recovery?: string }> }) {
  const actor = await requireActor();
  const sp = await searchParams;
  const st = await mfaStatus(db, actor);
  const pending = st.enabled ? null : await pendingMfaSetup(db, actor);
  const [u] = await db.select({ email: users.email, on: users.emailNotifications }).from(users).where(eq(users.id, actor.userId));
  return (
    <>
      <PageHeader title="Security and notifications" subtitle="Two-factor sign-in and how the portal contacts you." />
      <div className="space-y-4">
        {sp.recovery && st.enabled && (
          <Alert tone="amber">You signed in with a recovery code. You have {st.recoveryLeft} left; make new ones below if that&apos;s getting low.</Alert>
        )}
        <Card title="Two-factor sign-in">
          {!st.available ? (
            <p className="text-sm text-muted">Not available yet: the server has no encryption secret. Ask your administrator. ({SECRETS_HINT})</p>
          ) : st.enabled ? (
            <div className="space-y-5">
              <p className="text-sm">
                <span className="font-medium text-emerald-700">On</span> since {st.enabledAt!.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dubai" })}. {st.recoveryLeft} recovery code{st.recoveryLeft === 1 ? "" : "s"} left.
              </p>
              <div>
                <h3 className="mb-2 text-sm font-medium">Recovery codes</h3>
                <RecoveryCodes />
              </div>
              <div className="border-t border-line pt-4">
                <h3 className="mb-2 text-sm font-medium">Turn off</h3>
                <DisableMfa />
              </div>
            </div>
          ) : pending ? (
            <div className="grid gap-5 sm:grid-cols-[auto_1fr]">
              <div className="w-48 rounded-md border border-line bg-white p-2" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: pending.qrSvg }} />
              <div className="space-y-3 text-sm">
                <ol className="list-decimal space-y-1 pl-5">
                  <li>Open an authenticator app (Microsoft Authenticator, Google Authenticator, 1Password…).</li>
                  <li>Scan the QR code, or type this key: <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs" data-testid="mfa-secret">{pending.secret}</code></li>
                  <li>Enter the code it shows.</li>
                </ol>
                <ConfirmMfa />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted">Off. With it on, signing in needs your password and a code from an app on your phone, so a stolen password alone isn&apos;t enough.</p>
              <StartMfa />
            </div>
          )}
        </Card>
        <Card title="Email notifications">
          <EmailPrefs on={u.on} hasEmail={Boolean(u.email)} smtp={smtpConfigured()} />
        </Card>
      </div>
    </>
  );
}
