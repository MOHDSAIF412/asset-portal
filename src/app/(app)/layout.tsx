import Link from "next/link";
import { ArrowLeftRight, Bell, CalendarClock, CalendarRange, ChartColumn, ClipboardCheck, ClipboardList, FileUp, HardHat, HeartPulse, LayoutDashboard, Package, PackageX, PhoneCall, Search, Settings, ShieldCheck, Sparkles, Stamp, Boxes, Users } from "lucide-react";
import { requireActor } from "@/server/request";
import { logoutAction } from "@/app/actions/auth";
import { MobileNav, NavLink } from "@/components/nav-link";
import { Mark } from "@/components/brand";
import { peopleItems, settingsItems } from "@/lib/navigation";
import type { Permission } from "@/lib/permissions";
import type { Actor } from "@/server/actor";
import { db } from "@/server/db";
import { unreadCount } from "@/server/services/notifications";
import { canSeeApprovals } from "@/server/services/approvals";
import { canSeePlanner } from "@/server/services/planner";
import { canSeeCalls } from "@/server/services/cafm-calls";

type Item = { href: string; label: string; icon: typeof Bell; perm: Permission; show?: (a: Actor) => boolean };
const NAV: { section?: string; items: Item[] }[] = [
  {
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard, perm: "dashboard:view" },
      { href: "/assets", label: "Asset register", icon: Boxes, perm: "assets:view" },
      // Reached from the register's own buttons; listed only for someone who can't open the register.
      { href: "/assets/import", label: "Import and export", icon: FileUp, perm: "import_export:view", show: (a) => a.permissions.has("import_export:view") && !a.permissions.has("assets:view") },
      { href: "/planner", label: "Yearly planner", icon: CalendarRange, perm: "ppm:view", show: canSeePlanner },
      { href: "/reports", label: "Reports", icon: ChartColumn, perm: "reports:view" },
    ],
  },
  {
    section: "Maintenance",
    items: [
      { href: "/work-orders", label: "Work orders", icon: ClipboardList, perm: "maintenance:view" },
      { href: "/calls", label: "CAFM calls", icon: PhoneCall, perm: "maintenance:view", show: canSeeCalls },
      { href: "/ppm", label: "PPM schedules", icon: CalendarClock, perm: "ppm:view" },
      { href: "/inspections", label: "Inspections", icon: ClipboardCheck, perm: "inspections:view" },
      { href: "/approvals", label: "Approvals", icon: Stamp, perm: "maintenance:view", show: canSeeApprovals },
      { href: "/spare-parts", label: "Spare parts", icon: Package, perm: "stock:view" },
      { href: "/contractors", label: "Contractors", icon: HardHat, perm: "contractors:view" },
    ],
  },
  {
    section: "Lifecycle",
    items: [
      { href: "/lifecycle", label: "Lifecycle", icon: HeartPulse, perm: "lifecycle:view" },
      { href: "/insights", label: "Insights", icon: Sparkles, perm: "lifecycle:view" },
      { href: "/replacement", label: "Replacement", icon: ArrowLeftRight, perm: "replacement:view" },
      { href: "/warranties", label: "Warranties", icon: ShieldCheck, perm: "warranty:view" },
      { href: "/disposals", label: "Disposals", icon: PackageX, perm: "disposal:view" },
    ],
  },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor(undefined, { allowPasswordChange: true });
  const nav = NAV.map((s) => ({ ...s, items: s.items.filter((i) => (i.show ? i.show(actor) : actor.permissions.has(i.perm))) })).filter((s) => s.items.length);
  const unread = await unreadCount(db, actor);
  const settings = settingsItems(actor.permissions);
  const people = peopleItems(actor.permissions);
  const initials = actor.fullName.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  const sidebar = (
    <div className="flex min-h-full flex-col">
      <Link href="/" className="flex h-16 shrink-0 items-center gap-3 px-6 text-white">
        <Mark />
        <span className="text-[17px] font-semibold tracking-[-0.01em]">Asset Portal</span>
      </Link>
      <nav className="flex flex-1 flex-col gap-6 px-3 pb-4 pt-2" aria-label="Main">
        {nav.map((s) => (
          <div key={s.section ?? "main"}>
            {s.section && <p className="px-3 pb-1.5 text-xs font-medium text-white/55">{s.section}</p>}
            <div className="space-y-0.5">
              {s.items.map((i) => (
                <NavLink key={i.href} href={i.href} icon={<i.icon size={18} strokeWidth={1.75} />}>{i.label}</NavLink>
              ))}
            </div>
          </div>
        ))}
        {(people.length > 0 || settings.length > 0) && (
          <div className="mt-auto space-y-0.5 border-t border-white/10 pt-3">
            {people.length > 0 && <NavLink href={people[0].href} match={people.map((i) => i.href)} icon={<Users size={18} strokeWidth={1.75} />}>Users and roles</NavLink>}
            {settings.length > 0 && <NavLink href={settings[0].href} match={settings.map((i) => i.href)} icon={<Settings size={18} strokeWidth={1.75} />}>Settings</NavLink>}
          </div>
        )}
      </nav>
    </div>
  );
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[236px_minmax(0,1fr)] print:block">
      <aside className="hidden bg-brand-950 md:block print:hidden">
        <div className="sticky top-0 h-dvh overflow-y-auto [scrollbar-width:thin] [scrollbar-color:rgb(255_255_255/0.2)_transparent]">{sidebar}</div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-line bg-white px-4 sm:gap-3 md:px-8 print:hidden">
          <MobileNav>{sidebar}</MobileNav>
          {actor.permissions.has("assets:view") && (
            <form action="/assets" className="relative min-w-0 max-w-lg flex-1" role="search">
              <label htmlFor="q" className="sr-only">Search assets</label>
              <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
              <input id="q" name="q" placeholder="Find an asset by code, name, serial or tag" className="h-10 w-full text-ellipsis rounded-md border border-transparent bg-slate-100 pl-10 pr-3 text-base placeholder:text-slate-500 hover:bg-slate-200/70 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-brand-100 sm:text-sm" />
            </form>
          )}
          <Link href="/notifications" className="relative ml-auto grid h-10 w-10 shrink-0 place-items-center rounded-md text-slate-600 hover:bg-slate-100" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
            <Bell size={20} strokeWidth={1.75} aria-hidden />
            {unread > 0 && <span className="absolute right-0.5 top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-600 px-1 text-[11px] font-semibold text-white ring-2 ring-white">{unread > 99 ? "99+" : unread}</span>}
          </Link>
          <details className="relative shrink-0">
            <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2.5 rounded-md px-1.5 hover:bg-slate-100">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">{initials}</span>
              <span className="hidden text-sm font-medium lg:block">{actor.fullName}</span>
            </summary>
            <div className="absolute right-0 top-12 w-72 rounded-lg border border-line bg-white p-2 text-sm shadow-pop">
              <div className="px-3 pb-3 pt-2">
                <p className="font-semibold">{actor.fullName}</p>
                <p className="mt-0.5 text-[13px] text-muted">{actor.userCode} · {actor.roleNames.join(", ") || "No role"}</p>
                <p className="text-[13px] text-muted">{actor.allLocations ? "All locations" : `${actor.scopePaths.length} assigned location${actor.scopePaths.length === 1 ? "" : "s"}`}</p>
              </div>
              <div className="border-t border-line pt-2">
                <Link href="/account/password" className="block rounded-md px-3 py-2 hover:bg-slate-100">Change password</Link>
                <Link href="/account/security" className="block rounded-md px-3 py-2 hover:bg-slate-100">Security and notifications</Link>
                <form action={logoutAction}>
                  <button className="w-full rounded-md px-3 py-2 text-left hover:bg-slate-100">Sign out</button>
                </form>
              </div>
            </div>
          </details>
        </header>
        <main className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 md:px-8 md:pt-8">{children}</main>
      </div>
    </div>
  );
}
