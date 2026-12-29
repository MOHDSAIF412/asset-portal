"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { Menu, X } from "lucide-react";
import { tabClass } from "./tab-class";
import { cx } from "./ui";

const under = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));

/** Sidebar item. `match` lists every section the item stands for, when that is more than its own link. */
export function NavLink({ href, match, icon, children }: { href: string; match?: string[]; icon?: ReactNode; children: ReactNode }) {
  const path = usePathname();
  const active = (match ?? [href]).some((m) => under(path, m));
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cx("flex min-h-9 items-center gap-3 rounded-md px-3 py-1.5 text-sm transition-colors focus-visible:outline-brand-300", active ? "bg-white/12 font-semibold text-white" : "text-white/75 hover:bg-white/7 hover:text-white")}
    >
      <span className={cx("shrink-0", active ? "text-brand-300" : "text-white/55")} aria-hidden>{icon}</span>
      {children}
    </Link>
  );
}

/** Shows the tabs of whichever section the current page belongs to. */
export function SectionTabs({ sections }: { sections: { label: string; items: { href: string; label: string }[] }[] }) {
  const path = usePathname();
  const s = sections.find((x) => x.items.some((i) => under(path, i.href)));
  return s && s.items.length > 1 ? <TabLinks label={s.label} items={s.items} /> : null;
}

/** Horizontal section tabs. */
function TabLinks({ items, label }: { items: { href: string; label: string }[]; label: string }) {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = nav.current?.querySelector<HTMLElement>("[aria-current=page]");
    if (el && nav.current) nav.current.scrollLeft = el.offsetLeft - 24;
  }, [path]);
  return (
    <nav ref={nav} aria-label={label} className="relative mb-6 flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none] print:hidden">
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={under(path, i.href) ? "page" : undefined} className={tabClass(under(path, i.href))}>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

/** Phone navigation: a drawer that closes when a page is chosen. */
export function MobileNav({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const path = usePathname();
  useEffect(() => ref.current?.close(), [path]);
  return (
    <div className="md:hidden">
      <button type="button" onClick={() => ref.current?.showModal()} className="-ml-1.5 grid h-10 w-10 place-items-center rounded-md text-slate-700 hover:bg-slate-100" aria-label="Open menu">
        <Menu size={20} />
      </button>
      <dialog ref={ref} aria-label="Menu" onClick={(e) => e.target === ref.current && ref.current?.close()} className="m-0 h-dvh max-h-none w-72 max-w-[85vw] bg-brand-950 p-0 text-white shadow-pop">
        <div className="min-h-full">
          <button type="button" onClick={() => ref.current?.close()} className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-md text-white/70 hover:bg-white/10" aria-label="Close menu">
            <X size={20} />
          </button>
          {children}
        </div>
      </dialog>
    </div>
  );
}
