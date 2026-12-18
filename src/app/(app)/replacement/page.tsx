import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { capexForecast, listPlans, planListSchema, replacementCandidates } from "@/server/services/replacement";
import { btnClass, Card, cx, EmptyState, inputBase, LinkButton, PageHeader, Table, td, th } from "@/components/ui";
import { CriticalityBadge, PlanPriorityBadge, PlanStatusBadge } from "@/components/status";
import { HealthPill, RecBadge } from "@/components/health";
import { ApprovePlanButton, PlanDialog } from "@/components/finance-forms";
import { REPLACEMENT_STATUS } from "@/lib/domain";
import { todayIso } from "@/lib/dates";
import type { Recommendation } from "@/lib/engine";

export const metadata = { title: "Replacement Planning" };

const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : Math.round(n).toLocaleString("en-US"));
const full = (n: number, cur = "AED") => `${cur} ${Math.round(n).toLocaleString("en-US")}`;

export default async function ReplacementPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireActor("replacement:view");
  const sp = await searchParams;
  const q = planListSchema.safeParse({ status: sp.status || undefined, year: sp.year || undefined, q: sp.q || undefined }).data ?? planListSchema.parse({});
  const [fc, plans, cands] = await Promise.all([capexForecast(db, actor), listPlans(db, actor, q), replacementCandidates(db, actor, 30)]);
  const cur = fc.currencies[0] ?? "AED";
  const max = Math.max(1, ...fc.years.map((y) => y.committed + y.pending + y.estimate));
  const tot = fc.years.reduce((s, y) => ({ c: s.c + y.committed, p: s.p + y.pending, e: s.e + y.estimate }), { c: 0, p: 0, e: 0 });
  const thisYear = Number(todayIso().slice(0, 4));
  const canPropose = actor.permissions.has("replacement:create");
  return (
    <>
      <PageHeader
        title="Replacement Planning"
        subtitle="Ten-year capital forecast from replacement plans, plus the lifecycle engine's estimate for assets nobody has planned yet."
        actions={actor.permissions.has("replacement:export") ? <LinkButton href="/api/export/replacement">Export to Excel</LinkButton> : undefined}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(
          [
            ["Committed, 10 years", full(tot.c, cur), "Approved and ordered plans"],
            ["Pending approval", full(tot.p, cur), "Proposed and deferred plans"],
            ["Not yet planned", full(tot.e, cur), fc.costEscalationPct ? `Engine estimate, +${fc.costEscalationPct}% a year` : "Engine estimate at today's cost"],
            ["This year", full(fc.years[0].committed + fc.years[0].pending + fc.years[0].estimate, cur), "Including anything overdue"],
          ] as const
        ).map(([k, v, n]) => (
          <div key={k} className="rounded-lg border border-line bg-white px-3 py-2">
            <p className="text-xs text-muted">{k}</p>
            <p className="text-lg font-semibold tabular-nums">{v}</p>
            <p className="text-xs text-muted">{n}</p>
          </div>
        ))}
      </div>
      {fc.mixedCurrencies && <p className="mb-3 text-xs text-amber-800">Assets use more than one currency ({fc.currencies.join(", ")}); totals add them as they are, without conversion.</p>}

      <Card title="Capex forecast by year" className="mb-4">
        <ul className="space-y-2">
          {fc.years.map((y) => {
            const total = y.committed + y.pending + y.estimate;
            return (
              <li key={y.year} className="grid grid-cols-[3.5rem_1fr_7rem] items-center gap-3 text-sm">
                <Link href={`/replacement?year=${y.year}&status=all`} className="tabular-nums text-brand-600 hover:underline">{y.year}</Link>
                <div className="flex h-5 overflow-hidden rounded bg-slate-100" title={`Committed ${full(y.committed, cur)} · pending ${full(y.pending, cur)} · estimate ${full(y.estimate, cur)}`}>
                  <div className="bg-brand-600" style={{ width: `${(y.committed / max) * 100}%` }} />
                  <div className="bg-amber-400" style={{ width: `${(y.pending / max) * 100}%` }} />
                  <div className="bg-slate-300" style={{ width: `${(y.estimate / max) * 100}%` }} />
                </div>
                <span className="text-right tabular-nums">
                  {total ? short(total) : "—"}
                  <span className="block text-xs text-muted">
                    {y.plans ? `${y.plans} plan${y.plans > 1 ? "s" : ""}` : ""}
                    {y.plans && y.estimateAssets ? " · " : ""}
                    {y.estimateAssets ? `${y.estimateAssets} unplanned` : ""}
                    {y.noCost ? ` (${y.noCost} no cost)` : ""}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted">
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-brand-600" /> Committed</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-amber-400" /> Pending approval</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-slate-300" /> Engine estimate, no plan yet</span>
        </div>
      </Card>

      <Card title="Replacement plans" pad={false} className="mb-4">
        <form className="flex flex-wrap items-end gap-2 border-b border-line p-3">
          <select name="status" defaultValue={q.status} className={`${inputBase} w-auto`} aria-label="Status">
            <option value="open">Open plans</option>
            <option value="all">All</option>
            {Object.entries(REPLACEMENT_STATUS).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          <select name="year" defaultValue={q.year ?? ""} className={`${inputBase} w-auto`} aria-label="Year">
            <option value="">Any year</option>
            {fc.years.map((y) => (
              <option key={y.year} value={y.year}>{y.year}</option>
            ))}
          </select>
          <input name="q" defaultValue={q.q} placeholder="Asset code or name" className={`${inputBase} w-56`} aria-label="Search" />
          <button className={btnClass("primary")}>Apply</button>
        </form>
        {plans.length === 0 ? (
          <EmptyState title="No plans in this view">Propose a replacement from an asset&apos;s Finance &amp; replacement tab, or from the list below.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className={th}>Year</th>
                <th className={th}>Asset</th>
                <th className={th}>Why</th>
                <th className={`${th} text-right`}>Estimate</th>
                <th className={th}>Status</th>
                <th className={th}></th>
              </tr>
            </thead>
            <tbody>
              {plans.map((r) => (
                <tr key={r.p.id} className={cx(sp.plan === r.p.id && "bg-brand-50")}>
                  <td className={`${td} tabular-nums`}>{r.p.plannedYear}{r.p.plannedYear < thisYear && ["proposed", "approved", "ordered", "deferred"].includes(r.p.status) && <div className="text-xs text-red-700">overdue</div>}</td>
                  <td className={td}>
                    <Link href={`/assets/${r.p.assetId}?tab=finance`} className="font-mono text-xs text-brand-600 hover:underline">{r.assetCode}</Link>
                    <div className="text-sm">{r.assetName}</div>
                    <div className="text-xs text-muted">{r.locationLabel}</div>
                  </td>
                  <td className={`${td} max-w-md text-sm`}>
                    {r.p.justification}
                    <div className="text-xs text-muted">
                      {r.proposedByName}
                      {r.approvedByName && ` · approved by ${r.approvedByName}`}
                      {r.p.budgetRef && ` · ${r.p.budgetRef}`}
                    </div>
                  </td>
                  <td className={`${td} text-right tabular-nums`}>{full(r.p.actualCost ?? r.p.estimatedCost, r.p.currency)}</td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1"><PlanStatusBadge v={r.p.status} /><PlanPriorityBadge v={r.p.priority} /></div>
                  </td>
                  <td className={td}>{r.actions.approve ? <ApprovePlanButton id={r.p.id} assetId={r.p.assetId} /> : <Link href={`/assets/${r.p.assetId}?tab=finance`} className="text-sm text-brand-600 hover:underline">Open</Link>}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card title={`Assets the engine says to replace, with no plan (${cands.length}${cands.length === 30 ? "+" : ""})`} pad={false}>
        {cands.length === 0 ? (
          <EmptyState title="Every replace-or-plan asset has a plan">Assets the lifecycle engine recommends replacing appear here until someone proposes a plan.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className={th}>Asset</th>
                <th className={th}>Health</th>
                <th className={th}>Engine year</th>
                <th className={`${th} text-right`}>Replacement cost</th>
                <th className={th}></th>
              </tr>
            </thead>
            <tbody>
              {cands.map((c) => {
                const y = Math.max(thisYear, c.replacementYear ?? thisYear);
                return (
                  <tr key={c.id}>
                    <td className={td}>
                      <Link href={`/assets/${c.id}?tab=finance`} className="font-mono text-xs text-brand-600 hover:underline">{c.assetCode}</Link>
                      <div className="text-sm">{c.name}</div>
                      <CriticalityBadge v={c.criticality} />
                    </td>
                    <td className={td}>
                      <div className="flex items-center gap-2"><HealthPill h={c.health} /><RecBadge r={c.recommendation as Recommendation} /></div>
                    </td>
                    <td className={`${td} tabular-nums`}>{c.replacementYear ?? "—"}</td>
                    <td className={`${td} text-right tabular-nums`}>{c.cost == null ? <span className="text-xs text-muted">No cost on the asset</span> : full(c.cost, c.currency)}</td>
                    <td className={td}>
                      {canPropose && (
                        <PlanDialog
                          assetId={c.id}
                          currency={c.currency}
                          label="Propose"
                          defaults={{ plannedYear: y, baseCost: c.cost, escalationPct: fc.costEscalationPct, fromYear: thisYear }}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
