import Link from "next/link";
import { db } from "@/server/db";
import { AssetCell } from "@/components/asset-cell";
import { requireActor } from "@/server/request";
import { capexForecast, listPlans, planListSchema, replacementCandidates } from "@/server/services/replacement";
import { Card, cx, EmptyState, LinkButton, PageHeader, Stat, StatStrip, Table, td, th } from "@/components/ui";
import { CriticalityBadge, PlanPriorityBadge, PlanStatusBadge } from "@/components/status";
import { HealthPill, RecBadge } from "@/components/health";
import { ApprovePlanButton, PlanDialog } from "@/components/finance-forms";
import { CapexColumns } from "@/components/lifecycle-charts";
import { REPLACEMENT_STATUS } from "@/lib/domain";
import { FilterBar, filterSelect } from "@/components/filter-bar";
import { Place } from "@/components/place";
import { todayIso } from "@/lib/dates";
import type { Recommendation } from "@/lib/engine";

export const metadata = { title: "Replacement" };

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
  // With no costs recorded anywhere, "AED 0" would be wrong rather than empty, so the page counts assets instead.
  const amount = (n: number) => (n ? full(n, cur) : "None");
  const hasMoney = tot.c + tot.p + tot.e > 0;
  const counts = fc.years.reduce((s, y) => ({ plans: s.plans + y.plans, due: s.due + y.estimateAssets }), { plans: 0, due: 0 });
  const candCosts = cands.some((c) => c.cost != null);
  const planCosts = plans.some((r) => (r.p.actualCost ?? r.p.estimatedCost) > 0);
  const canPropose = actor.permissions.has("replacement:create");
  return (
    <>
      <PageHeader
        title="Replacement"
        subtitle="Ten-year forecast from your plans, plus the engine's estimate for assets with no plan."
        actions={actor.permissions.has("replacement:export") ? /* No prefetch: it would build the file, and log an export nobody asked for, on every visit. */ <LinkButton href="/api/export/replacement" prefetch={false}>Export to Excel</LinkButton> : undefined}
      />
      {hasMoney ? (
      <StatStrip>
        {(
          [
            ["Committed, 10 years", amount(tot.c), "Approved and ordered plans"],
            ["Pending approval", amount(tot.p), "Proposed and deferred plans"],
            ["Not yet planned", amount(tot.e), fc.costEscalationPct ? `Engine estimate, +${fc.costEscalationPct}% a year` : "Engine estimate at today's cost"],
            ["This year", amount(fc.years[0].committed + fc.years[0].pending + fc.years[0].estimate), "Including anything overdue"],
          ] as const
        ).map(([k, v, n]) => (
          <Stat key={k} label={k} value={v} note={n} />
        ))}
      </StatStrip>
      ) : (
        <StatStrip>
          <Stat label="Replacement plans, 10 years" value={counts.plans} />
          <Stat label="Due with no plan, 10 years" value={counts.due} />
          <Stat label="Due within 3 years" value={fc.years.slice(0, 3).reduce((n, y) => n + y.plans + y.estimateAssets, 0)} />
        </StatStrip>
      )}
      {fc.mixedCurrencies && <p className="mb-3 text-xs text-amber-800">Assets use more than one currency ({fc.currencies.join(", ")}); totals add them as they are, without conversion.</p>}

      {hasMoney ? (
      <Card title="Capex forecast by year" className="mb-5">
        <ul className="space-y-2">
          {fc.years.map((y) => {
            const total = y.committed + y.pending + y.estimate;
            return (
              <li key={y.year} className="grid grid-cols-[3rem_minmax(0,1fr)_9rem] items-center gap-3 text-sm">
                <Link href={`/replacement?year=${y.year}&status=all`} className="tabular-nums text-brand-600 hover:underline">{y.year}</Link>
                <div className="flex h-4 gap-[2px] overflow-hidden rounded-r" title={`Committed ${full(y.committed, cur)} · pending ${full(y.pending, cur)} · estimate ${full(y.estimate, cur)}`}>
                  {y.committed > 0 && <div className="bg-brand-600" style={{ width: `${(y.committed / max) * 100}%` }} />}
                  {y.pending > 0 && <div className="bg-[#EA8A2F]" style={{ width: `${(y.pending / max) * 100}%` }} />}
                  {y.estimate > 0 && <div className="bg-[#9CCFC6]" style={{ width: `${(y.estimate / max) * 100}%` }} />}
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
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-[#EA8A2F]" /> Pending approval</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-[#9CCFC6]" /> Engine estimate, no plan yet</span>
        </div>
      </Card>
      ) : (
        <Card title="Assets due each year" className="mb-5">
          <CapexColumns years={fc.years} href={(y) => `/replacement?year=${y}&status=all`} />
        </Card>
      )}

      <Card title="Replacement plans" pad={false} className="mb-5">
        <FilterBar q={q.q ?? ""} placeholder="Asset code or name" active={[q.status !== "open", q.year].filter(Boolean).length}>
          <select name="status" defaultValue={q.status} className={filterSelect} aria-label="Status">
            <option value="open">Open plans</option>
            <option value="all">All</option>
            {Object.entries(REPLACEMENT_STATUS).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          <select name="year" defaultValue={q.year ?? ""} className={filterSelect} aria-label="Year">
            <option value="">Any year</option>
            {fc.years.map((y) => (
              <option key={y.year} value={y.year}>{y.year}</option>
            ))}
          </select>
        </FilterBar>
        {plans.length === 0 ? (
          <EmptyState title="No plans in this view">Propose a replacement from an asset&apos;s Finance tab, or from the list below.</EmptyState>
        ) : (
          <Table stack>
            <thead>
              <tr>
                <th className={th}>Year</th>
                <th className={th}>Asset</th>
                <th className={th}>Location</th>
                <th className={th}>Why</th>
                {planCosts && <th className={`${th} text-right`}>Estimate</th>}
                <th className={th}>Status</th>
                <th className={th}></th>
              </tr>
            </thead>
            <tbody>
              {plans.map((r) => (
                <tr key={r.p.id} className={cx(sp.plan === r.p.id && "bg-brand-50")}>
                  <td className={`${td} font-semibold`}>{r.p.plannedYear}{r.p.plannedYear < thisYear && ["proposed", "approved", "ordered", "deferred"].includes(r.p.status) && <div className="text-xs text-red-700">overdue</div>}</td>
                  <td className={td}>
                    <AssetCell href={`/assets/${r.p.assetId}?tab=finance`} code={r.assetCode} name={r.assetName} />
                  </td>
                  <td className={`${td} max-w-52`}><Place label={r.locationLabel} /></td>
                  <td className={`${td} max-w-md text-sm`}>
                    {r.p.justification}
                    <div className="text-xs text-muted">
                      {r.proposedByName}
                      {r.approvedByName && ` · approved by ${r.approvedByName}`}
                      {r.p.budgetRef && ` · ${r.p.budgetRef}`}
                    </div>
                  </td>
                  {planCosts && <td className={`${td} whitespace-nowrap text-right`} data-label="Estimate">{(r.p.actualCost ?? r.p.estimatedCost) > 0 ? full(r.p.actualCost ?? r.p.estimatedCost, r.p.currency) : <span className="text-muted">Not recorded</span>}</td>}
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

      <Card title={`Due for replacement, no plan yet (${cands.length}${cands.length === 30 ? "+" : ""})`} pad={false}>
        {cands.length === 0 ? (
          <EmptyState title="Every replace-or-plan asset has a plan">Assets the lifecycle engine recommends replacing appear here until someone proposes a plan.</EmptyState>
        ) : (
          <Table stack>
            <thead>
              <tr>
                <th className={th}>Asset</th>
                <th className={th}>Criticality</th>
                <th className={th}>Health</th>
                <th className={th}>Replace by</th>
                {candCosts && <th className={`${th} text-right`}>Replacement cost</th>}
                <th className={th}></th>
              </tr>
            </thead>
            <tbody>
              {cands.map((c) => {
                const y = Math.max(thisYear, c.replacementYear ?? thisYear);
                return (
                  <tr key={c.id}>
                    <td className={td}>
                      <AssetCell href={`/assets/${c.id}?tab=finance`} code={c.assetCode} name={c.name} />
                    </td>
                    <td className={td} data-label="Criticality">
                      <CriticalityBadge v={c.criticality} />
                    </td>
                    <td className={td} data-label="Health">
                      <div className="flex flex-wrap items-center gap-2"><HealthPill h={c.health} /><RecBadge r={c.recommendation as Recommendation} /></div>
                    </td>
                    <td className={td} data-label="Replace by">{c.replacementYear ?? "—"}</td>
                    {candCosts && <td className={`${td} whitespace-nowrap text-right`} data-label="Cost">{c.cost == null ? <span className="text-muted">Not recorded</span> : full(c.cost, c.currency)}</td>}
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
