import { and, eq, desc } from "drizzle-orm";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { assetCategories, assets, categoryFields, disciplines, importBatches, type ImportRowResult } from "@/db/schema";
import type { DB, DbOrTx } from "@/server/db";
import { type Actor, assertCan, canSeePath } from "@/server/actor";
import { audit } from "@/server/audit";
import { AppError, conflict, invalid, notFound, toAppError } from "@/server/errors";
import { codePaths } from "./locations";
import { resolveClassification } from "./categories";
import { validateCustomFields } from "@/server/validation/asset";
import { createAsset, findDuplicates, listAssetsForExport, prepareAsset, updateAsset, type ListQuery } from "./assets";
import {
  CONDITION,
  CRITICALITY,
  LIFECYCLE_STAGE,
  MAINTENANCE_CLASS,
  MAINTENANCE_STRATEGY,
  OPERATIONAL_STATUS,
  OWNERSHIP,
  ENVIRONMENT,
} from "@/lib/domain";
import { parseIsoDate, toIsoDate } from "@/lib/dates";
import { RECOMMENDATION_LABEL, type Recommendation } from "@/lib/engine";

/**
 * One column definition drives the import template, import parsing and export,
 * so an exported file can be corrected and re-imported without re-mapping.
 */
type Col = {
  header: string;
  field: string;
  kind?: "text" | "date" | "number" | "bool" | "enum";
  values?: Record<string, string>;
  required?: boolean;
  note?: string;
};

export const COLUMNS: Col[] = [
  { header: "Asset Code", field: "assetCode", note: "Leave blank for new assets. Fill in to update an existing asset." },
  { header: "Asset Name", field: "name", required: true },
  { header: "Description", field: "description" },
  { header: "Category Code", field: "categoryCode", required: true },
  { header: "Subcategory Code", field: "subcategoryCode" },
  { header: "Type Code", field: "typeCode" },
  { header: "Discipline Code", field: "disciplineCode" },
  { header: "Location Path", field: "locationPath", required: true, note: "Location codes from the top level down, separated by /, e.g. CL01/PRJ01/SITE01/B1/L03" },
  { header: "Location Detail", field: "locationDetail" },
  { header: "Parent Asset Code", field: "parentAssetCode" },
  { header: "Legacy ID", field: "legacyId" },
  { header: "Asset Tag", field: "assetTag" },
  { header: "QR / Barcode Ref", field: "qrRef" },
  { header: "Critical Equipment", field: "isCriticalEquipment", kind: "bool" },
  { header: "Maintenance Class", field: "maintenanceClass", kind: "enum", values: MAINTENANCE_CLASS, required: true },
  { header: "Maintenance Strategy", field: "maintenanceStrategy", kind: "enum", values: MAINTENANCE_STRATEGY },
  { header: "PPM Required", field: "ppmRequired", kind: "bool" },
  { header: "Maintenance Frequency", field: "maintenanceFrequency" },
  { header: "Maintenance Responsibility", field: "maintenanceResponsibility" },
  { header: "Maintenance Contractor", field: "maintenanceContractor" },
  { header: "Service Contract Ref", field: "serviceContractRef" },
  { header: "Operational Status", field: "operationalStatus", kind: "enum", values: OPERATIONAL_STATUS },
  { header: "Condition", field: "condition", kind: "enum", values: CONDITION },
  { header: "Criticality", field: "criticality", kind: "enum", values: CRITICALITY },
  { header: "Lifecycle Stage", field: "lifecycleStage", kind: "enum", values: LIFECYCLE_STAGE },
  { header: "Manufacturer", field: "manufacturer" },
  { header: "Brand", field: "brand" },
  { header: "Model Number", field: "modelNumber" },
  { header: "Serial Number", field: "serialNumber" },
  { header: "Capacity", field: "capacity" },
  { header: "Rating", field: "rating" },
  { header: "Power Supply", field: "powerSupply" },
  { header: "Technical Specifications", field: "technicalSpecs" },
  { header: "Meter Type", field: "meterType" },
  { header: "Supplier", field: "supplier" },
  { header: "PO Number", field: "purchaseOrderNo" },
  { header: "Procurement Date", field: "procurementDate", kind: "date" },
  { header: "Purchase Cost", field: "purchaseCost", kind: "number" },
  { header: "Currency", field: "currency" },
  { header: "Installation Cost", field: "installationCost", kind: "number" },
  { header: "Commissioning Cost", field: "commissioningCost", kind: "number" },
  { header: "Replacement Cost", field: "replacementCost", kind: "number" },
  { header: "Ownership", field: "ownership", kind: "enum", values: OWNERSHIP },
  { header: "Responsible Department", field: "responsibleDepartment" },
  { header: "Responsible Team", field: "responsibleTeam" },
  { header: "Assigned Contractor", field: "assignedContractor" },
  { header: "Acquisition Date", field: "acquisitionDate", kind: "date" },
  { header: "Installation Date", field: "installationDate", kind: "date" },
  { header: "Commissioning Date", field: "commissioningDate", kind: "date" },
  { header: "In-service Date", field: "inServiceDate", kind: "date" },
  { header: "Useful Life (years)", field: "usefulLifeYears", kind: "number" },
  { header: "Environment", field: "environment", kind: "enum", values: ENVIRONMENT, note: "Indoor, Outdoor / plant room, or Harsh (roof, coastal, high heat). Shortens design life." },
  { header: "Expected Replacement Date", field: "expectedReplacementDate", kind: "date" },
  { header: "Warranty Start", field: "warrantyStartDate", kind: "date" },
  { header: "Warranty Expiry", field: "warrantyExpiryDate", kind: "date" },
  { header: "Decommissioning Date", field: "decommissioningDate", kind: "date" },
  { header: "Disposal Date", field: "disposalDate", kind: "date" },
  { header: "GPS Latitude", field: "gpsLat", kind: "number" },
  { header: "GPS Longitude", field: "gpsLng", kind: "number" },
];

