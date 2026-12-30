import {
  pgTable,
  pgEnum,
  uuid,
  text,
  varchar,
  integer,
  boolean,
  timestamp,
  date,
  numeric,
  jsonb,
  primaryKey,
  uniqueIndex,
  unique,
  index,
  check,
  doublePrecision,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/* ------------------------------------------------------------------ */
/* Controlled vocabularies. Each classification is its own column:     */
/* they are never merged into a single "status".                       */
/* ------------------------------------------------------------------ */

export const maintenanceClassEnum = pgEnum("maintenance_class", ["maintainable", "non_maintainable"]);
export const operationalStatusEnum = pgEnum("operational_status", [
  "in_service",
  "standby",
  "under_repair",
  "out_of_service",
  "decommissioned",
  "disposed",
  "lost",
]);
export const conditionEnum = pgEnum("physical_condition", [
  "excellent",
  "good",
  "fair",
  "poor",
  "critical",
  "not_assessed",
]);
export const criticalityEnum = pgEnum("criticality", ["critical", "high", "medium", "low"]);
export const lifecycleStageEnum = pgEnum("lifecycle_stage", [
  "planned",
  "acquired",
  "installed",
  "commissioned",
  "operational",
  "refurbished",
  "replaced",
  "decommissioned",
  "disposed",
]);
export const maintenanceStrategyEnum = pgEnum("maintenance_strategy", [
  "ppm",
  "condition_based",
  "run_to_failure",
  "statutory",
  "none",
]);
export const ownershipEnum = pgEnum("asset_ownership", ["client", "company", "leased", "landlord", "tenant", "other"]);
export const userStatusEnum = pgEnum("user_status", ["invited", "active", "inactive"]);
export const tokenPurposeEnum = pgEnum("token_purpose", ["invite", "reset", "mfa"]);
export const fieldTypeEnum = pgEnum("custom_field_type", ["text", "number", "date", "select", "boolean"]);
export const categoryLevelEnum = pgEnum("category_level", ["category", "subcategory", "type"]);
export const lifecycleEventTypeEnum = pgEnum("lifecycle_event_type", [
  "created",
  "acquired",
  "received",
  "installed",
  "commissioned",
  "location_changed",
  "ownership_changed",
  "status_changed",
  "condition_assessed",
  "ppm_completed",
  "breakdown_reported",
  "repair_completed",
  "component_replaced",
  "refurbished",
  "warranty_renewed",
  "warranty_expired",
  "temporarily_decommissioned",
  "permanently_decommissioned",
  "replaced",
  "disposed",
  "archived",
  "restored",
  "note",
  "inspection_recorded",
  "warranty_registered",
  "warranty_claim",
]);
export const importStatusEnum = pgEnum("import_status", ["previewed", "committed", "discarded"]);
export const environmentEnum = pgEnum("asset_environment", ["indoor", "outdoor", "harsh"]);
export const assessmentMethodEnum = pgEnum("assessment_method", ["visual", "survey", "test", "specialist"]);
export const inspectionTypeEnum = pgEnum("inspection_type", ["statutory", "third_party", "insurance", "routine", "warranty", "commissioning"]);
export const inspectionResultEnum = pgEnum("inspection_result", ["pass", "pass_with_observations", "fail"]);
export const documentKindEnum = pgEnum("document_kind", ["photo", "manual", "warranty", "certificate", "drawing", "report", "datasheet", "invoice", "other", "before_photo", "after_photo", "disposal_certificate"]);
export const workTypeEnum = pgEnum("work_type", [
  "planned",
  "preventive",
  "corrective",
  "reactive",
  "breakdown",
  "condition_based",
  "statutory",
  "inspection_visit",
  "emergency",
  "refurbishment",
  "component_replacement",
]);
export const workPriorityEnum = pgEnum("work_priority", ["emergency", "high", "medium", "low"]);
/** open → in_progress ⇄ on_hold → completed (awaiting verification) → closed. cancelled from any open state. */
export const workStatusEnum = pgEnum("work_status", ["open", "in_progress", "on_hold", "completed", "closed", "cancelled"]);
export const warrantyClaimStatusEnum = pgEnum("warranty_claim_status", ["open", "accepted", "rejected", "closed"]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

/* ------------------------------------------------------------------ */
/* Organisation and configurable location hierarchy                    */
/* ------------------------------------------------------------------ */

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: varchar("code", { length: 20 }).notNull().unique(),
  name: text("name").notNull(),
  assetCodePrefix: varchar("asset_code_prefix", { length: 10 }).notNull().default("AST"),
  nextAssetSeq: integer("next_asset_seq").notNull().default(1),
  defaultCurrency: varchar("default_currency", { length: 3 }).notNull().default("AED"),
  /** Lifecycle engine thresholds, weights and environment factors. Missing keys fall back to defaults. */
  engineSettings: jsonb("engine_settings").$type<Record<string, unknown>>().notNull().default({}),
  /** Highest ROLE_UPGRADES level applied to this organisation's system roles. */
  roleUpgradeLevel: integer("role_upgrade_level").notNull().default(0),
  woPrefix: varchar("wo_prefix", { length: 10 }).notNull().default("WO"),
  nextWoSeq: integer("next_wo_seq").notNull().default(1),
  /** Maintenance options (self-verification, PPM lead days). Missing keys fall back to defaults. */
  maintenanceSettings: jsonb("maintenance_settings").$type<Record<string, unknown>>().notNull().default({}),
  /** Last day due PPM work orders were generated for this organisation. */
  ppmGeneratedOn: date("ppm_generated_on"),
  /** Financial options (residual value, cost escalation). Missing keys fall back to defaults. */
  financialSettings: jsonb("financial_settings").$type<Record<string, unknown>>().notNull().default({}),
  ...timestamps,
});

