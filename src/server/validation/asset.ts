import { z } from "zod";
import {
  CONDITION,
  CRITICALITY,
  ENVIRONMENT,
  LIFECYCLE_STAGE,
  MAINTENANCE_CLASS,
  MAINTENANCE_STRATEGY,
  OPERATIONAL_STATUS,
  OWNERSHIP,
  keys,
} from "@/lib/domain";
import { parseIsoDate } from "@/lib/dates";

/** Empty strings from forms and spreadsheets become null. */
const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : typeof v === "string" ? v.trim() : v);

const optText = (max = 500) => z.preprocess(blank, z.string().max(max).nullish()).transform((v) => v ?? null);
const reqText = (max = 200, msg = "Required") => z.preprocess(blank, z.string({ error: msg }).min(1, msg).max(max));
const optUuid = z.preprocess(blank, z.uuid("Invalid reference").nullish()).transform((v) => v ?? null);
const optDate = z
  .preprocess(blank, z.string().nullish())
  .transform((v) => v ?? null)
  .refine((v) => v == null || parseIsoDate(v) !== null, "Use a valid date (YYYY-MM-DD)");
const optMoney = z
  .preprocess((v) => {
    const b = blank(v);
    if (typeof b === "string") return Number(b.replace(/,/g, ""));
    return b;
  }, z.number({ error: "Must be a number" }).min(0, "Cannot be negative").max(1e11).nullish())
  .transform((v) => (v == null ? null : Math.round(v * 100) / 100));
const optNum = (min: number, max: number) =>
  z.preprocess((v) => {
    const b = blank(v);
    return typeof b === "string" ? Number(b) : b;
  }, z.number({ error: "Must be a number" }).min(min).max(max).nullish()).transform((v) => v ?? null);
const bool = z.preprocess((v) => {
  if (typeof v === "boolean") return v;
  const s = String(v ?? "").trim().toLowerCase();
  if (["true", "yes", "y", "1", "on"].includes(s)) return true;
  if (["false", "no", "n", "0", "off", ""].includes(s)) return false;
  return v;
}, z.boolean({ error: "Use Yes or No" }));