const CF_PREFIX = "cf:";
const normHeader = (h: string) => h.trim().toLowerCase().replace(/\s+/g, " ").replace(/\*$/, "").trim();
const HEADER_MAP = new Map(COLUMNS.map((c) => [normHeader(c.header), c]));

/** Accepts YYYY-MM-DD, DD/MM/YYYY or DD-MM-YYYY (day first, as used in the UAE), or an Excel date. */
export function normaliseDate(v: unknown): string | null | "invalid" {
  if (v == null || v === "") return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "invalid" : toIsoDate(v);
  const s = String(v).trim();
  if (parseIsoDate(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return parseIsoDate(iso) ? iso : "invalid";
  }
  return "invalid";
}

export function normaliseEnum(values: Record<string, string>, v: string): string | null | "invalid" {
  const s = v.trim().toLowerCase();
  if (!s) return null;
  for (const [k, l] of Object.entries(values)) if (k === s || l.toLowerCase() === s || k.replace(/_/g, " ") === s) return k;
  if (values === MAINTENANCE_CLASS && (s === "m" || s === "yes")) return "maintainable";
  if (values === MAINTENANCE_CLASS && (s === "nm" || s === "no")) return "non_maintainable";
  return "invalid";
}

const cellText = (v: unknown): string => {
  if (v == null) return "";
  if (v instanceof Date) return toIsoDate(v);
  if (typeof v === "object") {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((r) => r.text).join("");
    if (o.text != null) return String(o.text);
    if (o.result != null) return cellText(o.result);
    return "";
  }
  return String(v).trim();
};

/** Parse an uploaded CSV or XLSX file into header→value rows. */
export async function parseSpreadsheet(fileName: string, buf: Buffer): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".csv")) {
    const text = buf.toString("utf8").replace(/^\uFEFF/, "");
    const res = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: "greedy", transformHeader: (h) => h.trim() });
    if (res.errors.length && !res.data.length) throw invalid(`Could not read the CSV: ${res.errors[0].message}`);
    return { headers: res.meta.fields ?? [], rows: res.data.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, (v ?? "").toString().trim()]))) };
  }
  if (lower.endsWith(".xlsx")) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buf as unknown as ArrayBuffer);
    } catch {
      throw invalid("Could not read the Excel file. Save it as .xlsx (Excel Workbook) and try again.");
    }
    const ws = wb.worksheets.find((w) => w.name.toLowerCase() === "assets") ?? wb.worksheets[0];
    if (!ws) throw invalid("The workbook has no sheets");
    const headers: string[] = [];
    ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => (headers[i - 1] = cellText(c.value)));
    const rows: Record<string, string>[] = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      if (n === 1) return;
      const rec: Record<string, string> = {};
      headers.forEach((h, i) => {
        if (!h) return;
        const v = row.getCell(i + 1).value;
        rec[h] = v instanceof Date ? toIsoDate(v) : cellText(v);
      });
      if (Object.values(rec).some((x) => x !== "")) rows.push(rec);
    });
    return { headers: headers.filter(Boolean), rows };
  }
  throw invalid("Upload a .csv or .xlsx file");
}

