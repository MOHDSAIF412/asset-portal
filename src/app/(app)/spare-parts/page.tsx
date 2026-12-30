import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { CENTRAL_STORE, listSpareParts, parseStockQuery } from "@/server/services/stock";
import { stockFormOptions } from "@/server/services/stock-form-options";
import { Badge, Card, EmptyState, PageHeader, Pagination, Stat, StatStrip, Table, td, th } from "@/components/ui";
import { FilterBar, filterSelect } from "@/components/filter-bar";
import { Place } from "@/components/place";
import { SparePartDialog } from "@/components/stock-forms";
import { quantity } from "@/lib/domain";

export const metadata = { title: "Spare parts" };

export default async function SparePartsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActor("stock:view");
  const q = parseStockQuery(await searchParams);
  const [res, form] = await Promise.all([listSpareParts(db, actor, q), stockFormOptions(db, actor)]);
  const add = actor.permissions.has("stock:create") && <SparePartDialog {...form} />;
  const filtered = Boolean(q.q || q.categoryId || q.show !== "active");
  const href = (page: number) => {
    const u = new URLSearchParams(Object.entries({ ...q, page: String(page) }).filter(([, v]) => v) as [string, string][]);
    return `/spare-parts?${u}`;
  };
  return (
    <>
      <PageHeader title="Spare parts" actions={add} />
      {res.totals.parts > 0 && (
        <StatStrip>
          <Stat label="Parts" value={res.totals.parts.toLocaleString()} href="/spare-parts" />
          <Stat label="Below minimum" value={res.totals.short.toLocaleString()} alert={res.totals.short > 0} href="/spare-parts?show=short" />
          {res.totals.noMinimum > 0 && <Stat label="No minimum set" value={res.totals.noMinimum.toLocaleString()} />}
        </StatStrip>
      )}
      <Card pad={false}>
        <FilterBar q={q.q ?? ""} placeholder="Name, number, shelf…" active={[q.show !== "active", q.categoryId].filter(Boolean).length} clearHref={filtered ? "/spare-parts" : undefined}>
          <select name="show" defaultValue={q.show} aria-label="Show" className={filterSelect}>
            <option value="active">All parts</option>
            <option value="short">Below minimum</option>
            <option value="retired">Retired</option>
          </select>
          {form.categories.length > 0 && (
            <select name="categoryId" defaultValue={q.categoryId ?? ""} aria-label="Asset type" className={filterSelect}>
              <option value="">Asset type: all</option>
              {form.categories.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          )}
        </FilterBar>
        {res.rows.length === 0 ? (
          filtered ? (
            <EmptyState title={q.show === "short" && !q.q && !q.categoryId ? "Nothing is below its minimum" : "No parts match"} />
          ) : (
            <EmptyState title="No spare parts yet">Add the parts you keep, with the number in stock and the minimum to hold.</EmptyState>
          )
        ) : (
          <>
            <Table stack>
              <thead>
                <tr>
                  <th className={th}>Part</th>
                  <th className={th}>In stock</th>
                  <th className={th}>Minimum</th>
                  <th className={th}>Kept at</th>
                  <th className={th}>For</th>
                </tr>
              </thead>
              <tbody>
                {res.rows.map((r) => {
                  const short = r.active && r.minLevel != null && r.onHand < r.minLevel;
                  return (
                    <tr key={r.id}>
                      <td className={`${td} min-w-56`}>
                        <Link href={`/spare-parts/${r.id}`} className="font-semibold hover:text-brand-600">{r.name}</Link>
                        <div className="font-mono text-[13px] text-muted">{r.code}</div>
                      </td>
                      <td className={td} data-label="In stock">
                        <span className="font-semibold tabular-nums">{quantity(r.onHand, r.unit)}</span>
                        {short && <div className="mt-1"><Badge tone={r.onHand === 0 ? "red" : "amber"}>{r.onHand === 0 ? "None left" : `${quantity(r.minLevel! - r.onHand, r.unit)} short`}</Badge></div>}
                      </td>
                      <td className={`${td} tabular-nums`} data-label="Minimum">{r.minLevel == null ? "—" : quantity(r.minLevel, r.unit)}</td>
                      <td className={`${td} max-w-60`} data-label="Kept at">
                        {r.store ? <Place label={r.store} /> : <span className="text-[13px]">{CENTRAL_STORE}</span>}
                        {r.shelf && <div className="text-[13px] text-muted">Shelf {r.shelf}</div>}
                      </td>
                      <td className={td} data-label="For">{r.category ?? "Any"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination page={res.page} pageSize={res.pageSize} total={res.total} href={href} />
          </>
        )}
      </Card>
    </>
  );
}