/** Levels below Organisation (Client, Project, Site ...). Admins can rename, add or deactivate them. */
export const locationLevels = pgTable(
  "location_levels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    name: text("name").notNull(),
    depth: integer("depth").notNull(),
    allowAssets: boolean("allow_assets").notNull().default(true),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("location_levels_org_depth_uq").on(t.orgId, t.depth)],
);

export const locationNodes = pgTable(
  "location_nodes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    levelId: uuid("level_id").notNull().references(() => locationLevels.id),
    parentId: uuid("parent_id").references((): AnyPgColumn => locationNodes.id),
    /** Materialised path of ids, e.g. "/<client>/<project>/<self>/". Used for scope checks. */
    path: text("path").notNull(),
    code: varchar("code", { length: 40 }).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    gpsLat: doublePrecision("gps_lat"),
    gpsLng: doublePrecision("gps_lng"),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    unique("location_nodes_sibling_code_uq").on(t.orgId, t.parentId, t.code).nullsNotDistinct(),
    index("location_nodes_path_idx").on(t.path),
    index("location_nodes_parent_idx").on(t.parentId),
  ],
);

/* ------------------------------------------------------------------ */
/* Categories, disciplines, custom fields                              */
/* ------------------------------------------------------------------ */

export const disciplines = pgTable(
  "disciplines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    code: varchar("code", { length: 20 }).notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("disciplines_org_code_uq").on(t.orgId, t.code)],
);

export const assetCategories = pgTable(
  "asset_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    parentId: uuid("parent_id").references((): AnyPgColumn => assetCategories.id),
    level: categoryLevelEnum("level").notNull(),
    code: varchar("code", { length: 30 }).notNull(),
    name: text("name").notNull(),
    disciplineId: uuid("discipline_id").references(() => disciplines.id),
    defaultUsefulLifeYears: numeric("default_useful_life_years", { precision: 5, scale: 1, mode: "number" }),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("asset_categories_org_code_uq").on(t.orgId, t.code)],
);

/** Category-specific technical fields. Apply to the category and everything beneath it. */
export const categoryFields = pgTable(
  "category_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    categoryId: uuid("category_id").notNull().references(() => assetCategories.id),
    key: varchar("key", { length: 40 }).notNull(),
    label: text("label").notNull(),
    fieldType: fieldTypeEnum("field_type").notNull(),
    unit: varchar("unit", { length: 20 }),
    options: jsonb("options").$type<string[]>(),
    required: boolean("required").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("category_fields_cat_key_uq").on(t.categoryId, t.key)],
);

/* ------------------------------------------------------------------ */
/* Users, sessions, roles, permissions, scopes                         */
/* ------------------------------------------------------------------ */

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    /** The assigned User ID people log in with. Stored lower-case. */
    userCode: varchar("user_code", { length: 40 }).notNull(),
    employeeId: varchar("employee_id", { length: 40 }),
    email: varchar("email", { length: 254 }),
    fullName: text("full_name").notNull(),
    jobTitle: text("job_title"),
    passwordHash: text("password_hash"),
    status: userStatusEnum("status").notNull().default("invited"),
    /** When true the user is not limited to specific locations. */
    allLocations: boolean("all_locations").notNull().default(false),
    failedLoginCount: integer("failed_login_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    /** Set for people who work for a contractor: they only see that contractor's work orders. */
    contractorId: uuid("contractor_id").references((): AnyPgColumn => contractors.id),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    /** TOTP secret, AES-256-GCM encrypted with APP_SECRET. Only used once mfaEnabledAt is set. */
    mfaSecretEnc: text("mfa_secret_enc"),
    mfaEnabledAt: timestamp("mfa_enabled_at", { withTimezone: true }),
    /** SHA-256 hashes of unused one-time recovery codes. */
    mfaRecoveryHashes: jsonb("mfa_recovery_hashes").$type<string[]>().notNull().default([]),
    /** Last accepted TOTP time step, so a code can't be replayed. */
    mfaLastStep: integer("mfa_last_step"),
    /** Send in-app notifications by email too (needs an email address and SMTP). */
    emailNotifications: boolean("email_notifications").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("users_user_code_uq").on(sql`lower(${t.userCode})`),
    uniqueIndex("users_employee_id_uq").on(sql`lower(${t.employeeId})`),
    uniqueIndex("users_email_uq").on(sql`lower(${t.email})`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the session token. The raw token only ever lives in the user's cookie. */
    id: varchar("id", { length: 64 }).primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    ip: varchar("ip", { length: 64 }),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const userTokens = pgTable("user_tokens", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id),
  purpose: tokenPurposeEnum("purpose").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const roles = pgTable(
  "roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    code: varchar("code", { length: 40 }).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    isSystem: boolean("is_system").notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex("roles_org_code_uq").on(t.orgId, t.code)],
);

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id").notNull().references(() => roles.id),
    module: varchar("module", { length: 40 }).notNull(),
    action: varchar("action", { length: 20 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.module, t.action] })],
);

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id").notNull().references(() => users.id),
    roleId: uuid("role_id").notNull().references(() => roles.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })],
);

