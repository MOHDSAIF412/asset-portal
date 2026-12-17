"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";

export function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  const path = usePathname();
  const active = href === "/" ? path === "/" : path === href || (path.startsWith(href + "/") && !(href === "/assets" && path.startsWith("/assets/import")));
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={cx("block rounded-md px-3 py-1.5 text-sm", active ? "bg-brand-50 font-medium text-brand-700" : "text-slate-700 hover:bg-slate-100")}>
      {children}
    </Link>
  );
}