type Lookups = Awaited<ReturnType<typeof loadLookups>>;
async function loadLookups(db: DbOrTx, actor: Actor) {
  const [cats, discs, locs, codes] = await Promise.all([
    db.select().from(assetCategories).where(eq(assetCategories.orgId, actor.orgId)),
    db.select().from(disciplines).where(eq(disciplines.orgId, actor.orgId)),
    codePaths(db, actor.orgId),
    db.select({ id: assets.id, assetCode: assets.assetCode }).from(assets).where(eq(assets.orgId, actor.orgId)),
  ]);
  return {
    catByCode: new Map(cats.map((c) => [c.code.toUpperCase(), c])),
    discByCode: new Map(discs.map((d) => [d.code.toUpperCase(), d])),
    locByCodePath: new Map([...locs.values()].map((l) => [l.codePath.toUpperCase(), l])),
    assetByCode: new Map(codes.map((a) => [a.assetCode.toUpperCase(), a.id])),
  };
}

/** Turn a spreadsheet row into an asset payload. Collects every problem rather than stopping at the first. */
function rowToPayload(actor: Actor, data: Record<string, string>, lk: Lookups) {
  const errors: string[] = [];
  const p: Record<string, unknown> = {};
  const custom: Record<string, string> = {};
  const present = new Set<string>();
  for (const [h, raw] of Object.entries(data)) {
    const n = normHeader(h);
    if (n.startsWith(CF_PREFIX)) {
      if (raw !== "") custom[n.slice(CF_PREFIX.length).trim()] = raw;
      continue;
    }
    const col = HEADER_MAP.get(n);
    if (!col) continue;
    present.add(col.field);
    if (raw === "") continue;
    if (col.kind === "date") {
      const d = normaliseDate(raw);
      if (d === "invalid") errors.push(`${col.header}: "${raw}" is not a date (use YYYY-MM-DD or DD/MM/YYYY)`);
      else p[col.field] = d;
    } else if (col.kind === "enum") {
      const e = normaliseEnum(col.values!, raw);
      if (e === "invalid") errors.push(`${col.header}: "${raw}" is not one of ${Object.values(col.values!).join(", ")}`);
      else p[col.field] = e;
    } else p[col.field] = raw;
  }
  const filled = new Set(Object.entries(data).filter(([, v]) => v !== "").map(([h]) => HEADER_MAP.get(normHeader(h))?.field));
  for (const c of COLUMNS) if (c.required && !filled.has(c.field) && !p.assetCode) errors.push(`${c.header} is required`);

  const ref = <T,>(map: Map<string, T>, field: string, header: string) => {
    const v = p[field] as string | undefined;
    if (!v) return undefined;
    const hit = map.get(v.toUpperCase());
    if (!hit) errors.push(`${header} "${v}" does not exist`);
    return hit;
  };
  const cat = ref(lk.catByCode, "categoryCode", "Category Code");
  const sub = ref(lk.catByCode, "subcategoryCode", "Subcategory Code");
  const typ = ref(lk.catByCode, "typeCode", "Type Code");
  const disc = ref(lk.discByCode, "disciplineCode", "Discipline Code");
  const locPath = (p.locationPath as string | undefined)?.split("/").map((s) => s.trim()).filter(Boolean).join("/");
  const loc = locPath ? lk.locByCodePath.get(locPath.toUpperCase()) : undefined;
  if (locPath && !loc) errors.push(`Location Path "${p.locationPath}" does not exist${suggestLocation(lk.locByCodePath, locPath)}`);
  else if (loc && !canSeePath(actor, loc.path)) errors.push(`Location Path "${p.locationPath}" is outside your assigned sites`);
  const parentId = ref(lk.assetByCode, "parentAssetCode", "Parent Asset Code");
  let existingId: string | undefined;
  if (p.assetCode) {
    existingId = lk.assetByCode.get(String(p.assetCode).toUpperCase());
    if (!existingId) errors.push(`Asset Code "${p.assetCode}" does not exist. Leave it blank to create a new asset.`);
  }

  const payload: Record<string, unknown> = { ...p };
  delete payload.assetCode;
  delete payload.categoryCode;
  delete payload.subcategoryCode;
  delete payload.typeCode;
  delete payload.disciplineCode;
  delete payload.locationPath;
  delete payload.parentAssetCode;
  if (cat) payload.categoryId = cat.id;
  if (sub) payload.subcategoryId = sub.id;
  if (typ) payload.typeId = typ.id;
  if (disc) payload.disciplineId = disc.id;
  if (loc) payload.locationId = loc.id;
  if (parentId) payload.parentAssetId = parentId;
  if (Object.keys(custom).length) payload.customFields = custom;
  return { payload, errors, existingId, present };
}

