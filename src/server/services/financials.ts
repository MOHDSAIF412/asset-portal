import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { financialEntries, organizations, users, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { ageStart, todayIso } from "@/lib/dates";
import { FINANCIAL_ENTRY_TYPE, MANUAL_FINANCIAL_TYPES } from "@/lib/domain";
import { cents, straightLine } from "@/lib/finance";
import { getAssetRow } from "./assets";

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export const DEFAULT_FINANCIAL_SETTINGS = { residualValuePct: 0, costEscalationPct: 0 };
export type FinancialSettings = typeof DEFAULT_FINANCIAL_SETTINGS;

const settingsSchema = z.object({
  residualValuePct: z.coerce.number({ error: "Enter a percentage" }).min(0, "0 to 50%").max(50, "0 to 50%"),
  costEscalationPct: z.coerce.number({ error: "Enter a percentage" }).min(0, "0 to 20% a year").max(20, "0 to 20% a year"),
});

export async function getFinancialSettings(db: DbOrTx, orgId: string): Promise<FinancialSettings> {
  const [o] = await db.select({ s: organizations.financialSettings }).from(organizations).where(eq(organizations.id, orgId));
  const p = settingsSchema.partial().safeParse(o?.s ?? {});
  return { ...DEFAULT_FINANCIAL_SETTINGS, ...(p.success ? p.data : {}) };
}

export async function saveFinancialSettings(db: DbOrTx, actor: Actor, input: unknown, ip?: string | null) {
  assertCan(actor, "settings:manage");
  const p = settingsSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the settings", zodFieldErrors(p.error));
  const before = await getFinancialSettings(db, actor.orgId);
  await db.update(organizations).set({ financialSettings: p.data, updatedAt: new Date() }).where(eq(organizations.id, actor.orgId));
  const changes = Object.fromEntries(
    (Object.keys(p.data) as (keyof FinancialSettings)[]).filter((k) => before[k] !== p.data[k]).map((k) => [k, { from: before[k], to: p.data[k] }]),
  );
  await audit(db, actor, { action: "settings.financial", entityType: "organization", entityId: actor.orgId, summary: "Changed financial settings", changes, ip });
  return p.data;
}

/* ------------------------------------------------------------------ */
/* Ledger                                                              */
/* ------------------------------------------------------------------ */

const entrySchema = z.object({
  entryType: z.enum(MANUAL_FINANCIAL_TYPES, { error: "Choose the type of cost" }),
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date"),
  amount: z.coerce.number({ error: "Enter the amount" }).positive("Enter an amount above zero").max(1_000_000_000_000, "Amount is too large"),
  description: z.string().trim().min(3, "Say what it was for").max(2000),
  reference: optText(80),
  supplier: optText(200),
});

export async function addFinancialEntry(db: DbOrTx, actor: Actor, assetId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "financials:create");
  const p = entrySchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the entry", zodFieldErrors(p.error));
  if (p.data.entryDate > todayIso()) throw invalid("The date cannot be in the future", { entryDate: ["Cannot be in the future"] });
  const asset = await getAssetRow(db, actor, assetId);
  if (asset.archivedAt) throw conflict("This asset is archived");
  const [row] = await db
    .insert(financialEntries)
    .values({ ...p.data, amount: cents(p.data.amount), orgId: actor.orgId, assetId, currency: asset.currency, recordedBy: actor.userId })
    .returning();
  await audit(db, actor, {
    action: "financial.create",
    entityType: "asset",
    entityId: assetId,
    summary: `${FINANCIAL_ENTRY_TYPE[row.entryType]} of ${asset.currency} ${row.amount} recorded on ${asset.assetCode}`,
    meta: { entryId: row.id },
    ip,
  });
  return row;
}

/** Internal: entries written by other workflows (disposal proceeds and costs). */
export async function insertSystemEntry(db: DbOrTx, actor: Actor, v: Omit<typeof financialEntries.$inferInsert, "orgId" | "recordedBy">) {
  const [row] = await db.insert(financialEntries).values({ ...v, orgId: actor.orgId, recordedBy: actor.userId }).returning();
  return row;
}

