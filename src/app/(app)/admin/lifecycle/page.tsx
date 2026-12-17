import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { loadEngineSettings } from "@/server/services/lifecycle";
import { PageHeader } from "@/components/ui";
import { EngineSettingsForm, ResetEngineSettings } from "@/components/engine-settings-form";

export const metadata = { title: "Lifecycle Settings" };

export default async function LifecycleSettings() {
  const actor = await requireActor("settings:manage");
  const s = await loadEngineSettings(db, actor.orgId);
  return (
    <>
      <PageHeader
        title="Lifecycle Settings"
        subtitle="How the engine scores health and recommends replacement. Design lives are set per category under Categories & Types."
        actions={<ResetEngineSettings />}
      />
      <EngineSettingsForm s={s} />
      <p className="mt-4 text-xs text-muted">
        Design lives are indicative values in the spirit of CIBSE Guide M and ASHRAE service-life tables; check them against your own portfolio. The environment factors are an assumption, not a published standard. Every change is recorded in the audit log.
      </p>
    </>
  );
}