/** Points at the deepest part of a wrong path that does exist, and the codes available under it. */
function suggestLocation(map: Map<string, unknown>, path: string) {
  const segs = path.toUpperCase().split("/");
  for (let n = segs.length - 1; n >= 0; n--) {
    const prefix = segs.slice(0, n).join("/");
    if (n > 0 && !map.has(prefix)) continue;
    const kids = [...map.keys()].filter((k) => (n === 0 ? !k.includes("/") : k.startsWith(prefix + "/") && !k.slice(prefix.length + 1).includes("/"))).map((k) => k.split("/").pop());
    if (!kids.length) return "";
    const list = kids.slice(0, 12).join(", ") + (kids.length > 12 ? ", …" : "");
    return n === 0 ? `. Top-level codes are: ${list}` : `. "${prefix}" exists; the codes under it are: ${list}`;
  }
  return "";
}

/** For updates, unchanged/blank cells keep the existing value; only filled cells overwrite. */
async function mergeWithExisting(db: DbOrTx, id: string, payload: Record<string, unknown>) {
  const [a] = await db.select().from(assets).where(eq(assets.id, id));
  if (!a) throw notFound();
  const base: Record<string, unknown> = { ...a };
  for (const k of ["id", "orgId", "assetCode", "locationPath", "archivedAt", "archivedReason", "version", "createdBy", "updatedBy", "createdAt", "updatedAt"]) delete base[k];
  const merged = { ...base, ...payload };
  merged.customFields = { ...(a.customFields ?? {}), ...((payload.customFields as Record<string, unknown>) ?? {}) };
  return { merged, version: a.version, archived: Boolean(a.archivedAt) };
}

function describe(e: unknown): string[] {
  const err = toAppError(e);
  if (err.fieldErrors && Object.keys(err.fieldErrors).length) {
    const byField = new Map(COLUMNS.map((c) => [c.field, c.header]));
    return Object.entries(err.fieldErrors).flatMap(([k, msgs]) =>
      msgs.map((m) => {
        const header = k.startsWith("cf.") ? `${CF_PREFIX}${k.slice(3)}` : (byField.get(k) ?? byField.get(k.replace(/Id$/, "Code")) ?? k);
        return `${header}: ${m}`;
      }),
    );
  }
  return [err.message];
}