export const userScopes = pgTable(
  "user_scopes",
  {
    userId: uuid("user_id").notNull().references(() => users.id),
    locationId: uuid("location_id").notNull().references(() => locationNodes.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.locationId] })],
);

/* ------------------------------------------------------------------ */
/* Asset master record                                                 */
/* ------------------------------------------------------------------ */

const money = (name: string) => numeric(name, { precision: 14, scale: 2, mode: "number" });

export const assets = pgTable(
  "assets",
  {
    // Identification
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    assetCode: varchar("asset_code", { length: 40 }).notNull(),
    qrRef: varchar("qr_ref", { length: 80 }),
    legacyId: varchar("legacy_id", { length: 80 }),
    assetTag: varchar("asset_tag", { length: 80 }),
    name: text("name").notNull(),
    description: text("description"),
    categoryId: uuid("category_id").notNull().references(() => assetCategories.id),
    subcategoryId: uuid("subcategory_id").references(() => assetCategories.id),
    typeId: uuid("type_id").references(() => assetCategories.id),
    disciplineId: uuid("discipline_id").references(() => disciplines.id),
    parentAssetId: uuid("parent_asset_id").references((): AnyPgColumn => assets.id),
    isCriticalEquipment: boolean("is_critical_equipment").notNull().default(false),

    // Location (denormalised path drives location-scoped access checks)
    locationId: uuid("location_id").notNull().references(() => locationNodes.id),
    locationPath: text("location_path").notNull(),
    locationDetail: text("location_detail"),
    gpsLat: doublePrecision("gps_lat"),
    gpsLng: doublePrecision("gps_lng"),

    // Technical
    manufacturer: text("manufacturer"),
    brand: text("brand"),
    modelNumber: text("model_number"),
    serialNumber: text("serial_number"),
    capacity: text("capacity"),
    rating: text("rating"),
    powerSupply: text("power_supply"),
    technicalSpecs: text("technical_specs"),
    installationDetails: text("installation_details"),
    operatingParameters: text("operating_parameters"),
    meterType: text("meter_type"),
    customFields: jsonb("custom_fields").$type<Record<string, unknown>>().notNull().default({}),

    // Procurement and ownership
    supplier: text("supplier"),
    purchaseOrderNo: varchar("purchase_order_no", { length: 60 }),
    procurementDate: date("procurement_date"),
    purchaseCost: money("purchase_cost"),
    currency: varchar("currency", { length: 3 }).notNull().default("AED"),
    installationCost: money("installation_cost"),
    commissioningCost: money("commissioning_cost"),
    replacementCost: money("replacement_cost"),
    ownership: ownershipEnum("ownership"),
    responsibleDepartment: text("responsible_department"),
    responsibleTeam: text("responsible_team"),
    assignedContractor: text("assigned_contractor"),

    // Dates and useful life
    acquisitionDate: date("acquisition_date"),
    installationDate: date("installation_date"),
    commissioningDate: date("commissioning_date"),
    inServiceDate: date("in_service_date"),
    usefulLifeYears: numeric("useful_life_years", { precision: 5, scale: 1, mode: "number" }),
    /** Operating environment shortens design life (factor set in engine settings). */
    environment: environmentEnum("environment").notNull().default("indoor"),
    expectedReplacementDate: date("expected_replacement_date"),
    warrantyStartDate: date("warranty_start_date"),
    warrantyExpiryDate: date("warranty_expiry_date"),
    decommissioningDate: date("decommissioning_date"),
    disposalDate: date("disposal_date"),

    // Maintenance classification
    maintenanceClass: maintenanceClassEnum("maintenance_class").notNull(),
    maintenanceStrategy: maintenanceStrategyEnum("maintenance_strategy").notNull().default("none"),
    ppmRequired: boolean("ppm_required").notNull().default(false),
    maintenanceFrequency: varchar("maintenance_frequency", { length: 40 }),
    maintenanceResponsibility: text("maintenance_responsibility"),
    maintenanceContractor: text("maintenance_contractor"),
    serviceContractRef: varchar("service_contract_ref", { length: 80 }),

    // Status (separate fields, by design)
    operationalStatus: operationalStatusEnum("operational_status").notNull().default("in_service"),
    condition: conditionEnum("condition").notNull().default("not_assessed"),
    criticality: criticalityEnum("criticality").notNull().default("medium"),
    lifecycleStage: lifecycleStageEnum("lifecycle_stage").notNull().default("operational"),

    // Record control
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedReason: text("archived_reason"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").references(() => users.id),
    updatedBy: uuid("updated_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("assets_org_code_uq").on(t.orgId, t.assetCode),
    index("assets_location_path_idx").on(t.locationPath),
    index("assets_category_idx").on(t.categoryId),
    index("assets_serial_idx").on(sql`lower(${t.serialNumber})`),
    index("assets_legacy_idx").on(t.legacyId),
    index("assets_tag_idx").on(t.assetTag),
    // Non-maintainable assets never get planned maintenance unless explicitly configured.
    check(
      "assets_nonmaint_no_ppm",
      sql`${t.maintenanceClass} = 'maintainable' OR (${t.ppmRequired} = false AND ${t.maintenanceStrategy} IN ('none','run_to_failure'))`,
    ),
    check("assets_not_own_parent", sql`${t.parentAssetId} IS NULL OR ${t.parentAssetId} <> ${t.id}`),
    check("assets_useful_life_positive", sql`${t.usefulLifeYears} IS NULL OR ${t.usefulLifeYears} > 0`),
  ],
);

/* ------------------------------------------------------------------ */
/* Lifecycle timeline and audit log (append-only, enforced by triggers) */
/* ------------------------------------------------------------------ */

export const lifecycleEvents = pgTable(
  "lifecycle_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    eventType: lifecycleEventTypeEnum("event_type").notNull(),
    eventDate: date("event_date").notNull(),
    description: text("description").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>(),
    recordedBy: uuid("recorded_by").references(() => users.id),
    approvalRequired: boolean("approval_required").notNull().default(false),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    relatedReference: varchar("related_reference", { length: 120 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lifecycle_events_asset_idx").on(t.assetId, t.eventDate)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").references(() => organizations.id),
    actorId: uuid("actor_id").references(() => users.id),
    action: varchar("action", { length: 60 }).notNull(),
    entityType: varchar("entity_type", { length: 40 }).notNull(),
    entityId: varchar("entity_id", { length: 64 }),
    summary: text("summary"),
    changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>(),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    ip: varchar("ip", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_logs_entity_idx").on(t.entityType, t.entityId),
    index("audit_logs_created_idx").on(t.createdAt),
  ],
);

/* ------------------------------------------------------------------ */
/* Import batches (preview → commit, with a downloadable error report)  */
/* ------------------------------------------------------------------ */

export type ImportRowResult = {
  row: number;
  data: Record<string, string>;
  errors: string[];
  warnings: string[];
  assetId?: string;
  assetCode?: string;
};

export const importBatches = pgTable("import_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  fileName: text("file_name").notNull(),
  status: importStatusEnum("status").notNull().default("previewed"),
  totalRows: integer("total_rows").notNull(),
  validRows: integer("valid_rows").notNull(),
  invalidRows: integer("invalid_rows").notNull(),
  committedRows: integer("committed_rows").notNull().default(0),
  rows: jsonb("rows").$type<ImportRowResult[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  committedAt: timestamp("committed_at", { withTimezone: true }),
});

/* ------------------------------------------------------------------ */
/* Phase 2: lifecycle intelligence                                     */
/* ------------------------------------------------------------------ */

const voidable = {
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  voidedBy: uuid("voided_by").references(() => users.id),
  voidReason: text("void_reason"),
};

/** Condition grade 1 (very good) to 5 (very poor). Append-only; a wrong entry is voided, never edited. */
export const conditionAssessments = pgTable(
  "condition_assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    grade: integer("grade").notNull(),
    assessedOn: date("assessed_on").notNull(),
    method: assessmentMethodEnum("method").notNull().default("visual"),
    assessor: text("assessor"),
    notes: text("notes"),
    recordedBy: uuid("recorded_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    ...voidable,
  },
  (t) => [index("condition_assessments_asset_idx").on(t.assetId, t.assessedOn), check("condition_grade_range", sql`${t.grade} BETWEEN 1 AND 5`)],
);

/**
 * What was found on one part of an asset, or that the part was replaced. Which parts exist comes from
 * lib/part-catalogue.ts, so part_key is checked by the service. Append-only like assessments.
 */
export const partRecords = pgTable(
  "part_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    partKey: varchar("part_key", { length: 40 }).notNull(),
    kind: varchar("kind", { length: 20 }).$type<"check" | "replacement">().notNull(),
    /** Set for a check, empty for a replacement. */
    state: varchar("state", { length: 20 }).$type<"good" | "worn" | "poor" | "not_usable">(),
    doneOn: date("done_on").notNull(),
    doneBy: text("done_by"),
    reference: varchar("reference", { length: 120 }),
    notes: text("notes"),
    recordedBy: uuid("recorded_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    ...voidable,
  },
  (t) => [
    index("part_records_asset_idx").on(t.assetId, t.partKey, t.doneOn),
    check("part_records_kind", sql`(${t.kind} = 'check' AND ${t.state} IS NOT NULL AND ${t.state} IN ('good','worn','poor','not_usable')) OR (${t.kind} = 'replacement' AND ${t.state} IS NULL)`),
  ],
);

/** Statutory, third-party and routine inspections, with the next due date. Append-only like assessments. */
export const inspections = pgTable(
  "inspections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    inspectionType: inspectionTypeEnum("inspection_type").notNull(),
    inspectedOn: date("inspected_on").notNull(),
    result: inspectionResultEnum("result").notNull(),
    inspector: text("inspector"),
    company: text("company"),
    certificateNo: varchar("certificate_no", { length: 80 }),
    findings: text("findings"),
    nextDueOn: date("next_due_on"),
    recordedBy: uuid("recorded_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    ...voidable,
  },
  (t) => [index("inspections_asset_idx").on(t.assetId, t.inspectedOn), index("inspections_due_idx").on(t.nextDueOn)],
);

/** Files live in object storage; this row is the index and the access-control anchor. */
export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    kind: documentKindEnum("kind").notNull(),
    title: text("title").notNull(),
    fileName: text("file_name").notNull(),
    contentType: varchar("content_type", { length: 120 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    storageKey: text("storage_key").notNull().unique(),
    inspectionId: uuid("inspection_id").references(() => inspections.id),
    warrantyId: uuid("warranty_id").references((): AnyPgColumn => warranties.id),
    workOrderId: uuid("work_order_id").references((): AnyPgColumn => workOrders.id),
    disposalId: uuid("disposal_id").references((): AnyPgColumn => assetDisposals.id),
    uploadedBy: uuid("uploaded_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedBy: uuid("archived_by").references(() => users.id),
  },
  (t) => [index("documents_asset_idx").on(t.assetId)],
);

export const warranties = pgTable(
  "warranties",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    provider: text("provider").notNull(),
    reference: varchar("reference", { length: 80 }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    coverage: text("coverage"),
    contact: text("contact"),
    notes: text("notes"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("warranties_asset_idx").on(t.assetId), index("warranties_end_idx").on(t.endDate), check("warranty_dates", sql`${t.endDate} >= ${t.startDate}`)],
);

export const warrantyClaims = pgTable(
  "warranty_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    warrantyId: uuid("warranty_id").notNull().references(() => warranties.id),
    raisedOn: date("raised_on").notNull(),
    description: text("description").notNull(),
    claimRef: varchar("claim_ref", { length: 80 }),
    status: warrantyClaimStatusEnum("status").notNull().default("open"),
    outcome: text("outcome"),
    closedOn: date("closed_on"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    ...timestamps,
  },
  (t) => [index("warranty_claims_warranty_idx").on(t.warrantyId)],
);

/** Latest engine result per asset, so the register can sort and filter by health. Recomputed on every change. */
export const assetEvaluations = pgTable(
  "asset_evaluations",
  {
    assetId: uuid("asset_id").primaryKey().references(() => assets.id),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    health: integer("health"),
    stage: varchar("stage", { length: 30 }).notNull(),
    recommendation: varchar("recommendation", { length: 20 }).notNull(),
    risk: numeric("risk", { precision: 7, scale: 2, mode: "number" }),
    lifeUsed: numeric("life_used", { precision: 6, scale: 3, mode: "number" }),
    remainingLifeYears: numeric("remaining_life_years", { precision: 6, scale: 2, mode: "number" }),
    replacementYear: integer("replacement_year"),
    conditionGrade: integer("condition_grade"),
    result: jsonb("result").$type<Record<string, unknown>>().notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("asset_evaluations_org_idx").on(t.orgId, t.recommendation), index("asset_evaluations_risk_idx").on(t.orgId, t.risk)],
);

/* ------------------------------------------------------------------ */
/* Phase 3: contractors, PPM schedules, work orders, notifications     */
/* ------------------------------------------------------------------ */

export const contractors = pgTable(
  "contractors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    code: varchar("code", { length: 20 }).notNull(),
    name: text("name").notNull(),
    trades: text("trades"),
    contactName: text("contact_name"),
    phone: varchar("phone", { length: 40 }),
    email: varchar("email", { length: 254 }),
    tradeLicenceNo: varchar("trade_licence_no", { length: 60 }),
    tradeLicenceExpiry: date("trade_licence_expiry"),
    insuranceExpiry: date("insurance_expiry"),
    notes: text("notes"),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references((): AnyPgColumn => users.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("contractors_org_code_uq").on(t.orgId, sql`lower(${t.code})`)],
);

/** Sites a contractor is engaged on. Work orders for assets elsewhere can't be given to them. */
export const contractorSites = pgTable(
  "contractor_sites",
  {
    contractorId: uuid("contractor_id").notNull().references(() => contractors.id),
    locationId: uuid("location_id").notNull().references(() => locationNodes.id),
  },
  (t) => [primaryKey({ columns: [t.contractorId, t.locationId] })],
);

export const ppmSchedules = pgTable(
  "ppm_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    title: text("title").notNull(),
    workType: workTypeEnum("work_type").notNull().default("preventive"),
    frequency: varchar("frequency", { length: 40 }).notNull(),
    nextDueOn: date("next_due_on").notNull(),
    /** Work orders are raised this many days before the due date. */
    leadDays: integer("lead_days").notNull().default(7),
    contractorId: uuid("contractor_id").references(() => contractors.id),
    assigneeId: uuid("assignee_id").references(() => users.id),
    tasks: text("tasks"),
    estimatedHours: numeric("estimated_hours", { precision: 8, scale: 2, mode: "number" }),
    active: boolean("active").notNull().default(true),
    pausedReason: text("paused_reason"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedBy: uuid("archived_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("ppm_schedules_asset_idx").on(t.assetId),
    index("ppm_schedules_due_idx").on(t.orgId, t.nextDueOn),
    check("ppm_lead_days", sql`${t.leadDays} BETWEEN 0 AND 90`),
    check("ppm_planned_type", sql`${t.workType} IN ('planned','preventive','statutory','condition_based','inspection_visit')`),
  ],
);

export const workOrders = pgTable(
  "work_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    woNumber: varchar("wo_number", { length: 30 }).notNull(),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    workType: workTypeEnum("work_type").notNull(),
    priority: workPriorityEnum("priority").notNull().default("medium"),
    status: workStatusEnum("status").notNull().default("open"),
    title: text("title").notNull(),
    problem: text("problem"),
    reportedOn: date("reported_on").notNull(),
    reportedBy: text("reported_by"),
    /** Null when raised by the PPM scheduler. */
    raisedBy: uuid("raised_by").references(() => users.id),
    /** Reference in another system (e.g. the CAFM work order number) for records entered after the fact. */
    externalRef: varchar("external_ref", { length: 60 }),
    scheduledFor: date("scheduled_for"),
    dueBy: date("due_by"),
    ppmScheduleId: uuid("ppm_schedule_id").references(() => ppmSchedules.id),
    contractorId: uuid("contractor_id").references(() => contractors.id),
    assigneeId: uuid("assignee_id").references(() => users.id),
    attendedOn: date("attended_on"),
    completedOn: date("completed_on"),
    completedBy: uuid("completed_by").references(() => users.id),
    technician: text("technician"),
    workPerformed: text("work_performed"),
    rootCause: text("root_cause"),
    actionTaken: text("action_taken"),
    recommendations: text("recommendations"),
    materials: text("materials"),
    partsReplaced: text("parts_replaced"),
    labourHours: numeric("labour_hours", { precision: 8, scale: 2, mode: "number" }),
    labourCost: money("labour_cost"),
    partsCost: money("parts_cost"),
    contractorCost: money("contractor_cost"),
    totalCost: numeric("total_cost", { precision: 14, scale: 2, mode: "number" }).generatedAlwaysAs(
      sql`coalesce(labour_cost, 0) + coalesce(parts_cost, 0) + coalesce(contractor_cost, 0)`,
    ),
    currency: varchar("currency", { length: 3 }).notNull().default("AED"),
    downtimeHours: numeric("downtime_hours", { precision: 10, scale: 2, mode: "number" }),
    nextServiceOn: date("next_service_on"),
    holdReason: text("hold_reason"),
    verifiedBy: uuid("verified_by").references(() => users.id),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verificationNotes: text("verification_notes"),
    cancelledReason: text("cancelled_reason"),
    /** Entered after the fact from paper or another system, not worked through the portal. */
    isHistorical: boolean("is_historical").notNull().default(false),
    version: integer("version").notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("work_orders_org_number_uq").on(t.orgId, t.woNumber),
    uniqueIndex("work_orders_ppm_due_uq").on(t.ppmScheduleId, t.dueBy).where(sql`${t.ppmScheduleId} IS NOT NULL`),
    index("work_orders_asset_idx").on(t.assetId, t.reportedOn),
    index("work_orders_status_idx").on(t.orgId, t.status),
    index("work_orders_contractor_idx").on(t.contractorId),
    check("wo_costs_positive", sql`coalesce(${t.labourCost},0) >= 0 AND coalesce(${t.partsCost},0) >= 0 AND coalesce(${t.contractorCost},0) >= 0 AND coalesce(${t.labourHours},0) >= 0 AND coalesce(${t.downtimeHours},0) >= 0`),
    check("wo_completed_after_reported", sql`${t.completedOn} IS NULL OR ${t.completedOn} >= ${t.reportedOn}`),
    check("wo_closed_is_verified", sql`${t.status} <> 'closed' OR (${t.completedOn} IS NOT NULL AND ${t.verifiedAt} IS NOT NULL)`),
  ],
);

/* ------------------------------------------------------------------ */
/* Reactive calls read from the CAFM                                    */
/* ------------------------------------------------------------------ */

/** What the CAFM calls an "asset" on a call. In practice often a building, so it is tied to a portal location. */
export const cafmPlaces = pgTable(
  "cafm_places",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    reference: varchar("reference", { length: 200 }).notNull(),
    name: text("name"),
    locationId: uuid("location_id").references(() => locationNodes.id),
    /** Set when a person chose the location. Null when it was matched by its code, or not at all. */
    linkedBy: uuid("linked_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("cafm_places_ref_uq").on(t.orgId, t.reference)],
);

/** A copy of one reactive call. The CAFM stays the master: these columns are overwritten on every read. */
export const cafmCalls = pgTable(
  "cafm_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    externalId: varchar("external_id", { length: 100 }).notNull(),
    number: varchar("number", { length: 60 }).notNull(),
    status: varchar("status", { length: 60 }).notNull(),
    title: text("title").notNull(),
    description: text("description"),
    note: text("note"),
    priority: text("priority"),
    technician: text("technician"),
    placeId: uuid("place_id").references(() => cafmPlaces.id),
    reportedAt: timestamp("reported_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    /** The portal's own part, never touched by a read: the service record made from this call, or that it needs none. */
    workOrderId: uuid("work_order_id").references(() => workOrders.id),
    noAsset: boolean("no_asset").notNull().default(false),
  },
  (t) => [
    uniqueIndex("cafm_calls_external_uq").on(t.orgId, t.externalId),
    index("cafm_calls_reported_idx").on(t.orgId, t.reportedAt),
    index("cafm_calls_place_idx").on(t.placeId),
    check("cafm_calls_one_answer", sql`NOT (${t.noAsset} AND ${t.workOrderId} IS NOT NULL)`),
  ],
);

/** One row per organisation: when the CAFM was last read and how it went. */
export const cafmSync = pgTable("cafm_sync", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id),
  startedAt: timestamp("started_at", { withTimezone: true }),
  /** Set while a read is running, so two processes never read at the same time. */
  running: boolean("running").notNull().default(false),
  succeededAt: timestamp("succeeded_at", { withTimezone: true }),
  error: text("error"),
});

/* ------------------------------------------------------------------ */
/* Spare parts stock                                                   */
/* ------------------------------------------------------------------ */

/**
 * One spare part in one store. The same part kept in two stores is two rows, so each has its own count
 * and minimum. No prices here on purpose. on_hand only changes together with a stock_movements row.
 */
export const spareParts = pgTable(
  "spare_parts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    code: varchar("code", { length: 40 }).notNull(),
    name: text("name").notNull(),
    unit: varchar("unit", { length: 12 }).notNull(),
    /** Where it is kept. Empty = the central store, which everyone with stock access can draw from. */
    locationId: uuid("location_id").references(() => locationNodes.id),
    shelf: varchar("shelf", { length: 60 }),
    /** The kind of asset it is for; these come first when a job is on such an asset. */
    categoryId: uuid("category_id").references(() => assetCategories.id),
    manufacturer: text("manufacturer"),
    supplier: text("supplier"),
    notes: text("notes"),
    /** Empty = no minimum, never reported as short. */
    minLevel: numeric("min_level", { precision: 12, scale: 2, mode: "number" }),
    onHand: numeric("on_hand", { precision: 12, scale: 2, mode: "number" }).notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("spare_parts_code_store_uq").on(t.orgId, sql`lower(${t.code})`, sql`coalesce(${t.locationId}, '00000000-0000-0000-0000-000000000000'::uuid)`),
    check("spare_parts_not_negative", sql`${t.onHand} >= 0 AND coalesce(${t.minLevel}, 0) >= 0`),
  ],
);

/** Every change to a stock count, in order. Append-only (database trigger); a mistake is put right with a new count. */
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sparePartId: uuid("spare_part_id").notNull().references(() => spareParts.id),
    kind: varchar("kind", { length: 12 }).$type<"opening" | "received" | "used" | "returned" | "counted">().notNull(),
    /** Signed: what the movement added to the count. */
    quantity: numeric("quantity", { precision: 12, scale: 2, mode: "number" }).notNull(),
    balance: numeric("balance", { precision: 12, scale: 2, mode: "number" }).notNull(),
    workOrderId: uuid("work_order_id").references(() => workOrders.id),
    reference: varchar("reference", { length: 120 }),
    note: text("note"),
    by: uuid("by").notNull().references(() => users.id),
    at: timestamp("at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    index("stock_movements_part_idx").on(t.sparePartId, t.at),
    index("stock_movements_wo_idx").on(t.workOrderId),
    check(
      "stock_movements_kind",
      sql`(${t.kind} IN ('opening','received') AND ${t.quantity} > 0 AND ${t.workOrderId} IS NULL) OR (${t.kind} = 'counted' AND ${t.workOrderId} IS NULL) OR (${t.kind} = 'used' AND ${t.quantity} < 0 AND ${t.workOrderId} IS NOT NULL) OR (${t.kind} = 'returned' AND ${t.quantity} > 0 AND ${t.workOrderId} IS NOT NULL)`,
    ),
    check("stock_movements_balance", sql`${t.balance} >= 0`),
  ],
);

/** Every change to a work order, in order. Append-only (database trigger). */
export const workOrderUpdates = pgTable(
  "work_order_updates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workOrderId: uuid("work_order_id").notNull().references(() => workOrders.id),
    kind: varchar("kind", { length: 20 }).notNull(),
    fromStatus: workStatusEnum("from_status"),
    toStatus: workStatusEnum("to_status"),
    note: text("note"),
    by: uuid("by").references(() => users.id),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("work_order_updates_wo_idx").on(t.workOrderId, t.at)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    kind: varchar("kind", { length: 40 }).notNull(),
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.readAt, t.createdAt)],
);

