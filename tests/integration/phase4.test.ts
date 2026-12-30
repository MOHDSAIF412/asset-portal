import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, closeDb } from "@/server/db";
import { assetDisposals, assets, financialEntries, lifecycleEvents, organizations, ppmSchedules, replacementPlans, rolePermissions, roles } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { addLifecycleEvent, createAsset, getAssetRow, updateAsset } from "@/server/services/assets";
import { addFinancialEntry, assetFinancials, saveFinancialSettings, voidFinancialEntry } from "@/server/services/financials";
import { approvePlan, cancelPlan, capexForecast, completePlan, deferPlan, listPlans, markOrdered, proposePlan, replacementCandidates, updatePlan } from "@/server/services/replacement";
import { approveDisposal, cancelDisposal, completeDisposal, getDisposal, listDisposals, rejectDisposal, requestDisposal } from "@/server/services/disposals";
import { completeWorkOrder, raiseWorkOrder, verifyWorkOrder, cancelWorkOrder } from "@/server/services/work-orders";
import { createSchedule } from "@/server/services/ppm";
import { approvalInbox } from "@/server/services/approvals";
import { listNotifications } from "@/server/services/notifications";
import { getEvaluation } from "@/server/services/lifecycle";
import { ensureOrganization } from "@/server/bootstrap";
import { toAppError } from "@/server/errors";
import { addDays, todayIso } from "@/lib/dates";
import { resetDatabase, makeUser, actorFor, buildFixture, baseAsset } from "./helpers";

let orgId: string;
let admin: Actor;
let am1: Actor; // asset manager
let am2: Actor; // second asset manager (four-eyes)
let fm: Actor; // facilities manager, site A
let fmB: Actor; // facilities manager, site B
let tech: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    const a = toAppError(e);
    return a.code === "internal" ? (e as Error).message : a.code;
  }
};
const dbError = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return err.cause?.message ?? err.message;
  }
};
const today = todayIso();
const year = Number(today.slice(0, 4));
const money = (extra: Record<string, unknown> = {}) =>
  createAsset(
    db,
    admin,
    baseAsset(f, { customFields: {}, purchaseCost: 100_000, installationCost: 10_000, usefulLifeYears: 10, commissioningDate: `${year - 5}-01-01`, ...extra }),
  );

beforeAll(async () => {
  const org = await resetDatabase();
  orgId = org.id;
  admin = await actorFor((await makeUser(orgId, "super_admin", { allLocations: true })).id);
  f = await buildFixture(orgId, admin);
  am1 = await actorFor((await makeUser(orgId, "asset_manager", { allLocations: true })).id);
  am2 = await actorFor((await makeUser(orgId, "asset_manager", { allLocations: true })).id);
  fm = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteA.id] })).id);
  fmB = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteB.id] })).id);
  tech = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteA.id] })).id);
});
afterAll(async () => {
  await closeDb();
});

describe("A31 financial records are an append-only ledger", () => {
  it("records costs after purchase, refuses bad input, and corrects by void with a reason", async () => {
    const a = await money();
    expect(await code(addFinancialEntry(db, tech, a.id, { entryType: "insurance", entryDate: today, amount: 10, description: "Policy" }))).toBe("forbidden");
    expect(await code(addFinancialEntry(db, am1, a.id, { entryType: "insurance", entryDate: addDays(today, 3), amount: 10, description: "Policy" }))).toBe("validation_error");
    expect(await code(addFinancialEntry(db, am1, a.id, { entryType: "disposal_proceeds", entryDate: today, amount: 10, description: "Not by hand" }))).toBe("validation_error");
    expect(await code(addFinancialEntry(db, am1, a.id, { entryType: "insurance", entryDate: today, amount: -5, description: "Negative" }))).toBe("validation_error");
    const e = await addFinancialEntry(db, am1, a.id, { entryType: "capital_improvement", entryDate: today, amount: 12_500.555, description: "VFD retrofit", reference: "PO-77" });
    expect(e.amount).toBe(12_500.56);
    expect(e.currency).toBe("AED");
    expect(await code(voidFinancialEntry(db, am1, e.id, "x"))).toBe("validation_error");
    await voidFinancialEntry(db, am1, e.id, "Entered against the wrong asset");
    expect(await code(voidFinancialEntry(db, am1, e.id, "Again please"))).toBe("conflict");
    const [row] = await db.select().from(financialEntries).where(eq(financialEntries.id, e.id));
    expect(row.voidedAt).not.toBeNull();
    expect(row.amount).toBe(12_500.56);
  });
  it("the database refuses edits and deletes", async () => {
    const a = await money();
    const e = await addFinancialEntry(db, am1, a.id, { entryType: "energy", entryDate: today, amount: 300, description: "Sub-meter share" });
    expect(await dbError(db.update(financialEntries).set({ amount: 1 }).where(eq(financialEntries.id, e.id)))).toMatch(/append-only/);
    expect(await dbError(db.delete(financialEntries).where(eq(financialEntries.id, e.id)))).toMatch(/append-only/);
  });
});