/** Validate every row (nothing is written to assets) and store the result as a batch for review. */
export async function previewImport(db: DbOrTx, actor: Actor, fileName: string, buf: Buffer) {
  assertCan(actor, "import_export:create");
  const { headers, rows } = await parseSpreadsheet(fileName, buf);
  if (!rows.length) throw invalid("The file has no data rows");
  if (rows.length > 5000) throw invalid("Import up to 5,000 rows at a time. Split the file and import in parts.");
  const known = headers.filter((h) => HEADER_MAP.has(normHeader(h)) || normHeader(h).startsWith(CF_PREFIX));
  if (!known.some((h) => normHeader(h) === "asset name")) throw invalid('Header row not recognised. Download the template and keep its column names (at least "Asset Name").');

  const lk = await loadLookups(db, actor);
  const results: ImportRowResult[] = [];
  const seenSerial = new Map<string, number>();
  const seenLegacy = new Map<string, number>();
  const seenTag = new Map<string, number>();
  for (let i = 0; i < rows.length; i++) {
    const rowNo = i + 2; // header is row 1
    const { payload, errors, existingId } = rowToPayload(actor, rows[i], lk);
    const warnings: string[] = [];
    if (existingId && !actor.permissions.has("assets:edit")) errors.push("You don't have permission to update existing assets");
    if (!existingId && !actor.permissions.has("assets:create")) errors.push("You don't have permission to create assets");
    if (errors.length && payload.categoryId) {
      // Other columns already failed, so the full check below won't run. Still report the
      // technical fields now so the user fixes everything in one round, not two.
      try {
        const cls = await resolveClassification(db, actor.orgId, {
          categoryId: payload.categoryId as string,
          subcategoryId: (payload.subcategoryId as string) ?? null,
          typeId: (payload.typeId as string) ?? null,
        });
        const cf = validateCustomFields(cls.fields, (payload.customFields as Record<string, unknown>) ?? {});
        for (const [k, m] of Object.entries(cf.errors)) errors.push(`${CF_PREFIX}${k}: ${m}`);
      } catch {
        /* category mismatch is reported by the full check once the other errors are fixed */
      }
    }
    if (!errors.length) {
      try {
        let candidate = payload;
        if (existingId) {
          const m = await mergeWithExisting(db, existingId, payload);
          if (m.archived) throw conflict("That asset is archived. Restore it before updating.");
          candidate = m.merged;
        }
        const { values } = await prepareAsset(db, actor, candidate, existingId);
        const dups = await findDuplicates(db, actor.orgId, values, existingId);
        for (const d of dups) errors.push(`Possible duplicate of ${d.assetCode} – ${d.name} (${d.reason})`);
        const inFile = (map: Map<string, number>, key: string | null, what: string) => {
          if (!key) return;
          const k = key.toLowerCase();
          const prev = map.get(k);
          if (prev) errors.push(`Same ${what} as row ${prev} in this file`);
          else map.set(k, rowNo);
        };
        inFile(seenSerial, values.serialNumber ? `${values.manufacturer ?? ""}|${values.serialNumber}` : null, "manufacturer and serial number");
        inFile(seenLegacy, values.legacyId, "legacy ID");
        inFile(seenTag, values.assetTag, "asset tag");
        if (!values.usefulLifeYears) warnings.push("No useful life: replacement date can't be forecast");
        if (!values.commissioningDate && !values.inServiceDate && !values.installationDate && !values.acquisitionDate) warnings.push("No service dates: asset age will show as Unknown");
      } catch (e) {
        errors.push(...describe(e));
      }
    }
    results.push({ row: rowNo, data: rows[i], errors, warnings, assetId: existingId });
  }
  const invalidRows = results.filter((r) => r.errors.length).length;
  const [batch] = await db
    .insert(importBatches)
    .values({ orgId: actor.orgId, createdBy: actor.userId, fileName, totalRows: results.length, validRows: results.length - invalidRows, invalidRows, rows: results })
    .returning();
  await audit(db, actor, { action: "import.preview", entityType: "import", entityId: batch.id, summary: `Previewed ${fileName}: ${results.length} rows, ${invalidRows} with errors` });
  return batch;
}

/**
 * Commit the valid rows of a previewed batch. Every row is re-validated (data may have changed since
 * preview) and the whole commit runs in one transaction: if any row fails now, nothing is written.
 */
