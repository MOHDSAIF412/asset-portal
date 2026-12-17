import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listAssets, parseListQuery } from "@/server/services/assets";
import { listNodes } from "@/server/services/locations";
import { listCategories } from "@/server/services/categories";
import { Card, EmptyState, LinkButton, PageHeader, Pagination, Table, td, th, inputClass, btnClass } from "@/components/ui";
import { ClassBadge, ConditionBadge, CriticalityBadge, OpStatus } from "@/components/status";
import { CONDITION, CRITICALITY, LIFECYCLE_STAGE, MAINTENANCE_CLASS, OPERATIONAL_STATUS } from "@/lib/domain";
import { formatAge } from "@/lib/dates";
import { RECOMMENDATION_LABEL, STAGE_LABEL, type Stage } from "@/lib/engine";
import { HealthPill, RecBadge } from "@/components/health";
import { refreshStale } from "@/server/services/lifecycle";

export const metadata = { title: "Asset Register" };

type SP = Record<string, string | string[] | undefined>;

/**
 * Property first, then the last two levels ("Marina Heights › … › Basement 1 › Pump room").
 * The client and contract levels are the same on almost every row, so they are left to the tooltip.
 */
const shortLoc = (l: string) => {
  const parts = l.split(" › ");
  const rest = parts.length > 3 ? parts.slice(2) : parts;
  return rest.length > 3 ? `${rest[0]} › … › ${rest.slice(-2).join(" › ")}` : rest.join(" › ");
};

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
  return (
    <>
      <PageHeader
        title="Asset Register"
        subtitle={`${res.total.toLocaleString()} asset${res.total === 1 ? "" : "s"}${anyFilter ? " match the filters" : ""}${q.criticalEquipment ? " · critical equipment" : ""}${q.warranty ? ` · warranty ${q.warranty}` : ""}${q.missing ? ` · missing ${q.missing}` : ""}${q.stage ? ` · ${STAGE_LABEL[q.stage as Stage] ?? q.stage}` : ""}${q.replacementYear ? ` · replace by ${q.replacementYear}` : ""}`}
        actions={
          <>
            {canExport && (
              <>
                <a className={btnClass("secondary")} href={`/api/export/assets?format=xlsx${exportQs ? `&${exportQs}` : ""}`}>Export Excel</a>
                <a className={btnClass("secondary")} href={`/api/export/assets?format=csv${exportQs ? `&${exportQs}` : ""}`}>Export CSV</a>
              </>
            )}
            {actor.permissions.has("import_export:create") && <LinkButton href="/assets/import">Import</LinkButton>}
            {actor.permissions.has("assets:create") && <LinkButton variant="primary" href="/assets/new">Add asset</LinkButton>}
          </>
        }
      />
      <Card pad={false}>
        <form className="grid gap-2 border-b border-line p-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8" action="/assets">
          {q.criticalEquipment && <input type="hidden" name="criticalEquipment" value={q.criticalEquipment} />}
          {q.warranty && <input type="hidden" name="warranty" value={q.warranty} />}
          {q.missing && <input type="hidden" name="missing" value={q.missing} />}
          {q.stage && <input type="hidden" name="stage" value={q.stage} />}
          {q.replacementYear && <input type="hidden" name="replacementYear" value={q.replacementYear} />}
          <input name="q" defaultValue={q.q} placeholder="Code, name, serial, tag…" aria-label="Search" className={`${inputClass} lg:col-span-2`} />
          <select name="locationId" defaultValue={q.locationId ?? ""} aria-label="Location" className={inputClass}>
            <option value="">Location: all</option>
            {nodes.map((n) => (
              <option key={n.id} value={n.id} disabled={!n.inScope}>
                {"\u00A0\u00A0".repeat(n.path.split("/").filter(Boolean).length - 1)}
                {n.code} – {n.name}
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
          {sel("maintenanceClass", "Class", MAINTENANCE_CLASS, q.maintenanceClass)}
          {sel("operationalStatus", "Status", OPERATIONAL_STATUS, q.operationalStatus)}
          {sel("condition", "Condition", CONDITION, q.condition)}
          {sel("criticality", "Criticality", CRITICALITY, q.criticality)}
          {sel("lifecycleStage", "Stage", LIFECYCLE_STAGE, q.lifecycleStage)}
          {actor.permissions.has("lifecycle:view") && sel("recommendation", "Recommendation", RECOMMENDATION_LABEL, q.recommendation)}
          {actor.permissions.has("assets:delete") && sel("archived", "Archived", { include: "Include archived", only: "Archived only" }, q.archived === "exclude" ? "" : q.archived)}
          <div className="flex gap-2">
            <button className={btnClass("primary")}>Apply</button>
            {anyFilter && <Link className={btnClass("ghost")} href="/assets">Clear</Link>}
          </div>
        </form>
        {res.rows.length === 0 ? (
          <EmptyState title={anyFilter ? "No assets match these filters" : "No assets yet"} action={!anyFilter && actor.permissions.has("assets:create") ? <LinkButton variant="primary" href="/assets/new">Add the first asset</LinkButton> : undefined}>
            {anyFilter ? "Try widening the filters or clearing the search." : "Add assets one at a time or import your register from Excel."}
          </EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-line md:hidden">
              {res.rows.map((a) => (
                <li key={a.id}>
                  <Link href={`/assets/${a.id}`} className="block space-y-1.5 px-3 py-3 active:bg-slate-50">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium">{a.name}</span>
                      <span className="font-mono text-xs text-brand-600">{a.assetCode}</span>
                    </div>
                    <div className="text-xs text-muted">{shortLoc(a.locationLabel)}</div>
                    <div className="flex flex-wrap gap-1">
                      <OpStatus v={a.operationalStatus} />
                      <ConditionBadge v={a.condition} />
                      <CriticalityBadge v={a.criticality} />
                      <ClassBadge v={a.maintenanceClass} />
                      {showHealth && a.recommendation && <RecBadge r={a.recommendation} />}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
            <Table>
              <thead>
                <tr>
                  <th className={th}>{sortLink("assetCode", "Code")}</th>
                  <th className={th}>{sortLink("name", "Asset")}</th>
                  <th className={th}>{sortLink("category", "Category")}</th>
                  <th className={th}>Location</th>
                  <th className={th}>Class</th>
                  <th className={th}>{sortLink("operationalStatus", "Status")}</th>
                  <th className={th}>{sortLink("condition", "Condition")}</th>
                  <th className={th}>{sortLink("criticality", "Criticality")}</th>
                  {showHealth && <th className={th}>{sortLink("health", "Health")}</th>}
                  <th className={`${th} text-right`}>Age</th>
                </tr>
              </thead>
              <tbody>
                {res.rows.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className={`${td} whitespace-nowrap font-mono text-xs`}>
                      <Link href={`/assets/${a.id}`} className="text-brand-600 hover:underline">{a.assetCode}</Link>
                      {a.archivedAt && <span className="ml-1 text-[10px] uppercase text-red-600">archived</span>}
                    </td>
                    <td className={td}>
                      <Link href={`/assets/${a.id}`} className="font-medium hover:text-brand-600">{a.name}</Link>
                      <div className="text-xs text-muted">{[a.manufacturer, a.modelNumber, a.serialNumber && `S/N ${a.serialNumber}`].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className={td}>
                      {a.categoryName}
                      {(a.subcategoryName || a.typeName) && <div className="text-xs text-muted">{[a.subcategoryName, a.typeName].filter(Boolean).join(" › ")}</div>}
                    </td>
                    <td className={`${td} max-w-56 text-xs text-muted`} title={a.locationLabel}>{shortLoc(a.locationLabel)}</td>
                    <td className={td}><ClassBadge v={a.maintenanceClass} /></td>
                    <td className={td}><OpStatus v={a.operationalStatus} /></td>
                    <td className={td}><ConditionBadge v={a.condition} /></td>
                    <td className={td}><CriticalityBadge v={a.criticality} /></td>
                    {showHealth && (
                      <td className={td}>
                        <div className="flex items-center gap-1.5">
                          <HealthPill h={a.health} />
                          <RecBadge r={a.recommendation} />
                        </div>
                      </td>
                    )}
                    <td className={`${td} whitespace-nowrap text-right tabular-nums text-xs`}>{formatAge(a.ageYears)}</td>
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
