import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getMaintenanceSettings } from "@/server/services/work-orders";
import { Card, PageHeader } from "@/components/ui";
import { MaintenanceSettingsForm } from "@/components/maintenance-forms";

export const metadata = { title: "Maintenance Settings" };

export default async function MaintenanceSettingsPage() {
  const actor = await requireActor("settings:manage");
  const s = await getMaintenanceSettings(db, actor.orgId);
  return (
    <>
      <PageHeader title="Maintenance Settings" subtitle="How work orders are verified and when PPM work orders are raised. Changes are audited." />
      <Card>
        <MaintenanceSettingsForm selfVerify={s.selfVerify} ppmLeadDays={s.ppmLeadDays} />
      </Card>
    </>
  );
}