export async function commitImport(db: DB, actor: Actor, batchId: string, ip?: string | null) {
  assertCan(actor, "import_export:create");
  return db.transaction(async (tx) => {
    const [batch] = await tx.select().from(importBatches).where(and(eq(importBatches.id, batchId), eq(importBatches.orgId, actor.orgId))).for("update");
    if (!batch) throw notFound("Import not found");
    if (batch.status !== "previewed") throw conflict("This import has already been committed or discarded");
    if (batch.createdBy !== actor.userId) throw conflict("Only the person who uploaded the file can commit it");
    const lk = await loadLookups(tx, actor);
    const out: ImportRowResult[] = [];
    let committed = 0;
    for (const r of batch.rows) {
      if (r.errors.length) {
        out.push(r);
        continue;
      }
      const { payload, errors, existingId } = rowToPayload(actor, r.data, lk);
      if (errors.length) throw new AppError(`Row ${r.row} is no longer valid: ${errors[0]}. Re-upload the file.`, 409, "stale_import");
      try {
        if (existingId) {
          const m = await mergeWithExisting(tx, existingId, payload);
          const a = await updateAsset(tx, actor, existingId, m.merged, { source: `import ${batch.fileName}`, ip });
          out.push({ ...r, assetId: a.id, assetCode: a.assetCode });
        } else {
          const a = await createAsset(tx, actor, payload, { source: `import ${batch.fileName}`, ip });
          out.push({ ...r, assetId: a.id, assetCode: a.assetCode });
          lk.assetByCode.set(a.assetCode.toUpperCase(), a.id);
        }
        committed++;
      } catch (e) {
        throw new AppError(`Row ${r.row} failed on commit: ${describe(e).join("; ")}. Nothing was imported. Re-upload the file.`, 409, "stale_import");
      }
    }
    const [done] = await tx
      .update(importBatches)
      .set({ status: "committed", committedRows: committed, committedAt: new Date(), rows: out })
      .where(eq(importBatches.id, batchId))
      .returning();
    await audit(tx, actor, { action: "import.commit", entityType: "import", entityId: batchId, summary: `Imported ${committed} row(s) from ${batch.fileName}`, ip });
    return done;
  });
}

export async function discardImport(db: DbOrTx, actor: Actor, batchId: string) {
  assertCan(actor, "import_export:create");
  const [b] = await db.select().from(importBatches).where(and(eq(importBatches.id, batchId), eq(importBatches.orgId, actor.orgId)));
  if (!b) throw notFound();
  if (b.status !== "previewed") throw conflict("Only a previewed import can be discarded");
  await db.update(importBatches).set({ status: "discarded" }).where(eq(importBatches.id, batchId));
  await audit(db, actor, { action: "import.discard", entityType: "import", entityId: batchId, summary: `Discarded import of ${b.fileName}` });
}

export async function getImport(db: DbOrTx, actor: Actor, batchId: string) {
  assertCan(actor, "import_export:view");
  const [b] = await db.select().from(importBatches).where(and(eq(importBatches.id, batchId), eq(importBatches.orgId, actor.orgId)));
  if (!b) throw notFound("Import not found");
  return b;
}

export async function listImports(db: DbOrTx, actor: Actor) {
  assertCan(actor, "import_export:view");
  return db
    .select({ id: importBatches.id, fileName: importBatches.fileName, status: importBatches.status, totalRows: importBatches.totalRows, validRows: importBatches.validRows, invalidRows: importBatches.invalidRows, committedRows: importBatches.committedRows, createdAt: importBatches.createdAt })
    .from(importBatches)
    .where(eq(importBatches.orgId, actor.orgId))
    .orderBy(desc(importBatches.createdAt))
    .limit(30);
}

/** Error report: the original rows plus an "Errors" column, ready to fix and re-upload. */
export function errorReportCsv(batch: { rows: ImportRowResult[] }) {
  const bad = batch.rows.filter((r) => r.errors.length);
  const headers = [...new Set(bad.flatMap((r) => Object.keys(r.data)))];
  return Papa.unparse({
    fields: ["Row", "Errors", ...headers],
    data: bad.map((r) => [r.row, r.errors.join(" | "), ...headers.map((h) => r.data[h] ?? "")]),
  });
}

/* Export and template --------------------------------------------- */

const fmt = (c: Col, v: unknown) => {
  if (v == null) return "";
  if (c.kind === "enum") return c.values![v as string] ?? String(v);
  if (c.kind === "bool") return v ? "Yes" : "No";
  return v as string | number;
};

