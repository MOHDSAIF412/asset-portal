import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { canRun, reportDef, runReport, type ReportCol, type ReportRow } from "@/server/services/reports";
import { listNodes } from "@/server/services/locations";
import { listCategories } from "@/server/services/categories";
import { AppError } from "@/server/errors";
import { Alert, Card, EmptyState, LinkButton, PageHeader, Table, btnClass, cx, inputBase, td, th } from "@/components/ui";
import { CONDITION, CRITICALITY, WORK_STATUS, WORK_TYPE } from "@/lib/domain";
import { shortPlace } from "@/components/place";
import { formatDate } from "@/lib/dates";

type SP = Record<string, string | string[] | undefined>;
const SHOW = 500;

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  try {
    return { title: reportDef(key).title };
  } catch {
    return { title: "Report" };
  }
}

function fmt(v: ReportRow[string], c: ReportCol) {
  if (v == null || v === "") return "—";
  switch (c.kind) {
    case "money":
      return Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case "date":
      return formatDate(String(v));
    case "pct":
      return `${Number(v).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
    case "hours":
      return Number(v).toLocaleString("en-US", { maximumFractionDigits: 1 });
    case "int":
      return Number(v).toLocaleString("en-US");
    default:
      return String(v);
  }
}

export default async function ReportPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<SP> }) {
  const actor = await requireActor("reports:view");
  const { key } = await params;
  const sp = await searchParams;
  let def;
  try {
    def = reportDef(key);
  } catch {
    notFound();
  }
  if (!canRun(actor, def)) redirect("/forbidden");
  const r = await runReport(db, actor, key, sp).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const f = r.filters;
  const has = (k: string) => def.filters.includes(k as never);
  const [nodes, cats] = await Promise.all([
    has("location") && actor.permissions.has("locations:view") ? listNodes(db, actor) : Promise.resolve([]),
    has("category") && actor.permissions.has("categories:view") ? listCategories(db, actor) : Promise.resolve([]),
  ]);
  const qs = (over: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    const base: Record<string, string | undefined> = {
      from: def.range ? f.from : undefined,
      to: def.range ? f.to : undefined,
      locationId: f.locationId,
      categoryId: f.categoryId,
      q: f.q,
      workType: f.workType,
      woStatus: f.woStatus,
      condition: f.condition,
      criticality: f.criticality,
      maintenanceClass: f.maintenanceClass,
      sort: f.sort,
      dir: f.dir,
      ...over,
    };
    for (const [k, v] of Object.entries(base)) if (v) u.set(k, v);
    return u.toString();
  };
  const sortHref = (k: string) => `/reports/${key}?${qs({ sort: k, dir: f.sort === k && f.dir !== "desc" ? "desc" : "asc" })}`;
  const sel = (name: string, label: string, opts: [string, string][], value?: string) => (
    <label className="text-[13px] text-muted">
      {label}
      <select name={name} defaultValue={value ?? ""} className={`${inputBase} mt-1 w-full sm:w-auto sm:max-w-56`}>
        <option value="">All</option>
        {opts.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
  const shown = r.rows.slice(0, SHOW);
  const canExport = actor.permissions.has("reports:export");
  const drill = (row: ReportRow) => (row._asset ? `/assets/${row._asset}${def.tab && def.tab !== "overview" ? `?tab=${def.tab}` : ""}` : null);
  return (
    <>
      <PageHeader
        title={def.title}
        subtitle={def.description}
        crumbs={[{ href: "/reports", label: "Reports" }, { label: def.title }]}
        actions={
          canExport ? (
            <div className="flex gap-2">
              <LinkButton href={`/api/export/report/${key}?${qs({ format: "xlsx" })}`} prefetch={false}>Export Excel</LinkButton>
              <LinkButton href={`/api/export/report/${key}?${qs({ format: "csv" })}`} prefetch={false}>CSV</LinkButton>
            </div>
          ) : undefined
        }
      />
      <Card pad={false}>
        <form className="grid grid-cols-2 items-end gap-3 border-b border-line p-4 sm:flex sm:flex-wrap">
          {def.range && (
            <>
              <label className="text-[13px] text-muted">
                {def.range.label}
                <input type="date" name="from" defaultValue={f.from} className={`${inputBase} mt-1 w-full sm:w-auto`} />
              </label>
              <label className="text-[13px] text-muted">
                and
                <input type="date" name="to" defaultValue={f.to} className={`${inputBase} mt-1 w-full sm:w-auto`} />
              </label>
            </>
          )}
          {has("location") && nodes.length > 0 && sel("locationId", "Location", nodes.filter((n) => n.inScope).map((n) => [n.id, `${"· ".repeat(Math.max(0, n.depth - 1))}${n.code} ${n.name}`]), f.locationId)}
          {has("category") && cats.length > 0 && sel("categoryId", "Category", cats.map((c) => [c.id, `${c.code} ${c.name}`]), f.categoryId)}
          {has("workType") && sel("workType", "Work type", Object.entries(WORK_TYPE), f.workType)}
          {has("woStatus") && sel("woStatus", "Status", [["active", "Not closed"], ...Object.entries(WORK_STATUS)], f.woStatus)}
          {has("condition") && sel("condition", "Condition", Object.entries(CONDITION), f.condition)}
          {has("criticality") && sel("criticality", "Criticality", Object.entries(CRITICALITY), f.criticality)}
          {has("maintenanceClass") && sel("maintenanceClass", "Class", [["maintainable", "Maintainable"], ["non_maintainable", "Non-maintainable"]], f.maintenanceClass)}
          <label className="text-[13px] text-muted max-sm:col-span-2">
            Search
            <input name="q" defaultValue={f.q} placeholder="Asset code, name, serial" className={`${inputBase} mt-1 w-full sm:w-56`} />
          </label>
          <button className={btnClass("primary")}>Run</button>
          <Link href={`/reports/${key}`} className={btnClass("ghost")}>Reset</Link>
        </form>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm text-muted">
          <span>
            <span className="font-semibold text-ink tabular-nums">{r.rows.length.toLocaleString()}</span> row{r.rows.length === 1 ? "" : "s"}
            {def.range && ` · ${formatDate(f.from)} to ${formatDate(f.to)}`}
          </span>
          {r.currencies.length > 1 && <span className="text-amber-800">Several currencies: money totals are left out, nothing is converted.</span>}
        </div>
        {r.truncated && <div className="px-3 pb-2"><Alert tone="amber">More than 20,000 rows. Only the first 20,000 are included; narrow the filters.</Alert></div>}
        {r.rows.length === 0 ? (
          <EmptyState title="Nothing matches">Widen the period or clear a filter.</EmptyState>
        ) : (
          <Table stack>
            <thead>
              <tr>
                {def.columns.map((c) => (
                  <th key={c.key} className={cx(th, c.kind && c.kind !== "date" && "text-right")}>
                    <Link href={sortHref(c.key)} className="hover:text-brand-600">
                      {c.label}
                      {f.sort === c.key ? (f.dir === "desc" ? " ↓" : " ↑") : ""}
                    </Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((row, i) => (
                <tr key={`${row._wo ?? row._asset ?? ""}-${i}`} className="hover:bg-slate-50">
                  {def.columns.map((c) => {
                    const href = c.key === "woNumber" && row._wo ? `/work-orders/${row._wo}` : c.key === "assetCode" ? drill(row) : null;
                    return (
                      <td
                        key={c.key}
                        // On phones the first column heads the card, the rest carry their heading, and blanks are left out.
                        data-label={c === def.columns[0] ? undefined : c.label}
                        data-blank={row[c.key] == null || row[c.key] === "" ? "" : undefined}
                        className={cx(td, c.kind && c.kind !== "date" && "text-right", c.kind === "date" && "whitespace-nowrap", c.key === "assetName" && "min-w-40", c.key === "location" && "min-w-44 text-[13px] text-muted")}
                      >
                        {href ? (
                          <Link href={href} className="whitespace-nowrap font-mono text-[13px] text-brand-600 hover:underline">{fmt(row[c.key], c)}</Link>
                        ) : c.key === "location" ? (
                          <span title={String(row[c.key] ?? "")}>{shortPlace(fmt(row[c.key], c))}</span>
                        ) : (
                          fmt(row[c.key], c)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            {r.totals && (
              <tfoot>
                <tr className="bg-slate-50 font-semibold">
                  {def.columns.map((c, i) => (
                    <td key={c.key} data-label={i === 0 ? undefined : c.label} className={cx(td, c.kind && c.kind !== "date" && "text-right tabular-nums")}>
                      {i === 0 ? "Total" : c.key in r.totals! ? fmt(r.totals![c.key], c) : ""}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </Table>
        )}
        {r.rows.length > SHOW && <p className="px-3 py-2 text-sm text-muted">Showing the first {SHOW} of {r.rows.length.toLocaleString()} rows. Export for all of them; totals cover every row.</p>}
      </Card>
    </>
  );
}
