import type { Permission } from "./permissions";

type Entry = { href: string; label: string; perm: Permission };

/** Who can sign in and what they may do. Its own sidebar entry, because people look for it by name. */
const PEOPLE: Entry[] = [
  { href: "/admin/users", label: "Users", perm: "users:view" },
  { href: "/admin/roles", label: "Roles and permissions", perm: "users:view" },
];

/** Setup and administration pages. They share one sidebar entry and a row of tabs. */
const SETTINGS: Entry[] = [
  { href: "/locations", label: "Locations", perm: "locations:view" },
  { href: "/categories", label: "Categories", perm: "categories:view" },
  { href: "/admin/audit", label: "Audit log", perm: "audit:view" },
  { href: "/admin/integrations", label: "Integrations", perm: "integrations:view" },
  { href: "/admin/lifecycle", label: "Lifecycle rules", perm: "settings:manage" },
  { href: "/admin/maintenance", label: "Maintenance rules", perm: "settings:manage" },
  { href: "/admin/financials", label: "Financial rules", perm: "settings:manage" },
];

const allowed = (items: Entry[], held: ReadonlySet<string>) => items.filter((i) => held.has(i.perm)).map(({ href, label }) => ({ href, label }));
export const settingsItems = (held: ReadonlySet<string>) => allowed(SETTINGS, held);
export const peopleItems = (held: ReadonlySet<string>) => allowed(PEOPLE, held);
