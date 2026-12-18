import Link from "next/link";
import { requireActor } from "@/server/request";
import { logoutAction } from "@/app/actions/auth";
import { NavLink } from "@/components/nav-link";
import type { Permission } from "@/lib/permissions";
import type { Actor } from "@/server/actor";
import { db } from "@/server/db";
import { unreadCount } from "@/server/services/notifications";
import { canSeeApprovals } from "@/server/services/approvals";

const NAV: { section: string; items: { href: string; label: string; perm: Permission; show?: (a: Actor) => boolean }[] }[] = [
  { section: "Operations", items: [
    { href: "/", label: "Dashboard", perm: "dashboard:view" },
    { href: "/assets", label: "Asset Register", perm: "assets:view" },
    { href: "/assets/import", label: "Import & Export", perm: "import_export:view" },
    { href: "/reports", label: "Reports", perm: "reports:view" },
  ],
  },
  {
    section: "Maintenance",
    items: [
      { href: "/work-orders", label: "Work Orders", perm: "maintenance:view" },
      { href: "/ppm", label: "PPM Schedules", perm: "ppm:view" },
      { href: "/approvals", label: "Approvals", perm: "maintenance:view", show: canSeeApprovals },
      { href: "/contractors", label: "Contractors", perm: "contractors:view" },
    ],
  },
  {
    section: "Lifecycle",
    items: [
    { href: "/lifecycle", label: "Lifecycle Dashboard", perm: "lifecycle:view" },
    { href: "/replacement", label: "Replacement Planning", perm: "replacement:view" },
    { href: "/disposals", label: "Disposals", perm: "disposal:view" },
    { href: "/inspections", label: "Inspections Due", perm: "inspections:view" },
    { href: "/warranties", label: "Warranties", perm: "warranty:view" },
  ] },
  { section: "Setup", items: [
    { href: "/locations", label: "Locations", perm: "locations:view" },
    { href: "/categories", label: "Categories & Types", perm: "categories:view" },
  ] },
  { section: "Administration", items: [
    { href: "/admin/users", label: "Users", perm: "users:view" },
    { href: "/admin/roles", label: "Roles & Permissions", perm: "users:view" },
    { href: "/admin/audit", label: "Audit Log", perm: "audit:view" },
    { href: "/admin/integrations", label: "API & Integrations", perm: "integrations:view" },
    { href: "/admin/lifecycle", label: "Lifecycle Settings", perm: "settings:manage" },
    { href: "/admin/maintenance", label: "Maintenance Settings", perm: "settings:manage" },
    { href: "/admin/financials", label: "Financial Settings", perm: "settings:manage" },
  ] },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor(undefined, { allowPasswordChange: true });
  const nav = NAV.map((s) => ({ ...s, items: s.items.filter((i) => (i.show ? i.show(actor) : actor.permissions.has(i.perm))) })).filter((s) => s.items.length);
  const unread = await unreadCount(db, actor);
  const sidebar = (
    <nav className="space-y-5 p-3" aria-label="Main">
      {nav.map((s) => (
        <div key={s.section}>
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{s.section}</p>
          <div className="space-y-0.5">
            {s.items.map((i) => (
              <NavLink key={i.href} href={i.href}>{i.label}</NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[232px_1fr] print:block">
      <aside className="hidden border-r border-line bg-white md:block print:hidden">
        <div className="sticky top-0">
          <Link href="/" className="flex h-14 items-center gap-2 border-b border-line px-5">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-brand-600 text-xs font-bold text-white">AP</span>
            <span className="font-semibold">Asset Portal</span>
          </Link>
          {sidebar}
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 print:hidden items-center gap-3 border-b border-line bg-white/95 px-4 backdrop-blur">
          <details className="relative md:hidden">
            <summary className="cursor-pointer list-none rounded-md border border-line px-2.5 py-1.5 text-sm">Menu</summary>
            <div className="absolute left-0 top-11 w-64 rounded-lg border border-line bg-white shadow-lg">{sidebar}</div>
          </details>
          {actor.permissions.has("assets:view") && (
            <form action="/assets" className="flex-1" role="search">
              <label htmlFor="q" className="sr-only">Search assets</label>
              <input id="q" name="q" placeholder="Search asset code, name, serial, tag…" className="w-full max-w-md rounded-md border border-line bg-canvas px-3 py-1.5 text-sm focus:border-brand-500 focus:bg-white focus:outline-none" />
            </form>
          )}
          <Link href="/notifications" className="relative ml-auto rounded-md p-1.5 text-slate-600 hover:bg-slate-100" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" strokeLinecap="round" />
            </svg>
            {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>}
          </Link>
          <details className="relative">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1 hover:bg-slate-100">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-slate-200 text-xs font-semibold">{actor.fullName.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase()}</span>
              <span className="hidden text-sm sm:block">{actor.fullName}</span>
            </summary>
            <div className="absolute right-0 top-11 w-64 rounded-lg border border-line bg-white p-3 text-sm shadow-lg">
              <p className="font-medium">{actor.fullName}</p>
              <p className="text-xs text-muted">{actor.userCode} · {actor.roleNames.join(", ") || "No role"}</p>
              <p className="mt-1 text-xs text-muted">{actor.allLocations ? "Access: all locations" : `Access: ${actor.scopePaths.length} assigned location(s)`}</p>
              <div className="mt-3 border-t border-line pt-2">
                <Link href="/account/password" className="block rounded px-2 py-1.5 hover:bg-slate-100">Change password</Link>
                <Link href="/account/security" className="block rounded px-2 py-1.5 hover:bg-slate-100">Security and notifications</Link>
                <form action={logoutAction}>
                  <button className="w-full rounded px-2 py-1.5 text-left hover:bg-slate-100">Sign out</button>
                </form>
              </div>
            </div>
          </details>
        </header>
        <main className="mx-auto max-w-[1400px] p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