describe("A32 asset financial summary", () => {
  it("capital cost, straight-line book value, verified maintenance spend and total cost of ownership", async () => {
    const a = await money();
    await saveFinancialSettings(db, admin, { residualValuePct: 10, costEscalationPct: 0 });
    const wo = await raiseWorkOrder(db, am1, { assetId: a.id, workType: "corrective", priority: "medium", title: "Coil leak", reportedOn: today });
    await completeWorkOrder(db, fm, wo.id, { completedOn: today, workPerformed: "Brazed leak", labourCost: 800, partsCost: 1200 });
    let fin = await assetFinancials(db, am1, a.id);
    expect(fin.maintenance.lifetime).toBe(0); // not verified yet
    await verifyWorkOrder(db, am1, wo.id, null);
    await addFinancialEntry(db, am1, a.id, { entryType: "insurance", entryDate: today, amount: 500, description: "Annual policy share" });
    fin = await assetFinancials(db, am1, a.id);
    expect(fin.capital.total).toBe(110_000);
    expect(fin.maintenance.lifetime).toBe(2000);
    expect(fin.maintenance.last12).toBe(2000);
    expect(fin.otherCosts).toBe(500);
    expect(fin.totalCostOfOwnership).toBe(112_500);
    expect(fin.depreciation.known).toBe(true);
    if (fin.depreciation.known) {
      expect(fin.depreciation.residual).toBe(11_000);
      expect(fin.depreciation.annual).toBe(9900);
      // commissioned 1 Jan five years back: ~6 years of 9,900 a year gone
      const expected = 110_000 - 9900 * fin.depreciation.yearsElapsed;
      expect(Math.abs(fin.depreciation.bookValue - expected)).toBeLessThan(600);
    }
    expect(fin.byYear.find((y) => y.year === year)?.maintenance).toBe(2000);
    expect(await code(assetFinancials(db, fmB, a.id))).toBe("not_found");
    expect(await code(assetFinancials(db, tech, a.id))).toBe("forbidden");
  });
  it("without a purchase cost or dates the book value is unknown, not zero", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { customFields: {}, name: "No money" }));
    const fin = await assetFinancials(db, am1, a.id);
    expect(fin.depreciation.known).toBe(false);
    expect(fin.capital.known).toBe(false);
  });
});

