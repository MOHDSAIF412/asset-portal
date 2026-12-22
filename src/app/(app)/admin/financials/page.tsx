import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getFinancialSettings } from "@/server/services/financials";
import { Card, PageHeader } from "@/components/ui";
import { FinancialSettingsForm } from "@/components/finance-forms";

export const metadata = { title: "Financial rules" };

export default async function FinancialSettingsPage() {
  const actor = await requireActor("settings:manage");
  const s = await getFinancialSettings(db, actor.orgId);
  return (
    <>
      <PageHeader title="Financial rules" subtitle="Assumptions behind book value and the replacement forecast. Changes apply to every asset at once." />
      <Card>
        <FinancialSettingsForm residualValuePct={s.residualValuePct} costEscalationPct={s.costEscalationPct} />
      </Card>
    </>
  );
}
