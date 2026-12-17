import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listAudit } from "@/server/services/audit-log";
import { Card, EmptyState, PageHeader, Pagination, Table, btnClass, inputClass, td, th } from "@/components/ui";

export const metadata = { title: "Audit Log" };
const ENTITIES = ["asset", "user", "role", "location", "location_level", "category", "discipline", "import"];

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireActor("audit:view");
  const sp = await searchParams;
  const res = await listAudit(db, actor, sp);
  const qs = (page: number) => {
    const u = new URLSearchParams(Object.entries({ ...sp, page: String(page) }).filter(([, v]) => v) as [string, string][]);
    return `/admin/audit?${u}`;
  };
  const link = (type: string, id: string | null) => (id && type === "asset" ? `/assets/${id}` : id && type === "user" ? `/admin/users/${id}` : null);
  return (
    <>
      <PageHeader title="Audit Log" subtitle="Every important change, sign-in and export. Entries cannot be edited or deleted." />
      <Card pad={false}>
        <form className="grid gap-2 border-b border-line p-3 sm:grid-cols-2 lg:grid-cols-5">
          <input name="q" defaultValue={sp.q} placeholder="Search summary or action" className={inputClass} aria-label="Search" />
          <select name="entityType" defaultValue={sp.entityType ?? ""} className={inputClass} aria-label="Record type">
            <option value="">All record types</option>
            {ENTITIES.map((e) => <option key={e} value={e}>{e.replace("_", " ")}</option>)}
          </select>
          <input type="date" name="from" defaultValue={sp.from} className={inputClass} aria-label="From" />
          <input type="date" name="to" defaultValue={sp.to} className={inputClass} aria-label="To" />
          <button className={btnClass("primary")}>Filter</button>
        </form>
        {res.rows.length === 0 ? (
          <EmptyState title="No entries match" />
        ) : (
          <>
            <Table>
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
                      <td className={`${td} whitespace-nowrap text-xs text-muted`}>{r.createdAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Dubai" })}</td>
                      <td className={`${td} text-xs`}>{r.actorName ?? "System"}{r.actorCode && <div className="font-mono text-muted">{r.actorCode}</div>}{r.ip && <div className="text-muted">{r.ip}</div>}</td>
                      <td className={`${td} font-mono text-xs`}>{r.action}</td>
                      <td className={`${td} text-sm`}>{href ? <Link className="text-brand-600 hover:underline" href={href}>{r.summary ?? r.entityId}</Link> : r.summary}</td>
                      <td className={`${td} text-xs`}>
                        {r.changes && (
                          <details>
                            <summary className="cursor-pointer text-brand-600">{Object.keys(r.changes).length} field(s)</summary>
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