/* ------------------------------------------------------------------ */
/* Phase 4: financial records, replacement planning, disposal          */
/* ------------------------------------------------------------------ */

export const financialEntryTypeEnum = pgEnum("financial_entry_type", [
  "capital_improvement",
  "external_repair",
  "maintenance_contract",
  "insurance",
  "energy",
  "other_cost",
  "disposal_cost",
  "disposal_proceeds",
]);
export const replacementStatusEnum = pgEnum("replacement_status", ["proposed", "approved", "ordered", "deferred", "completed", "cancelled"]);
export const replacementPriorityEnum = pgEnum("replacement_priority", ["urgent", "high", "medium", "low"]);
export const disposalStatusEnum = pgEnum("disposal_status", ["requested", "approved", "rejected", "completed", "cancelled"]);
export const disposalReasonEnum = pgEnum("disposal_reason", ["end_of_life", "beyond_economic_repair", "damaged", "obsolete", "replaced", "surplus", "lost_or_stolen", "regulatory"]);
export const disposalMethodEnum = pgEnum("disposal_method", ["sale", "scrap_recycle", "donation", "return_to_supplier", "trade_in", "write_off", "transfer"]);

/**
 * Costs and income against an asset after it was bought (the purchase, installation and commissioning
 * costs live on the asset record; work order costs on the work orders). Append-only with a void stamp.
 */
