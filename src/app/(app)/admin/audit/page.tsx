import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listAudit } from "@/server/services/audit-log";
import { Card, EmptyState, PageHeader, Pagination, Table, btnClass, inputClass, td, th } from "@/components/ui";

export const metadata = { title: "Audit Log" };
const ENTITIES = ["asset", "user", "role", "location", "location_level", "category", "discipline", "work_order", "spare_part", "import"];

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireActor("audit:view");
  const sp = await searchParams;
  const res = await listAudit(db, actor, sp);
  const qs = (page: number) => {
    const u = new URLSearchParams(Object.entries({ ...sp, page: String(page) }).filter(([, v]) => v) as [string, string][]);
    return `/admin/audit?${u}`;
  };
  const link = (type: string, id: string | null) => (id && type === "asset" ? `/assets/${id}` : id && type === "user" ? `/admin/users/${id}` : id && type === "spare_part" ? `/spare-parts/${id}` : null);
  return (
    <>
      <PageHeader title="Audit log" subtitle="Entries cannot be edited or deleted." />
      <Card pad={false}>
        <form className="grid grid-cols-2 gap-2 border-b border-line p-4 lg:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))_auto]">
          <input name="q" defaultValue={sp.q} placeholder="Search summary or action" className={`${inputClass} max-sm:col-span-2`} aria-label="Search" />
          <select name="entityType" defaultValue={sp.entityType ?? ""} className={`${inputClass} max-sm:col-span-2`} aria-label="Record type">
            <option value="">All record types</option>
            {ENTITIES.map((e) => <option key={e} value={e}>{e.replace("_", " ")}</option>)}
          </select>
          <input type="date" name="from" defaultValue={sp.from} className={inputClass} aria-label="From" />
          <input type="date" name="to" defaultValue={sp.to} className={inputClass} aria-label="To" />
          <button className={`${btnClass("primary")} max-lg:col-span-2`}>Filter</button>
        </form>
        {res.rows.length === 0 ? (
          <EmptyState title="No entries match" />
        ) : (
          <>
            <Table stack>
              <thead>
                <tr>
                  <th className={th}>When (Gulf time)</th>
                  <th className={th}>Who</th>
                  <th className={th}>Action</th>
                  <th className={th}>Summary</th>
                  <th className={th}>Changes</th>
                </tr>
              </thead>
              <tbody>
                {res.rows.map((r) => {
                  const href = link(r.entityType, r.entityId);
                  return (
                    <tr key={r.id} className="align-top">
                      <td className={`${td} whitespace-nowrap text-[13px] text-muted`} data-label="When">{r.createdAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Dubai" })}</td>
                      <td className={`${td} min-w-40 text-[13px]`} data-label="Who">{r.actorName ?? "System"}{(r.actorCode || r.ip) && <div className="text-muted">{[r.actorCode, r.ip].filter(Boolean).join(", ")}</div>}</td>
                      <td className={`${td} font-mono text-[13px]`} data-label="Action">{r.action}</td>
                      <td className={`${td} stack-first`}>{href ? <Link className="text-brand-600 hover:underline" href={href}>{r.summary ?? r.entityId}</Link> : r.summary}</td>
                      <td className={`${td} text-[13px]`}>
                        {r.changes && Object.keys(r.changes).length > 0 && (
                          <details>
                            <summary className="cursor-pointer text-brand-600">{Object.keys(r.changes).length} field{Object.keys(r.changes).length === 1 ? "" : "s"}</summary>
                            <ul className="mt-1 space-y-0.5">
                              {Object.entries(r.changes).map(([k, c]) => (
                                <li key={k}><span className="text-muted">{k}:</span> {JSON.stringify(c.from)} → {JSON.stringify(c.to)}</li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination page={res.page} pageSize={res.pageSize} total={res.total} href={qs} />
          </>
        )}
      </Card>
    </>
  );
}
