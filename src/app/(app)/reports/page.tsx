import Link from "next/link";
import { requireActor } from "@/server/request";
import { REPORT_GROUPS, visibleReports } from "@/server/services/reports";
import { Card, EmptyState, PageHeader } from "@/components/ui";

export const metadata = { title: "Reports" };

export default async function ReportsPage() {
  const actor = await requireActor("reports:view");
  const list = visibleReports(actor);
  return (
    <>
      <PageHeader title="Reports" subtitle="Every report filters by location, category, period and search, exports to Excel or CSV, and links each row back to the asset." />
      {list.length === 0 ? (
        <Card>
          <EmptyState title="No reports available to you">Your role can open reports but none of the areas they cover. Ask an administrator.</EmptyState>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {REPORT_GROUPS.map((g) => {
            const items = list.filter((r) => r.group === g);
            if (!items.length) return null;
            return (
              <Card key={g} title={g}>
                <ul className="divide-y divide-line">
                  {items.map((r) => (
                    <li key={r.key} className="py-2.5 first:pt-0 last:pb-0">
                      <Link href={`/reports/${r.key}`} className="font-medium text-brand-600 hover:underline">{r.title}</Link>
                      <p className="text-sm text-muted">{r.description}</p>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