export const financialEntries = pgTable(
  "financial_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    entryType: financialEntryTypeEnum("entry_type").notNull(),
    entryDate: date("entry_date").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2, mode: "number" }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    description: text("description").notNull(),
    reference: varchar("reference", { length: 80 }),
    supplier: text("supplier"),
    disposalId: uuid("disposal_id").references((): AnyPgColumn => assetDisposals.id),
    recordedBy: uuid("recorded_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by").references(() => users.id),
    voidReason: text("void_reason"),
  },
  (t) => [index("financial_entries_asset_idx").on(t.assetId, t.entryDate), check("fin_amount_positive", sql`${t.amount} > 0`)],
);

export const replacementPlans = pgTable(
  "replacement_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    status: replacementStatusEnum("status").notNull().default("proposed"),
    priority: replacementPriorityEnum("priority").notNull().default("medium"),
    plannedYear: integer("planned_year").notNull(),
    estimatedCost: numeric("estimated_cost", { precision: 14, scale: 2, mode: "number" }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    justification: text("justification").notNull(),
    proposedSpec: text("proposed_spec"),
    budgetRef: varchar("budget_ref", { length: 80 }),
    proposedBy: uuid("proposed_by").notNull().references(() => users.id),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvalNotes: text("approval_notes"),
    statusReason: text("status_reason"),
    completedOn: date("completed_on"),
    actualCost: numeric("actual_cost", { precision: 14, scale: 2, mode: "number" }),
    replacementAssetId: uuid("replacement_asset_id").references((): AnyPgColumn => assets.id),
    version: integer("version").notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("replacement_one_open_uq").on(t.assetId).where(sql`${t.status} IN ('proposed','approved','ordered','deferred')`),
    index("replacement_plans_year_idx").on(t.orgId, t.plannedYear),
    check("rp_cost_positive", sql`${t.estimatedCost} >= 0 AND coalesce(${t.actualCost}, 0) >= 0`),
    check("rp_year_sane", sql`${t.plannedYear} BETWEEN 2000 AND 2100`),
    check("rp_completed", sql`${t.status} <> 'completed' OR ${t.completedOn} IS NOT NULL`),
    check("rp_approved", sql`${t.status} NOT IN ('approved','ordered','completed') OR ${t.approvedAt} IS NOT NULL`),
  ],
);