describe("A34 replacement plans", () => {
  it("propose, one open plan per asset, four-eyes approval, defer needs a later year and re-approval", async () => {
    const a = await money();
    expect(await code(proposePlan(db, tech, a.id, { plannedYear: year + 1, estimatedCost: 1, justification: "Old and tired unit" }))).toBe("forbidden");
    expect(await code(proposePlan(db, fm, a.id, { plannedYear: year - 1, estimatedCost: 1, justification: "Old and tired unit" }))).toBe("validation_error");
    expect(await code(proposePlan(db, fm, a.id, { plannedYear: year + 1, estimatedCost: 1, justification: "short" }))).toBe("validation_error");
    const p = await proposePlan(db, fm, a.id, { plannedYear: year + 1, estimatedCost: 140_000, priority: "high", justification: "Compressor at end of life, R22 phase-out" });
    expect(p.status).toBe("proposed");
    expect(await code(proposePlan(db, fm, a.id, { plannedYear: year + 2, estimatedCost: 1, justification: "A second plan please" }))).toBe("conflict");
    expect(await dbError(db.insert(replacementPlans).values({ orgId, assetId: a.id, plannedYear: year + 3, estimatedCost: 1, currency: "AED", justification: "dup", proposedBy: fm.userId }))).toMatch(/replacement_one_open_uq|duplicate/);
    expect(await code(approvePlan(db, fm, p.id, null))).toBe("forbidden"); // FM can't approve
    await updatePlan(db, fm, p.id, { plannedYear: year + 1, estimatedCost: 150_000, priority: "high", justification: "Compressor at end of life, R22 phase-out" });
    const ok = await approvePlan(db, am1, p.id, "In next year's capex");
    expect(ok.status).toBe("approved");
    expect(await code(updatePlan(db, fm, p.id, { plannedYear: year + 2, estimatedCost: 1, justification: "Changing an approved plan" }))).toBe("forbidden");
    expect(await code(deferPlan(db, am1, p.id, { plannedYear: year + 1, reason: "Budget cut" }))).toBe("validation_error");
    const d = await deferPlan(db, am1, p.id, { plannedYear: year + 3, reason: "Budget moved to chiller project" });
    expect(d.status).toBe("deferred");
    expect(d.approvedAt).toBeNull();
    // am1 didn't propose it, so they can approve again
    const again = await approvePlan(db, am1, p.id, null);
    expect(again.plannedYear).toBe(year + 3);
    const own = await proposePlan(db, am2, (await money({ name: "Own plan" })).id, { plannedYear: year + 2, estimatedCost: 5000, justification: "Proposed by an approver" });
    expect(await code(approvePlan(db, am2, own.id, null))).toBe("forbidden");
  });
  it("ordered → completed marks the old asset replaced and links the new one; finished plans are permanent", async () => {
    const old = await money({ name: "Old AHU" });
    const neu = await money({ name: "New AHU", commissioningDate: today });
    const p = await proposePlan(db, fm, old.id, { plannedYear: year, estimatedCost: 90_000, justification: "Casing corroded through" });
    expect(await code(completePlan(db, am1, p.id, { completedOn: today }))).toBe("forbidden");
    await approvePlan(db, am1, p.id, null);
    await markOrdered(db, am1, p.id, "CAPEX-2026-14");
    expect(await code(completePlan(db, am1, p.id, { completedOn: addDays(today, 2) }))).toBe("validation_error");
    expect(await code(completePlan(db, am1, p.id, { completedOn: today, replacementAssetId: old.id }))).toBe("validation_error");
    const done = await completePlan(db, am1, p.id, { completedOn: today, actualCost: 88_000, replacementAssetId: neu.id });
    expect(done.status).toBe("completed");
    expect((await getAssetRow(db, am1, old.id)).lifecycleStage).toBe("replaced");
    const evOld = await db.select().from(lifecycleEvents).where(and(eq(lifecycleEvents.assetId, old.id), eq(lifecycleEvents.eventType, "replaced")));
    expect(evOld.length).toBe(1);
    expect(evOld[0].approvalRequired).toBe(false);
    const evNew = await db.select().from(lifecycleEvents).where(and(eq(lifecycleEvents.assetId, neu.id), eq(lifecycleEvents.eventType, "note")));
    expect(evNew.some((e) => e.description.includes("replacement for"))).toBe(true);
    expect(await dbError(db.update(replacementPlans).set({ estimatedCost: 1 }).where(eq(replacementPlans.id, p.id)))).toMatch(/can no longer change/);
    expect(await dbError(db.delete(replacementPlans).where(eq(replacementPlans.id, p.id)))).toMatch(/cannot be deleted/);
    // a new plan is allowed once the old one is finished
    const c = await proposePlan(db, fm, neu.id, { plannedYear: year + 15, estimatedCost: 100_000, justification: "Next cycle placeholder" });
    await cancelPlan(db, fm, c.id, "Too early to plan");
    expect((await listPlans(db, am1, { status: "cancelled" })).some((r) => r.p.id === c.id)).toBe(true);
  });
});

describe("A35 capex forecast", () => {
  it("splits committed and pending plans by year, adds engine estimates for unplanned assets, escalated", async () => {
    await resetMoneyState();
    await saveFinancialSettings(db, admin, { residualValuePct: 0, costEscalationPct: 5 });
    const planned = await money({ name: "Planned", replacementCost: 200_000 });
    const pending = await money({ name: "Pending", replacementCost: 50_000 });
    const p1 = await proposePlan(db, fm, planned.id, { plannedYear: year + 1, estimatedCost: 210_000, justification: "Approved replacement" });
    await approvePlan(db, am1, p1.id, null);
    await proposePlan(db, fm, pending.id, { plannedYear: year + 1, estimatedCost: 52_000, justification: "Pending replacement" });
    // An old unplanned asset the engine says to replace this year.
    const tired = await money({ name: "Tired", replacementCost: 40_000, commissioningDate: `${year - 30}-01-01`, condition: "poor" });
    const fc = await capexForecast(db, am1);
    const y1 = fc.years.find((y) => y.year === year + 1)!;
    expect(y1.committed).toBe(210_000);
    expect(y1.pending).toBe(52_000);
    expect(y1.plans).toBe(2);
    const est = fc.years.reduce((s, y) => s + y.estimate, 0);
    expect(est).toBeGreaterThanOrEqual(40_000);
    expect(fc.years.every((y) => y.year >= year)).toBe(true);
    const cands = await replacementCandidates(db, am1);
    expect(cands.some((c) => c.id === tired.id)).toBe(true);
    expect(cands.some((c) => c.id === planned.id)).toBe(false);
    // Scope: site B manager sees none of site A's plans.
    const fcB = await capexForecast(db, fmB);
    expect(fcB.years.reduce((s, y) => s + y.committed + y.pending, 0)).toBe(0);
  });
});

