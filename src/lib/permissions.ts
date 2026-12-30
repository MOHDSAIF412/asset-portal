/**
 * Permission catalogue. Permissions are (module, action) pairs stored per role in the database
 * and are always checked on the server. This file only defines what exists and the starter roles.
 */
export const MODULES = {
  dashboard: "Dashboard",
  assets: "Asset Register",
  categories: "Asset Categories and Types",
  locations: "Asset Locations",
  lifecycle: "Asset Lifecycle",
  maintenance: "Maintenance Management",
  ppm: "PPM Management",
  service_records: "Reactive Maintenance and Service Records",
  condition: "Condition Assessments",
  inspections: "Inspections",
  documents: "Asset Documents",
  warranty: "Warranty Management",
  financials: "Asset Financial Records",
  replacement: "Replacement Planning",
  disposal: "Asset Disposal",
  contractors: "Contractors and Service Providers",
  stock: "Spare Parts Stock",
  reports: "Reports and Analytics",
  approvals: "Notifications and Approvals",
  users: "User and Role Management",
  audit: "Audit Logs",
  settings: "System Settings",
  import_export: "Data Import and Export",
  integrations: "API and External Integrations",
} as const;
export const ACTIONS = { view: "View", create: "Create", edit: "Edit", approve: "Approve", delete: "Delete", export: "Export", manage: "Manage" } as const;

export type Module = keyof typeof MODULES;
export type Action = keyof typeof ACTIONS;
export type Permission = `${Module}:${Action}`;

const ALL_ACTIONS = Object.keys(ACTIONS) as Action[];
const ALL_MODULES = Object.keys(MODULES) as Module[];

const grant = (mods: Module[], acts: Action[]): Permission[] => mods.flatMap((m) => acts.map((a) => `${m}:${a}` as Permission));
const OPERATIONAL: Module[] = [
  "assets",
  "lifecycle",
  "maintenance",
  "ppm",
  "service_records",
  "condition",
  "inspections",
  "documents",
  "warranty",
];

export type RoleTemplate = { code: string; name: string; description: string; allLocationsDefault: boolean; permissions: Permission[] };

export const SYSTEM_ROLES: RoleTemplate[] = [
  {
    code: "super_admin",
    name: "System Super Administrator",
    description: "Full access to every module, including users, roles and settings.",
    allLocationsDefault: true,
    permissions: grant(ALL_MODULES, ALL_ACTIONS),
  },
  {
    code: "org_admin",
    name: "Organization Administrator",
    description: "Runs the organisation: users, locations, categories and all asset data.",
    allLocationsDefault: true,
    permissions: grant(ALL_MODULES, ALL_ACTIONS).filter((p) => p !== "settings:manage" && p !== "integrations:manage"),
  },
  {
    code: "asset_manager",
    name: "Asset Manager",
    description: "Owns the asset register, lifecycle, replacement planning and imports.",
    allLocationsDefault: true,
    permissions: [
      ...grant(["dashboard", "reports"], ["view", "export"]),
      ...grant([...OPERATIONAL, "financials", "replacement", "disposal", "categories", "locations"], ["view", "create", "edit", "approve", "export"]),
      ...grant(["import_export"], ["view", "create", "export"]),
      ...grant(["contractors"], ["view"]),
      ...grant(["stock"], ["view", "create", "edit"]),
      ...grant(["audit"], ["view"]),
    ],
  },
  {
    code: "facilities_manager",
    name: "Facilities Manager",
    description: "Manages operations for assigned sites; approves work and lifecycle events.",
    allLocationsDefault: false,
    permissions: [
      ...grant(["dashboard", "reports"], ["view", "export"]),
      ...grant(OPERATIONAL, ["view", "create", "edit", "approve", "export"]),
      ...grant(["financials", "replacement", "disposal", "locations", "categories", "contractors"], ["view"]),
      ...grant(["replacement", "disposal"], ["create"]),
      ...grant(["stock"], ["view", "create", "edit"]),
      ...grant(["approvals"], ["view", "approve"]),
    ],
  },
  {
    code: "project_manager",
    name: "Project Manager",
    description: "Oversees assigned contracts and projects; read and approve.",
    allLocationsDefault: false,
    permissions: [
      ...grant(["dashboard", "reports"], ["view", "export"]),
      ...grant([...OPERATIONAL, "financials", "replacement", "locations", "categories", "contractors"], ["view", "export"]),
      ...grant(["stock"], ["view"]),
      ...grant(["approvals"], ["view", "approve"]),
    ],
  },
  {
    code: "engineer",
    name: "Engineer",
    description: "Maintains technical data and records lifecycle events on assigned sites.",
    allLocationsDefault: false,
    permissions: [
      ...grant(["dashboard"], ["view"]),
      ...grant(OPERATIONAL, ["view", "create", "edit"]),
      ...grant(["locations", "categories", "stock"], ["view"]),
    ],
  },
  {
    code: "technician",
    name: "Technician",
    description: "Field user: views assets and records work on assigned sites.",
    allLocationsDefault: false,
    permissions: [
      ...grant(["assets", "lifecycle", "locations", "categories"], ["view"]),
      ...grant(["lifecycle", "service_records", "inspections", "condition", "maintenance"], ["create"]),
      ...grant(["service_records", "inspections", "condition", "ppm", "maintenance"], ["view"]),
      ...grant(["maintenance"], ["edit"]),
      ...grant(["documents"], ["view", "create"]),
      ...grant(["warranty", "stock"], ["view"]),
    ],
  },
  {
    code: "helpdesk",
    name: "Helpdesk Operator",
    description: "Logs requests and looks up assets.",
    allLocationsDefault: true,
    permissions: [
      ...grant(["dashboard", "assets", "lifecycle", "locations", "categories", "maintenance", "service_records", "contractors", "stock"], ["view"]),
      ...grant(["service_records", "maintenance"], ["create"]),
    ],
  },
  {
    code: "contractor",
    name: "Contractor",
    description: "External service provider. Sees only assigned sites.",
    allLocationsDefault: false,
    permissions: [
      ...grant(["assets", "lifecycle", "locations"], ["view"]),
      ...grant(["service_records", "ppm", "inspections"], ["view", "create"]),
      ...grant(["documents"], ["view", "create"]),
      ...grant(["maintenance"], ["view", "edit"]),
    ],
  },
  {
    code: "auditor",
    name: "Auditor / Read-only User",
    description: "Read-only access to everything including the audit log.",
    allLocationsDefault: true,
    permissions: grant(ALL_MODULES, ["view"]),
  },
];