export async function voidFinancialEntry(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  assertCan(actor, "financials:edit");
  const r = z.string().trim().min(5, "Give a reason of at least 5 characters").max(500).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  if (!z.uuid().safeParse(id).success) throw notFound("Entry not found");
  const [row] = await db.select().from(financialEntries).where(and(eq(financialEntries.id, id), eq(financialEntries.orgId, actor.orgId)));
  if (!row) throw notFound("Entry not found");
  const asset = await getAssetRow(db, actor, row.assetId);
  if (row.voidedAt) throw conflict("Already voided");
  if (row.disposalId) throw conflict("This entry comes from a completed disposal, which is a permanent record. Add a correcting entry instead.");
  await db.update(financialEntries).set({ voidedAt: new Date(), voidedBy: actor.userId, voidReason: r.data }).where(eq(financialEntries.id, id));
  await audit(db, actor, {
    action: "financial.void",
    entityType: "asset",
    entityId: asset.id,
    summary: `Voided ${FINANCIAL_ENTRY_TYPE[row.entryType]} of ${row.currency} ${row.amount} on ${asset.assetCode}: ${r.data}`,
    meta: { entryId: id },
    ip,
  });
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

const INCOME = new Set(["disposal_proceeds"]);

/**
 * The asset's money in one place: capital cost, depreciation and book value, maintenance spend from
 * verified work orders, other costs and income, and the total cost of ownership so far.
 * Amounts in another currency than the asset's are listed but not added up.
 */
export async function assetFinancials(db: DbOrTx, actor: Actor, assetId: string) {
  assertCan(actor, "financials:view");
  const a = await getAssetRow(db, actor, assetId);
  const today = todayIso();
  const year = Number(today.slice(0, 4));
  const settings = await getFinancialSettings(db, actor.orgId);
  const cur = a.currency;

  const entries = await db
    .select({ e: financialEntries, by: users.fullName })
    .from(financialEntries)
    .leftJoin(users, eq(users.id, financialEntries.recordedBy))
    .where(eq(financialEntries.assetId, assetId))
    .orderBy(desc(financialEntries.entryDate), desc(financialEntries.createdAt));
  const live = entries.filter((x) => !x.e.voidedAt && x.e.currency === cur).map((x) => x.e);

  const wo = await db
    .select({
      year: sql<number>`extract(year from ${workOrders.completedOn})::int`,
      cost: sql<number>`coalesce(sum(${workOrders.totalCost}), 0)::float`,
      n: sql<number>`count(*)::int`,
    })
    .from(workOrders)
    .where(and(eq(workOrders.assetId, assetId), eq(workOrders.status, "closed"), eq(workOrders.currency, cur)))
    .groupBy(sql`1`);
  const [wo12] = await db
    .select({ cost: sql<number>`coalesce(sum(${workOrders.totalCost}), 0)::float` })
    .from(workOrders)
    .where(and(eq(workOrders.assetId, assetId), eq(workOrders.status, "closed"), eq(workOrders.currency, cur), sql`${workOrders.completedOn} > (current_date - 365)`));

  const capital = {
    purchase: a.purchaseCost ?? null,
    installation: a.installationCost ?? null,
    commissioning: a.commissioningCost ?? null,
  };
  const base = (capital.purchase ?? 0) + (capital.installation ?? 0) + (capital.commissioning ?? 0);
  const improvements = cents(live.filter((e) => e.entryType === "capital_improvement").reduce((s, e) => s + e.amount, 0));
  const otherCosts = cents(live.filter((e) => e.entryType !== "capital_improvement" && !INCOME.has(e.entryType)).reduce((s, e) => s + e.amount, 0));
  const income = cents(live.filter((e) => INCOME.has(e.entryType)).reduce((s, e) => s + e.amount, 0));
  const maintenance = cents(wo.reduce((s, r) => s + r.cost, 0));
  const start = ageStart(a)?.date ?? null;
  const depreciation = straightLine({ base: capital.purchase ? base : null, residualPct: settings.residualValuePct, lifeYears: a.usefulLifeYears, start, asOf: today });

  const years = Array.from({ length: 5 }, (_, i) => year - 4 + i);
  const byYear = years.map((y) => {
    const ofYear = live.filter((e) => Number(e.entryDate.slice(0, 4)) === y);
    return {
      year: y,
      maintenance: cents(wo.find((r) => r.year === y)?.cost ?? 0),
      workOrders: wo.find((r) => r.year === y)?.n ?? 0,
      otherCosts: cents(ofYear.filter((e) => !INCOME.has(e.entryType)).reduce((s, e) => s + e.amount, 0)),
      income: cents(ofYear.filter((e) => INCOME.has(e.entryType)).reduce((s, e) => s + e.amount, 0)),
    };
  });
  const replacementCost = a.replacementCost ?? a.purchaseCost ?? null;
  return {
    currency: cur,
    capital: { ...capital, total: cents(base), known: capital.purchase != null },
    improvements,
    maintenance: { lifetime: maintenance, last12: cents(wo12?.cost ?? 0), workOrders: wo.reduce((s, r) => s + r.n, 0) },
    otherCosts,
    income,
    totalCostOfOwnership: cents(base + improvements + maintenance + otherCosts - income),
    depreciation,
    residualValuePct: settings.residualValuePct,
    replacementCost,
    replacementCostSource: a.replacementCost != null ? "replacement cost" : a.purchaseCost != null ? "purchase cost" : null,
    repairRatio12: replacementCost ? Math.round(((wo12?.cost ?? 0) / replacementCost) * 1000) / 10 : null,
    byYear,
    entries: entries.map((x) => ({ ...x.e, byName: x.by ?? "—", otherCurrency: x.e.currency !== cur })),
  };
}

/** Disposal-linked ledger rows, for the disposal page. */
export async function entriesForDisposal(db: DbOrTx, disposalId: string) {
  return db.select().from(financialEntries).where(and(eq(financialEntries.disposalId, disposalId), isNull(financialEntries.voidedAt)));
}

export const INCOME_TYPES = INCOME;
