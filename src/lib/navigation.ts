import type { Permission } from "./permissions";

/** Setup and administration pages. They share one sidebar entry and a row of tabs. */
const SETTINGS: { href: string; label: string; perm: Permission }[] = [
  { href: "/locations", label: "Locations", perm: "locations:view" },
  { href: "/categories", label: "Categories", perm: "categories:view" },
  { href: "/admin/users", label: "Users", perm: "users:view" },
  { href: "/admin/roles", label: "Roles", perm: "users:view" },
  { href: "/admin/audit", label: "Audit log", perm: "audit:view" },
  { href: "/admin/integrations", label: "Integrations", perm: "integrations:view" },
  { href: "/admin/lifecycle", label: "Lifecycle rules", perm: "settings:manage" },
  { href: "/admin/maintenance", label: "Maintenance rules", perm: "settings:manage" },
  { href: "/admin/financials", label: "Financial rules", perm: "settings:manage" },
];

export const settingsItems = (held: ReadonlySet<string>) => SETTINGS.filter((i) => held.has(i.perm)).map(({ href, label }) => ({ href, label }));