export const assetDisposals = pgTable(
  "asset_disposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    status: disposalStatusEnum("status").notNull().default("requested"),
    reason: disposalReasonEnum("reason").notNull(),
    method: disposalMethodEnum("method").notNull(),
    justification: text("justification").notNull(),
    proposedDate: date("proposed_date"),
    estimatedProceeds: numeric("estimated_proceeds", { precision: 14, scale: 2, mode: "number" }),
    estimatedCost: numeric("estimated_cost", { precision: 14, scale: 2, mode: "number" }),
    environmentalNotes: text("environmental_notes"),
    requestedBy: uuid("requested_by").notNull().references(() => users.id),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNotes: text("decision_notes"),
    disposedOn: date("disposed_on"),
    disposedTo: text("disposed_to"),
    actualProceeds: numeric("actual_proceeds", { precision: 14, scale: 2, mode: "number" }),
    actualCost: numeric("actual_cost", { precision: 14, scale: 2, mode: "number" }),
    certificateRef: varchar("certificate_ref", { length: 120 }),
    completedBy: uuid("completed_by").references(() => users.id),
    cancelledReason: text("cancelled_reason"),
    currency: varchar("currency", { length: 3 }).notNull(),
    version: integer("version").notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("disposal_one_open_uq").on(t.assetId).where(sql`${t.status} IN ('requested','approved')`),
    index("asset_disposals_status_idx").on(t.orgId, t.status),
    check("disp_money_positive", sql`coalesce(${t.estimatedProceeds},0) >= 0 AND coalesce(${t.estimatedCost},0) >= 0 AND coalesce(${t.actualProceeds},0) >= 0 AND coalesce(${t.actualCost},0) >= 0`),
    check("disp_decided", sql`${t.status} NOT IN ('approved','rejected','completed') OR ${t.decidedAt} IS NOT NULL`),
    check("disp_completed", sql`${t.status} <> 'completed' OR (${t.disposedOn} IS NOT NULL AND ${t.completedBy} IS NOT NULL)`),
  ],
);