export const assetInputSchema = z
  .object({
    // Identification
    name: reqText(200, "Asset name is required"),
    description: optText(4000),
    legacyId: optText(80),
    assetTag: optText(80),
    qrRef: optText(80),
    categoryId: z.uuid("Choose a category"),
    subcategoryId: optUuid,
    typeId: optUuid,
    disciplineId: optUuid,
    parentAssetId: optUuid,
    isCriticalEquipment: bool.default(false),
    // Location
    locationId: z.uuid("Choose a location"),
    locationDetail: optText(500),
    gpsLat: optNum(-90, 90),
    gpsLng: optNum(-180, 180),
    // Technical
    manufacturer: optText(200),
    brand: optText(200),
    modelNumber: optText(200),
    serialNumber: optText(200),
    capacity: optText(200),
    rating: optText(200),
    powerSupply: optText(200),
    technicalSpecs: optText(4000),
    installationDetails: optText(4000),
    operatingParameters: optText(4000),
    meterType: optText(200),
    customFields: z.record(z.string(), z.unknown()).default({}),
    // Procurement
    supplier: optText(200),
    purchaseOrderNo: optText(60),
    procurementDate: optDate,
    purchaseCost: optMoney,
    currency: z.preprocess(blank, z.string().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code").nullish()).transform((v) => v ?? "AED"),
    installationCost: optMoney,
    commissioningCost: optMoney,
    replacementCost: optMoney,
    ownership: z.preprocess(blank, z.enum(keys(OWNERSHIP)).nullish()).transform((v) => v ?? null),
    responsibleDepartment: optText(200),
    responsibleTeam: optText(200),
    assignedContractor: optText(200),
    // Dates and life
    acquisitionDate: optDate,
    installationDate: optDate,
    commissioningDate: optDate,
    inServiceDate: optDate,
    usefulLifeYears: optNum(0.1, 200),
    environment: z.preprocess(blank, z.enum(keys(ENVIRONMENT)).nullish()).transform((v) => v ?? "indoor"),
    expectedReplacementDate: optDate,
    warrantyStartDate: optDate,
    warrantyExpiryDate: optDate,
    decommissioningDate: optDate,
    disposalDate: optDate,
    // Maintenance
    maintenanceClass: z.enum(keys(MAINTENANCE_CLASS), { error: "Choose Maintainable or Non-maintainable" }),
    maintenanceStrategy: z.preprocess(blank, z.enum(keys(MAINTENANCE_STRATEGY)).nullish()).transform((v) => v ?? "none"),
    ppmRequired: bool.default(false),
    maintenanceFrequency: optText(40),
    maintenanceResponsibility: optText(200),
    maintenanceContractor: optText(200),
    serviceContractRef: optText(80),
    // Status, each its own field
    operationalStatus: z.enum(keys(OPERATIONAL_STATUS)).default("in_service"),
    condition: z.enum(keys(CONDITION)).default("not_assessed"),
    criticality: z.enum(keys(CRITICALITY)).default("medium"),
    lifecycleStage: z.enum(keys(LIFECYCLE_STAGE)).default("operational"),
  })
  .superRefine((a, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (a.maintenanceClass === "non_maintainable") {
      if (a.ppmRequired) issue("ppmRequired", "Non-maintainable assets cannot require PPM");
      if (!["none", "run_to_failure"].includes(a.maintenanceStrategy))
        issue("maintenanceStrategy", "Non-maintainable assets can only be 'No planned maintenance' or 'Run-to-failure'");
    }
    if (a.ppmRequired && !a.maintenanceFrequency) issue("maintenanceFrequency", "Set a maintenance frequency when PPM is required");
    if (a.maintenanceStrategy === "ppm" && !a.ppmRequired) issue("ppmRequired", "Strategy is PPM, so PPM required must be Yes");
    const order = (x: string | null, y: string | null, field: string, msg: string) => {
      if (x && y && x > y) issue(field, msg);
    };
    order(a.installationDate, a.commissioningDate, "commissioningDate", "Commissioning cannot be before installation");
    order(a.warrantyStartDate, a.warrantyExpiryDate, "warrantyExpiryDate", "Warranty expiry cannot be before warranty start");
    order(a.commissioningDate ?? a.inServiceDate ?? a.installationDate, a.disposalDate, "disposalDate", "Disposal cannot be before the asset entered service");
    if (a.operationalStatus === "disposed" && !a.disposalDate) issue("disposalDate", "Enter the disposal date for a disposed asset");
    if (a.operationalStatus === "decommissioned" && !a.decommissioningDate)
      issue("decommissioningDate", "Enter the decommissioning date for a decommissioned asset");
    if ((a.gpsLat == null) !== (a.gpsLng == null)) issue("gpsLng", "Enter both latitude and longitude, or neither");
  });

export type AssetInput = z.output<typeof assetInputSchema>;

export function zodFieldErrors(err: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const i of err.issues) {
    const k = String(i.path[0] ?? "_");
    (out[k] ??= []).push(i.message);
  }
  return out;
}

/** Validate category-specific custom fields against their definitions. Returns cleaned values. */
export type FieldDef = {
  key: string;
  label: string;
  fieldType: "text" | "number" | "date" | "select" | "boolean";
  required: boolean;
  options: string[] | null;
};

export function validateCustomFields(defs: FieldDef[], raw: Record<string, unknown>) {
  const values: Record<string, string | number | boolean> = {};
  const errors: Record<string, string> = {};
  for (const d of defs) {
    const v = blank(raw[d.key]);
    if (v == null) {
      if (d.required) errors[d.key] = `${d.label} is required`;
      continue;
    }
    switch (d.fieldType) {
      case "number": {
        const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
        if (!Number.isFinite(n)) errors[d.key] = `${d.label} must be a number`;
        else values[d.key] = n;
        break;
      }
      case "date":
        if (!parseIsoDate(String(v))) errors[d.key] = `${d.label} must be a date (YYYY-MM-DD)`;
        else values[d.key] = String(v);
        break;
      case "boolean": {
        const r = bool.safeParse(v);
        if (!r.success) errors[d.key] = `${d.label}: use Yes or No`;
        else values[d.key] = r.data;
        break;
      }
      case "select": {
        const match = (d.options ?? []).find((o) => o.toLowerCase() === String(v).toLowerCase());
        if (!match) errors[d.key] = `${d.label} must be one of: ${(d.options ?? []).join(", ")}`;
        else values[d.key] = match;
        break;
      }
      default:
        if (String(v).length > 500) errors[d.key] = `${d.label} is too long`;
        else values[d.key] = String(v);
    }
  }
  const unknown = Object.keys(raw).filter((k) => !defs.some((d) => d.key === k) && blank(raw[k]) != null);
  for (const k of unknown) errors[k] = `"${k}" is not a field for this category`;
  return { values, errors };
}
