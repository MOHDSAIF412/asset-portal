/** Labels and ordered values for the controlled vocabularies. Shared by server and UI; no business rules here. */

export const MAINTENANCE_CLASS = { maintainable: "Maintainable", non_maintainable: "Non-maintainable" } as const;
export const OPERATIONAL_STATUS = {
  in_service: "In service",
  standby: "Standby",
  under_repair: "Under repair",
  out_of_service: "Out of service",
  decommissioned: "Decommissioned",
  disposed: "Disposed",
  lost: "Lost",
} as const;
export const CONDITION = {
  excellent: "Excellent",
  good: "Good",
  fair: "Fair",
  poor: "Poor",
  critical: "Critical",
  not_assessed: "Not assessed",
} as const;
export const CRITICALITY = { critical: "Critical", high: "High", medium: "Medium", low: "Low" } as const;
export const LIFECYCLE_STAGE = {
  planned: "Planned",
  acquired: "Acquired",
  installed: "Installed",
  commissioned: "Commissioned",
  operational: "Operational",
  refurbished: "Refurbished",
  replaced: "Replaced",
  decommissioned: "Decommissioned",
  disposed: "Disposed",
} as const;
export const MAINTENANCE_STRATEGY = {
  ppm: "PPM",
  condition_based: "Condition-based",
  run_to_failure: "Run-to-failure",
  statutory: "Statutory",
  none: "No planned maintenance",
} as const;
export const OWNERSHIP = {
  client: "Client-owned",
  company: "Company-owned",
  leased: "Leased",
  landlord: "Landlord",
  tenant: "Tenant",
  other: "Other",
} as const;
export const MAINTENANCE_FREQUENCY = [
  "Weekly",
  "Fortnightly",
  "Monthly",
  "Bi-monthly",
  "Quarterly",
  "Four-monthly",
  "Half-yearly",
  "Yearly",
  "Two-yearly",
  "Five-yearly",
] as const;
export const LIFECYCLE_EVENT = {
  created: "Asset created",
  acquired: "Asset acquired",
  received: "Asset received",
  installed: "Asset installed",
  commissioned: "Asset commissioned",
  location_changed: "Location changed",
  ownership_changed: "Ownership changed",
  status_changed: "Status changed",
  condition_assessed: "Condition assessed",
  ppm_completed: "PPM completed",
  breakdown_reported: "Breakdown reported",
  repair_completed: "Repair completed",
  component_replaced: "Major component replaced",
  refurbished: "Refurbishment completed",
  warranty_renewed: "Warranty renewed",
  warranty_expired: "Warranty expired",
  temporarily_decommissioned: "Temporarily decommissioned",
  permanently_decommissioned: "Permanently decommissioned",
  replaced: "Asset replaced",
  disposed: "Asset disposed",
  archived: "Record archived",
  restored: "Record restored",
  note: "Note",
  inspection_recorded: "Inspection recorded",
  warranty_registered: "Warranty registered",
  warranty_claim: "Warranty claim",
} as const;
/** Event types a user may record by hand. The rest are written by the system when fields change. */
export const MANUAL_EVENT_TYPES = [
  "acquired",
  "received",
  "installed",
  "commissioned",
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
  "note",
] as const;

export const ENVIRONMENT = { indoor: "Indoor, conditioned", outdoor: "Outdoor / plant room", harsh: "Harsh: roof, coastal, high heat" } as const;
export const ASSESSMENT_METHOD = { visual: "Visual inspection", survey: "Condition survey", test: "Testing / measurement", specialist: "Specialist assessment" } as const;
export const INSPECTION_TYPE = {
  statutory: "Statutory",
  third_party: "Third-party",
  insurance: "Insurance",
  routine: "Routine",
  warranty: "Warranty",
  commissioning: "Commissioning",
} as const;
export const INSPECTION_RESULT = { pass: "Pass", pass_with_observations: "Pass with observations", fail: "Fail" } as const;
export const DOCUMENT_KIND = {
  photo: "Photo",
  manual: "O&M manual",
  warranty: "Warranty document",
  certificate: "Certificate",
  drawing: "Drawing",
  report: "Report",
  datasheet: "Datasheet",
  invoice: "Invoice / PO",
  other: "Other",
  before_photo: "Photo before work",
  after_photo: "Photo after work",
} as const;
export const WORK_TYPE = {
  planned: "Planned maintenance",
  preventive: "Preventive (PPM)",
  corrective: "Corrective",
  reactive: "Reactive",
  breakdown: "Breakdown",
  condition_based: "Condition-based",
  statutory: "Statutory",
  inspection_visit: "Inspection visit",
  emergency: "Emergency repair",
  refurbishment: "Refurbishment",
  component_replacement: "Component replacement",
} as const;
/** Work types a PPM schedule may raise. */
export const PLANNED_WORK_TYPES = ["preventive", "planned", "statutory", "condition_based", "inspection_visit"] as const;
/** Work types whose cost counts as repair spend in the lifecycle engine. */
export const REPAIR_WORK_TYPES = ["corrective", "reactive", "breakdown", "emergency", "component_replacement"] as const;
export const WORK_PRIORITY = { emergency: "Emergency", high: "High", medium: "Medium", low: "Low" } as const;
/** Default response window per priority, in days from reporting, used when no due date is given. */
export const PRIORITY_DUE_DAYS = { emergency: 0, high: 2, medium: 7, low: 30 } as const;
export const WORK_STATUS = {
  open: "Open",
  in_progress: "In progress",
  on_hold: "On hold",
  completed: "Awaiting verification",
  closed: "Closed",
  cancelled: "Cancelled",
} as const;
export const WARRANTY_CLAIM_STATUS = { open: "Open", accepted: "Accepted", rejected: "Rejected", closed: "Closed" } as const;

export type MaintenanceClass = keyof typeof MAINTENANCE_CLASS;
export type OperationalStatus = keyof typeof OPERATIONAL_STATUS;
export type Condition = keyof typeof CONDITION;
export type Criticality = keyof typeof CRITICALITY;
export type LifecycleStage = keyof typeof LIFECYCLE_STAGE;
export type MaintenanceStrategy = keyof typeof MAINTENANCE_STRATEGY;
export type Ownership = keyof typeof OWNERSHIP;
export type LifecycleEventType = keyof typeof LIFECYCLE_EVENT;
export type WorkType = keyof typeof WORK_TYPE;
export type WorkStatus = keyof typeof WORK_STATUS;
export type WorkPriority = keyof typeof WORK_PRIORITY;

export const keys = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
export const label = (o: Record<string, string>, v: string | null | undefined) => (v ? (o[v] ?? v) : "—");