/* ------------------------------------------------------------------ */
/* Phase 5: API keys, webhooks, email                                  */
/* ------------------------------------------------------------------ */

export const deliveryStatusEnum = pgEnum("delivery_status", ["pending", "succeeded", "failed"]);

/**
 * API keys act as the user who created them, with that user's live permissions and location scope,
 * optionally limited to reading. Only the SHA-256 of the key is stored; the key is shown once.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    /** First characters of the key, shown so people can tell keys apart. */
    prefix: varchar("prefix", { length: 20 }).notNull(),
    keyHash: varchar("key_hash", { length: 64 }).notNull(),
    readOnly: boolean("read_only").notNull().default(true),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    lastUsedIp: varchar("last_used_ip", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id),
  },
  (t) => [uniqueIndex("api_keys_hash_uq").on(t.keyHash), index("api_keys_user_idx").on(t.userId)],
);

export const webhooks = pgTable(
  "webhooks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    name: text("name").notNull(),
    url: text("url").notNull(),
    /** Signing secret, AES-256-GCM encrypted with APP_SECRET. */
    secretEnc: text("secret_enc").notNull(),
    events: text("events").array().notNull(),
    active: boolean("active").notNull().default(true),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    disabledReason: text("disabled_reason"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("webhooks_org_idx").on(t.orgId)],
);

/** Outbox: written in the same transaction as the change, delivered afterwards with retries. */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    webhookId: uuid("webhook_id").notNull().references(() => webhooks.id),
    event: varchar("event", { length: 60 }).notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: deliveryStatusEnum("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    responseCode: integer("response_code"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (t) => [index("webhook_deliveries_due_idx").on(t.status, t.nextAttemptAt), index("webhook_deliveries_hook_idx").on(t.webhookId, t.createdAt)],
);

export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").references(() => organizations.id),
    userId: uuid("user_id").references(() => users.id),
    kind: varchar("kind", { length: 40 }).notNull(),
    toAddress: varchar("to_address", { length: 254 }).notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: deliveryStatusEnum("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("email_outbox_due_idx").on(t.status, t.nextAttemptAt)],
);
