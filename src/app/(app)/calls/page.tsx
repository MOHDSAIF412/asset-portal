import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { canSeeCalls, listCalls, parseCallQuery, syncState } from "@/server/services/cafm-calls";
import { Alert, Badge, Card, EmptyState, PageHeader, Pagination, Stat, StatStrip, Table, td, th } from "@/components/ui";
import { FilterBar, filterSelect } from "@/components/filter-bar";
import { ReadCafmButton } from "@/components/call-forms";
import { callState, gulfDay } from "@/lib/cafm";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "CAFM calls" };
const stamp = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" });

export default async function CallsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActor("maintenance:view");
  if (!canSeeCalls(actor)) redirect("/forbidden");
  const q = parseCallQuery(await searchParams);
  const [res, state] = await Promise.all([listCalls(db, actor, q), syncState(db, actor)]);
  const href = (page: number) => `/calls?${new URLSearchParams(Object.entries({ ...q, page: String(page) }).filter(([, v]) => v) as [string, string][])}`;
  return (
    <>
      <PageHeader
        title="CAFM calls"
        subtitle={state.lastRead ? `Reactive calls, last read ${stamp(state.lastRead)}` : "Reactive calls read from the CAFM"}
        actions={!state.off && actor.permissions.has("maintenance:edit") && <ReadCafmButton />}
      />
      {state.off && <div className="mb-5"><Alert tone="amber">{state.off}</Alert></div>}
      {!state.off && state.error && <div className="mb-5"><Alert>Last read failed: {state.error}</Alert></div>}
      {res.totals.all > 0 && (
        <StatStrip>
          <Stat label="To match with equipment" value={res.totals.todo.toLocaleString()} href="/calls?show=todo" />
          <Stat label="Still open in the CAFM" value={res.totals.open.toLocaleString()} href="/calls?show=open" />
          <Stat label="All calls" value={res.totals.all.toLocaleString()} href="/calls?show=all" />
        </StatStrip>
      )}
      <Card pad={false}>
        <FilterBar q={q.q ?? ""} placeholder="Number, job, place…" active={q.show === "todo" ? 0 : 1} clearHref={q.q || q.show !== "todo" ? "/calls" : undefined}>
          <select name="show" defaultValue={q.show} aria-label="Show" className={filterSelect}>
            <option value="todo">To match with equipment</option>
            <option value="open">Still open</option>
            <option value="all">All calls</option>
          </select>
        </FilterBar>
        {res.rows.length === 0 ? (
          <EmptyState title={res.totals.all === 0 ? "No calls yet" : q.q ? "No calls match" : "Nothing here"} />
        ) : (
          <>
            <Table stack>
              <thead>
                <tr>
                  <th className={th}>Call</th>
                  <th className={th}>Place in the CAFM</th>
                  <th className={th}>Reported</th>
                  <th className={th}>Status</th>
                  <th className={th}>Equipment</th>
                </tr>
              </thead>
              <tbody>
                {res.rows.map(({ call, place, path, assetCode }) => (
                  <tr key={call.id}>
                    <td className={`${td} min-w-56`}>
                      <Link href={`/calls/${call.id}`} className="font-semibold hover:text-brand-600" dir="auto">{call.title}</Link>
                      <div className="font-mono text-[13px] text-muted">{call.number}</div>
                    </td>
                    <td className={`${td} max-w-72 text-[13px]`} data-label="Place">
                      {place ? place.name ?? place.reference : "Not given"}
                      {place && <div className="text-muted">{path ? place.reference : `${place.reference}, no portal location yet`}</div>}
                    </td>
                    <td className={`${td} whitespace-nowrap`} data-label="Reported">{formatDate(gulfDay(call.reportedAt))}</td>
                    <td className={td} data-label="Status"><Badge tone={callState(call.status) === "done" ? "green" : callState(call.status) === "open" ? "blue" : "gray"}>{call.status}</Badge></td>
                    <td className={td} data-label="Equipment">{assetCode ?? (call.noAsset ? <span className="text-muted">None</span> : "—")}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={res.page} pageSize={res.pageSize} total={res.total} href={href} />
          </>
        )}
      </Card>
    </>
  );
}