/**
 * Permissions added to system roles after their first release. Applied once per organisation
 * (tracked by organizations.role_upgrade_level), so an admin who later removes one keeps that choice.
 */
export const ROLE_UPGRADES: { level: number; role: string; permissions: Permission[] }[] = [
  { level: 1, role: "technician", permissions: [...grant(["documents"], ["view", "create"]), ...grant(["warranty"], ["view"])] },
  { level: 1, role: "contractor", permissions: grant(["documents"], ["view", "create"]) },
  // Phase 3: work orders. Technicians raise and work them, contractors work the ones given to their company,
  // the helpdesk raises them.
  { level: 2, role: "technician", permissions: grant(["maintenance"], ["create", "edit"]) },
  { level: 2, role: "contractor", permissions: grant(["maintenance"], ["view", "edit"]) },
  { level: 2, role: "helpdesk", permissions: grant(["maintenance"], ["create"]) },
  // Phase 4: facilities managers propose replacements and request disposals for their sites;
  // asset managers (who already hold approve) decide.
  { level: 3, role: "facilities_manager", permissions: grant(["replacement", "disposal"], ["create"]) },
  // Spare parts. Managers run the stores; everyone who works on jobs in-house sees the stock and takes from it.
  ...["super_admin", "org_admin"].map((role) => ({ level: 4, role, permissions: grant(["stock"], ALL_ACTIONS) })),
  ...["asset_manager", "facilities_manager"].map((role) => ({ level: 4, role, permissions: grant(["stock"], ["view", "create", "edit"]) })),
  ...["project_manager", "engineer", "technician", "helpdesk", "auditor"].map((role) => ({ level: 4, role, permissions: grant(["stock"], ["view"]) })),
];

/**
 * The permissions some page or service really checks. The roles page shows only these: a tick box for
 * anything else would promise control that does not exist. A unit test compares this list with the code,
 * so add a line here when a new check is written.
 */
export const CHECKED: Partial<Record<Module, Action[]>> = {
  dashboard: ["view"],
  assets: ["view", "create", "edit", "delete", "export"],
  categories: ["view", "create", "edit", "manage"],
  locations: ["view", "create", "edit", "manage"],
  lifecycle: ["view", "create", "approve"],
  maintenance: ["view", "create", "edit", "approve"],
  ppm: ["view", "create", "edit"],
  service_records: ["create"],
  condition: ["view", "create", "edit"],
  inspections: ["view", "create", "edit"],
  documents: ["view", "create", "delete"],
  warranty: ["view", "create", "edit", "delete"],
  financials: ["view", "create", "edit"],
  replacement: ["view", "create", "edit", "approve", "export"],
  disposal: ["view", "create", "edit", "approve"],
  contractors: ["view", "create", "edit"],
  stock: ["view", "create", "edit"],
  reports: ["view", "export"],
  users: ["view", "create", "edit", "manage"],
  audit: ["view"],
  settings: ["manage"],
  import_export: ["view", "create", "export"],
  integrations: ["view", "create", "manage"],
};
export const isChecked = (p: string) => {
  const [m, a] = p.split(":");
  return Boolean(CHECKED[m as Module]?.includes(a as Action));
};

export function isPermission(p: string): p is Permission {
  const [m, a] = p.split(":");
  return m in MODULES && a in ACTIONS;
}