export async function exportAssets(db: DbOrTx, actor: Actor, query: ListQuery, format: "csv" | "xlsx", ip?: string | null) {
  const rows = await listAssetsForExport(db, actor, query);
  const codes = await codePaths(db, actor.orgId);
  const fieldKeys = [...new Set(rows.flatMap((r) => Object.keys(r.a.customFields ?? {})))].sort();
  // Engine results go last, read-only: re-importing the file ignores them.
  const headers = [...COLUMNS.map((c) => c.header), ...fieldKeys.map((k) => `${CF_PREFIX}${k}`), "Archived", "Health Score", "Recommendation", "Replacement Year"];
  const data = rows.map(({ a, cat, sub, typ, disc, parentCode, health, recommendation, replacementYear }) => {
    const special: Record<string, unknown> = {
      assetCode: a.assetCode,
      categoryCode: cat,
      subcategoryCode: sub,
      typeCode: typ,
      disciplineCode: disc,
      locationPath: codes.get(a.locationId)?.codePath ?? "",
      parentAssetCode: parentCode,
    };
    return [
      ...COLUMNS.map((c) => fmt(c, c.field in special ? special[c.field] : (a as Record<string, unknown>)[c.field])),
      ...fieldKeys.map((k) => String(a.customFields?.[k] ?? "")),
      a.archivedAt ? "Yes" : "No",
      health ?? "",
      recommendation ? RECOMMENDATION_LABEL[recommendation as Recommendation] : "",
      replacementYear ?? "",
    ];
  });
  await audit(db, actor, { action: "asset.export", entityType: "asset", summary: `Exported ${rows.length} asset(s) as ${format.toUpperCase()}`, meta: { query }, ip });
  if (format === "csv") return { body: Buffer.from("\uFEFF" + Papa.unparse({ fields: headers, data }), "utf8"), count: rows.length };
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Assets");
  ws.addRow(headers).font = { bold: true };
  data.forEach((r) => ws.addRow(r));
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.columns.forEach((c) => (c.width = 18));
  return { body: Buffer.from(await wb.xlsx.writeBuffer()), count: rows.length };
}

/** Import template with a Reference sheet listing valid codes for this organisation. */
export async function importTemplate(db: DbOrTx, actor: Actor) {
  assertCan(actor, "import_export:view");
  const lk = await loadLookups(db, actor);
  const fields = await db
    .select({ key: categoryFields.key, label: categoryFields.label, type: categoryFields.fieldType, cat: assetCategories.code, options: categoryFields.options, required: categoryFields.required })
    .from(categoryFields)
    .innerJoin(assetCategories, eq(assetCategories.id, categoryFields.categoryId))
    .where(and(eq(assetCategories.orgId, actor.orgId), eq(categoryFields.active, true)));
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Assets");
  const cfKeys = [...new Set(fields.map((f) => f.key))];
  const header = ws.addRow([...COLUMNS.map((c) => (c.required ? `${c.header}*` : c.header)), ...cfKeys.map((k) => `${CF_PREFIX}${k}`)]);
  header.font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.columns.forEach((c) => (c.width = 20));
  const ref = wb.addWorksheet("Reference");
  ref.addRow(["Column", "Notes / allowed values"]).font = { bold: true };
  for (const c of COLUMNS) ref.addRow([c.header, c.values ? Object.values(c.values).join(", ") : c.kind === "date" ? "YYYY-MM-DD or DD/MM/YYYY" : c.kind === "bool" ? "Yes / No" : (c.note ?? "")]);
  ref.addRow([]);
  ref.addRow(["Categories (code)", "Name / level"]).font = { bold: true };
  for (const c of lk.catByCode.values()) if (c.active) ref.addRow([c.code, `${c.name} (${c.level})`]);
  ref.addRow([]);
  ref.addRow(["Disciplines (code)", "Name"]).font = { bold: true };
  for (const d of lk.discByCode.values()) if (d.active) ref.addRow([d.code, d.name]);
  ref.addRow([]);
  ref.addRow(["Location Path", ""]).font = { bold: true };
  for (const [p, l] of lk.locByCodePath) if (l.active && canSeePath(actor, l.path)) ref.addRow([p, ""]);
  if (fields.length) {
    ref.addRow([]);
    ref.addRow(["Technical field (column)", "Applies to category / type / allowed values"]).font = { bold: true };
    for (const f of fields) ref.addRow([`${CF_PREFIX}${f.key}`, `${f.label} – ${f.cat} – ${f.type}${f.options ? `: ${f.options.join(", ")}` : ""}${f.required ? " (required)" : ""}`]);
  }
  ref.getColumn(1).width = 34;
  ref.getColumn(2).width = 80;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
