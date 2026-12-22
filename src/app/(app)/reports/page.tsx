import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requireActor } from "@/server/request";
import { REPORT_GROUPS, visibleReports } from "@/server/services/reports";
import { Card, EmptyState, PageHeader } from "@/components/ui";

export const metadata = { title: "Reports" };

export default async function ReportsPage() {
  const actor = await requireActor("reports:view");
  const list = visibleReports(actor);
  return (
    <>
      <PageHeader title="Reports" />
      {list.length === 0 ? (
        <Card>
          <EmptyState title="No reports available to you">Your role can open reports but none of the areas they cover. Ask an administrator.</EmptyState>
        </Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {REPORT_GROUPS.map((g) => {
            const items = list.filter((r) => r.group === g);
            if (!items.length) return null;
            return (
              <Card key={g} title={g}>
                <ul className="-mx-2">
                  {items.map((r) => (
                    <li key={r.key}>
                      <Link href={`/reports/${r.key}`} className="group flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-slate-50">
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold group-hover:text-brand-600">{r.title}</span>
                          <span className="block text-[13px] text-muted">{r.description}</span>
                        </span>
                        <ChevronRight size={16} className="shrink-0 text-slate-400 group-hover:text-brand-600" aria-hidden />
                      </Link>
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
