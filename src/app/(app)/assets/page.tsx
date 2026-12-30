import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listAssets, parseListQuery } from "@/server/services/assets";
import { listNodes } from "@/server/services/locations";
import { listCategories } from "@/server/services/categories";
import { Badge, Card, cx, EmptyState, LinkButton, PageHeader, Pagination, Table, td, th, inputClass, btnClass } from "@/components/ui";
import { ConditionBadge, CriticalityBadge, OpStatus } from "@/components/status";
import { codeAndName, CONDITION, CRITICALITY, LIFECYCLE_STAGE, MAINTENANCE_CLASS, OPERATIONAL_STATUS } from "@/lib/domain";
import { formatAge } from "@/lib/dates";
import { RECOMMENDATION_LABEL, STAGE_LABEL, type Stage } from "@/lib/engine";
import { HealthPill, RecBadge } from "@/components/health";
import { Place, shortPlace } from "@/components/place";
import { refreshStale } from "@/server/services/lifecycle";

export const metadata = { title: "Asset register" };

type SP = Record<string, string | string[] | undefined>;

export default async function AssetsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requireActor("assets:view");
  const sp = await searchParams;
  const q = parseListQuery(sp);
  // Age moves daily; re-score anything last scored before today so health sorts and filters are current.
  await refreshStale(db, actor.orgId);
  const [res, nodes, cats] = await Promise.all([listAssets(db, actor, q), listNodes(db, actor), actor.permissions.has("categories:view") ? listCategories(db, actor) : Promise.resolve([])]);
  const params = (over: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) if (v !== undefined && v !== "" && !(k === "page" && v === 1) && !(k === "pageSize" && v === 50) && !(k === "archived" && v === "exclude") && !(k === "sort" && v === "assetCode") && !(k === "dir" && v === "asc")) u.set(k, String(v));
    const s = u.toString();
    return s ? `?${s}` : "";
  };
  const sortLink = (col: typeof q.sort, label: string) => {
    const active = q.sort === col;
    const dir = active && q.dir === "asc" ? "desc" : "asc";
    return (
      <Link href={`/assets${params({ sort: col, dir, page: 1 })}`} className="inline-flex items-center gap-1 hover:text-ink">
        {label}
        {active && <span aria-hidden>{q.dir === "asc" ? "▲" : "▼"}</span>}
      </Link>
    );
  };
  const showHealth = actor.permissions.has("lifecycle:view");
  const canExport = actor.permissions.has("assets:export") || actor.permissions.has("import_export:export");
  const exportQs = params({ page: undefined, pageSize: undefined }).replace(/^\?/, "");
  const sel = (name: string, label: string, opts: Record<string, string>, value?: string) => (
    <select name={name} defaultValue={value ?? ""} aria-label={label} className={inputClass}>
      <option value="">{label}: all</option>
      {Object.entries(opts).map(([k, l]) => (
        <option key={k} value={k}>{l}</option>
      ))}
    </select>
  );
  const anyFilter = Boolean(q.criticalEquipment || q.warranty || q.missing || q.q || q.locationId || q.categoryId || q.maintenanceClass || q.operationalStatus || q.condition || q.criticality || q.lifecycleStage || q.recommendation || q.stage || q.replacementYear || q.archived !== "exclude");
  const more = [q.criticality, q.maintenanceClass, q.lifecycleStage, q.recommendation, q.archived !== "exclude" && q.archived].filter(Boolean).length;
  const chosen = more + [q.locationId, q.categoryId, q.operationalStatus, q.condition].filter(Boolean).length;
  return (
    <>
      <PageHeader
        title="Asset register"
        subtitle={`${res.total.toLocaleString()} asset${res.total === 1 ? "" : "s"}${anyFilter ? " match the filters" : ""}${q.criticalEquipment ? " · critical equipment" : ""}${q.warranty ? ` · warranty ${q.warranty}` : ""}${q.missing ? ` · missing ${q.missing}` : ""}${q.stage ? ` · ${STAGE_LABEL[q.stage as Stage] ?? q.stage}` : ""}${q.replacementYear ? ` · replace by ${q.replacementYear}` : ""}`}
        actions={
          <>
            {canExport && (
              <>
                <a className={btnClass("secondary")} href={`/api/export/assets?format=xlsx${exportQs ? `&${exportQs}` : ""}`}>Export Excel</a>
                <a className={cx(btnClass("secondary"), "max-sm:hidden")} href={`/api/export/assets?format=csv${exportQs ? `&${exportQs}` : ""}`}>Export CSV</a>
              </>
            )}
            {res.total > 0 && q.archived !== "only" && <LinkButton className="max-sm:hidden" href={`/assets/labels${params({ page: undefined, pageSize: undefined, archived: undefined, sort: undefined, dir: undefined })}`}>QR labels</LinkButton>}
            {actor.permissions.has("import_export:view") && <LinkButton href="/assets/import">Import</LinkButton>}
            {actor.permissions.has("assets:create") && <LinkButton variant="primary" href="/assets/new">Add asset</LinkButton>}
          </>
        }
      />
      <Card pad={false}>
        <form className="group/f border-b border-line p-4" action="/assets">
          {q.criticalEquipment && <input type="hidden" name="criticalEquipment" value={q.criticalEquipment} />}
          {q.warranty && <input type="hidden" name="warranty" value={q.warranty} />}
          {q.missing && <input type="hidden" name="missing" value={q.missing} />}
          {q.stage && <input type="hidden" name="stage" value={q.stage} />}
          {q.replacementYear && <input type="hidden" name="replacementYear" value={q.replacementYear} />}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,1fr))_auto]">
          <input name="q" defaultValue={q.q} placeholder="Code, name, serial or tag" aria-label="Search" className={inputClass} />
          <label className={`${btnClass("secondary")} cursor-pointer has-[:checked]:bg-slate-100 has-[:focus-visible]:outline-2 sm:hidden`}>
            <input type="checkbox" className="sr-only" id="showFilters" /> Filters{chosen ? ` (${chosen})` : ""}
          </label>
          <div className="contents max-sm:hidden max-sm:group-has-[#showFilters:checked]/f:contents">
          <select name="locationId" defaultValue={q.locationId ?? ""} aria-label="Location" className={inputClass}>
            <option value="">Location: all</option>
            {nodes.map((n) => (
              <option key={n.id} value={n.id} disabled={!n.inScope}>
                {"\u00A0\u00A0".repeat(n.path.split("/").filter(Boolean).length - 1)}
                {codeAndName(n.code, n.name)}
              </option>
            ))}
          </select>
          <select name="categoryId" defaultValue={q.categoryId ?? ""} aria-label="Category" className={inputClass}>
            <option value="">Category: all</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.level === "category" ? "" : c.level === "subcategory" ? "\u00A0\u00A0" : "\u00A0\u00A0\u00A0\u00A0"}
                {c.name}
              </option>
            ))}
          </select>
          {sel("operationalStatus", "Status", OPERATIONAL_STATUS, q.operationalStatus)}
          {sel("condition", "Condition", CONDITION, q.condition)}
          </div>
          <div className={cx("col-span-full flex gap-2 sm:col-span-1", !anyFilter && "max-sm:hidden max-sm:group-has-[#showFilters:checked]/f:flex")}>
            <button className={btnClass("primary")}>Apply</button>
            {anyFilter && <Link className={btnClass("ghost")} href="/assets">Clear</Link>}
          </div>
          </div>
          <details className="group mt-3 max-sm:hidden max-sm:group-has-[#showFilters:checked]/f:block" open={Boolean(more)}>
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[13px] font-medium text-brand-600 hover:text-brand-700">
              <ChevronRight size={15} className="transition-transform group-open:rotate-90" aria-hidden /> More filters{more ? ` (${more})` : ""}
            </summary>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {sel("criticality", "Criticality", CRITICALITY, q.criticality)}
              {sel("maintenanceClass", "Class", MAINTENANCE_CLASS, q.maintenanceClass)}
              {sel("lifecycleStage", "Stage", LIFECYCLE_STAGE, q.lifecycleStage)}
              {showHealth && sel("recommendation", "Recommendation", RECOMMENDATION_LABEL, q.recommendation)}
              {actor.permissions.has("assets:delete") && sel("archived", "Archived", { include: "Include archived", only: "Archived only" }, q.archived === "exclude" ? "" : q.archived)}
            </div>
          </details>
        </form>
        {res.rows.length === 0 ? (
          <EmptyState title={anyFilter ? "No assets match these filters" : "No assets yet"} action={!anyFilter && actor.permissions.has("assets:create") ? <LinkButton variant="primary" href="/assets/new">Add the first asset</LinkButton> : undefined}>
            {anyFilter ? "Try widening the filters or clearing the search." : "Add assets one at a time or import your register from Excel."}
          </EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-line xl:hidden">
              {res.rows.map((a) => (
                <li key={a.id}>
                  <Link href={`/assets/${a.id}`} className="block px-5 py-3.5 hover:bg-slate-50 md:flex md:items-center md:justify-between md:gap-6">
                    <div className="min-w-0 space-y-0.5">
                    <div className="flex items-start justify-between gap-2 md:justify-start md:gap-3">
                      <span className="font-medium">{a.name}</span>
                      <span className="shrink-0 font-mono text-[13px] text-brand-600">{a.assetCode}</span>
                    </div>
                    <div className="text-[13px] text-muted">{shortPlace(a.locationLabel)}</div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 md:mt-0 md:max-w-72 md:shrink-0 md:justify-end">
                      {/* In service and keep in service are the normal case, so a card only says otherwise. */}
                      {a.operationalStatus !== "in_service" && <OpStatus v={a.operationalStatus} />}
                      {showHealth && a.recommendation && a.recommendation !== "maintain" && <RecBadge r={a.recommendation} />}
                      <ConditionBadge v={a.condition} />
                      <CriticalityBadge v={a.criticality} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden xl:block">
            <Table className="table-fixed">
              {/* Fixed widths: long names and locations are cut with a tooltip instead of pushing Age off the card. */}
              <colgroup>
                {["", "14%", "17%", "12.5%", "10%", ...(showHealth ? ["15.5%"] : []), "9.5%"].map((w, i) => <col key={i} style={w ? { width: w } : undefined} />)}
              </colgroup>
              <thead>
                <tr>
                  <th className={th}><span className="flex gap-4">{sortLink("name", "Asset")}{sortLink("assetCode", "Code")}</span></th>
                  <th className={th}>{sortLink("category", "Category")}</th>
                  <th className={th}>Location</th>
                  <th className={th}><span className="flex gap-2.5">{sortLink("condition", "Condition")}{sortLink("operationalStatus", "Status")}</span></th>
                  <th className={th}>{sortLink("criticality", "Criticality")}</th>
                  {showHealth && <th className={th}>{sortLink("health", "Health")}</th>}
                  <th className={`${th} text-right`}>Age</th>
                </tr>
              </thead>
              <tbody>
                {res.rows.map((a) => (
                  <tr key={a.id}>
                    <td className={td}>
                      <Link href={`/assets/${a.id}`} className="font-semibold hover:text-brand-600">{a.name}</Link>
                      {a.archivedAt && <span className="ml-2"><Badge tone="red">Archived</Badge></span>}
                      <div className="truncate text-[13px] text-muted"><Link href={`/assets/${a.id}`} tabIndex={-1} className="mr-2 whitespace-nowrap font-mono text-brand-600 hover:underline">{a.assetCode}</Link>{[a.maintenanceClass === "non_maintainable" && MAINTENANCE_CLASS.non_maintainable, a.manufacturer, a.modelNumber].filter(Boolean).join(", ")}</div>
                    </td>
                    <td className={td}>
                      {a.categoryName}
                      {(a.subcategoryName || a.typeName) && <div className="truncate text-[13px] text-muted">{[a.subcategoryName, a.typeName].filter(Boolean).join(" › ")}</div>}
                    </td>
                    <td className={td}><Place label={a.locationLabel} /></td>
                    <td className={td}>
                      <ConditionBadge v={a.condition} />
                      <div className="mt-1 text-[13px] text-muted">{a.operationalStatus === "in_service" ? "In service" : <OpStatus v={a.operationalStatus} />}</div>
                    </td>
                    <td className={td}><CriticalityBadge v={a.criticality} /></td>
                    {showHealth && (
                      <td className={`${td} space-y-1`}>
                        <HealthPill h={a.health} />
                        {a.recommendation && <div><RecBadge r={a.recommendation} /></div>}
                      </td>
                    )}
                    <td className={`${td} whitespace-nowrap text-right`}>{formatAge(a.ageYears)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            </div>
            <Pagination page={res.page} pageSize={res.pageSize} total={res.total} href={(p) => `/assets${params({ page: p })}`} />
          </>
        )}
      </Card>
    </>
  );
}