async function resetMoneyState() {
  // Plans from earlier tests stay (history); cancel the open ones so the forecast starts clean.
  const open = await db.select().from(replacementPlans).where(sql`${replacementPlans.status} in ('proposed','approved','ordered','deferred')`);
  for (const p of open) await cancelPlan(db, am1, p.id, "Clean slate for forecast test");
}

describe("A36 disposal needs approval and is the only way to mark an asset disposed", () => {
  it("can't be bypassed through the asset form, a manual event or the database", async () => {
    const a = await money();
    expect(await code(updateAsset(db, am1, a.id, { ...baseAsset(f, { customFields: {} }), operationalStatus: "disposed" }))).toBe("validation_error");
    expect(await code(addLifecycleEvent(db, am1, a.id, { eventType: "disposed", eventDate: today, description: "Gone" }))).toBe("validation_error");
    expect(await dbError(db.update(assets).set({ operationalStatus: "disposed" }).where(eq(assets.id, a.id)))).toMatch(/approved disposal/);
  });
  it("request → approve (decommissions, stops PPM) → complete (disposed, proceeds in the ledger)", async () => {
    const a = await money({ name: "Chiller to go" });
    await createSchedule(db, admin, a.id, { title: "Quarterly service", workType: "preventive", frequency: "Quarterly", nextDueOn: addDays(today, 60), leadDays: 7 });
    expect(await code(requestDisposal(db, tech, a.id, { reason: "end_of_life", method: "sale", justification: "Beyond its life" }))).toBe("forbidden");
    expect(await code(requestDisposal(db, fmB, a.id, { reason: "end_of_life", method: "sale", justification: "Beyond its life" }))).toBe("not_found");
    const d = await requestDisposal(db, fm, a.id, { reason: "beyond_economic_repair", method: "sale", justification: "Compressor failed, repair quote exceeds 60% of new", estimatedProceeds: 15_000 });
    expect(await code(requestDisposal(db, fm, a.id, { reason: "end_of_life", method: "sale", justification: "Second request here" }))).toBe("conflict");
    expect(await code(approveDisposal(db, fm, d.id, null))).toBe("forbidden");
    const inbox = await approvalInbox(db, am1);
    expect(inbox.disposals.some((x) => x.d.id === d.id && !x.own)).toBe(true);
    const n = await listNotifications(db, am1);
    expect(n.some((x) => x.kind === "disposal.requested")).toBe(true);

    // Work raised before approval (e.g. drain-down) must be finished or cancelled before the asset leaves.
    const wo = await raiseWorkOrder(db, am1, { assetId: a.id, workType: "corrective", priority: "low", title: "Drain down before removal", reportedOn: today });
    await approveDisposal(db, am1, d.id, "Agreed with client");
    let asset = await getAssetRow(db, am1, a.id);
    expect(asset.operationalStatus).toBe("decommissioned");
    expect(asset.lifecycleStage).toBe("decommissioned");
    expect(asset.decommissioningDate).toBe(today);
    const scheds = await db.select().from(ppmSchedules).where(eq(ppmSchedules.assetId, a.id));
    expect(scheds.every((s) => s.archivedAt != null)).toBe(true);

    expect(await code(raiseWorkOrder(db, am1, { assetId: a.id, workType: "corrective", priority: "low", title: "New work on a leaving asset", reportedOn: today }))).toBe("conflict");
    expect(await code(completeDisposal(db, am1, d.id, { disposedOn: today, method: "sale", disposedTo: "Gulf Scrap Traders", actualProceeds: 14_000 }))).toBe("conflict");
    await cancelWorkOrder(db, am1, wo.id, "Done by the buyer instead");
    expect(await code(completeDisposal(db, am1, d.id, { disposedOn: today, method: "sale", actualProceeds: 14_000 }))).toBe("validation_error"); // who bought it
    expect(await code(completeDisposal(db, am1, d.id, { disposedOn: today, method: "sale", disposedTo: "Gulf Scrap Traders" }))).toBe("validation_error"); // proceeds
    await completeDisposal(db, am1, d.id, { disposedOn: today, method: "sale", disposedTo: "Gulf Scrap Traders", actualProceeds: 14_000, actualCost: 1_500, certificateRef: "GST-5531" });
    asset = await getAssetRow(db, am1, a.id);
    expect(asset.operationalStatus).toBe("disposed");
    expect(asset.lifecycleStage).toBe("disposed");
    expect(asset.disposalDate).toBe(today);
    const ev = await db.select().from(lifecycleEvents).where(and(eq(lifecycleEvents.assetId, a.id), eq(lifecycleEvents.eventType, "disposed")));
    expect(ev.length).toBe(1);
    const fin = await assetFinancials(db, am1, a.id);
    expect(fin.income).toBe(14_000);
    expect(fin.otherCosts).toBe(1_500);
    const proceeds = fin.entries.find((e) => e.entryType === "disposal_proceeds")!;
    expect(await code(voidFinancialEntry(db, am1, proceeds.id, "Trying to undo"))).toBe("conflict");
    expect((await getEvaluation(db, a.id))?.recommendation).toBe("retired");

    // Disposed is final.
    expect(await code(updateAsset(db, am1, a.id, { ...baseAsset(f, { customFields: {} }), operationalStatus: "in_service", lifecycleStage: "operational" }))).toBe("validation_error");
    expect(await dbError(db.update(assets).set({ operationalStatus: "in_service" }).where(eq(assets.id, a.id)))).toMatch(/disposed/);
    expect(await dbError(db.update(assetDisposals).set({ actualProceeds: 1 }).where(eq(assetDisposals.id, d.id)))).toMatch(/can no longer change/);
    expect(await dbError(db.delete(assetDisposals).where(eq(assetDisposals.id, d.id)))).toMatch(/cannot be deleted/);
    expect(await code(requestDisposal(db, fm, a.id, { reason: "end_of_life", method: "sale", justification: "Already gone anyway" }))).toBe("conflict");
    const g = await getDisposal(db, am1, d.id);
    expect(g.entries.length).toBe(2);
  });
  it("reject and cancel are final and recorded; a new request is possible after", async () => {
    const a = await money({ name: "Desk" });
    const d = await requestDisposal(db, fm, a.id, { reason: "surplus", method: "donation", justification: "Office downsized, desk unused" });
    expect(await code(rejectDisposal(db, am1, d.id, "no"))).toBe("validation_error");
    await rejectDisposal(db, am1, d.id, "Move it to site B instead");
    expect((await getAssetRow(db, am1, a.id)).operationalStatus).toBe("in_service");
    const d2 = await requestDisposal(db, fm, a.id, { reason: "surplus", method: "donation", justification: "Site B doesn't want it either" });
    await approveDisposal(db, am2, d2.id, null);
    await cancelDisposal(db, fm, d2.id, "Charity withdrew");
    const after = await getAssetRow(db, am1, a.id);
    expect(after.operationalStatus).toBe("decommissioned"); // stays as approved; owner decides
    expect((await listDisposals(db, am1, { status: "all" })).filter((x) => x.d.assetId === a.id).length).toBe(2);
  });
});

describe("A37 approvals inbox and notifications for plans", () => {
  it("lists proposed plans to approvers in scope and tells the proposer when approved", async () => {
    const a = await money({ name: "Inbox plan" });
    const p = await proposePlan(db, fm, a.id, { plannedYear: year + 2, estimatedCost: 70_000, justification: "Inbox test justification" });
    const inbox = await approvalInbox(db, am1);
    expect(inbox.plans.some((x) => x.p.id === p.id)).toBe(true);
    expect((await approvalInbox(db, fm)).plans.length).toBe(0); // FM can't approve plans
    await approvePlan(db, am1, p.id, null);
    expect((await listNotifications(db, fm)).some((x) => x.kind === "replacement.approved")).toBe(true);
  });
});

describe("A38 existing organisations get the Phase 4 permissions once", () => {
  it("facilities managers gain replacement and disposal create", async () => {
    await db.update(organizations).set({ roleUpgradeLevel: 2 }).where(eq(organizations.id, orgId));
    const [r] = await db.select().from(roles).where(and(eq(roles.orgId, orgId), eq(roles.code, "facilities_manager")));
    await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, r.id), eq(rolePermissions.module, "disposal"), eq(rolePermissions.action, "create")));
    await ensureOrganization(db, { code: "TEST", name: "Test Org" });
    const perms = await db.select().from(rolePermissions).where(eq(rolePermissions.roleId, r.id));
    expect(perms.some((p) => p.module === "disposal" && p.action === "create")).toBe(true);
    const [o] = await db.select().from(organizations).where(eq(organizations.id, orgId));
    expect(o.roleUpgradeLevel).toBeGreaterThanOrEqual(3);
  });
});
