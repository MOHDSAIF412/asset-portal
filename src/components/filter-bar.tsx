import Link from "next/link";
import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { btnClass, cx, inputBase } from "./ui";

/** Select sizing inside a FilterBar: as wide as its text on a desktop, half the row on a phone. */
export const filterSelect = `${inputBase} w-full min-w-0 sm:w-auto sm:max-w-56`;

/**
 * The filter row above every list. On phones it is one line, search plus a Filters button, and the
 * choices open under it. No script: the button is a checkbox the form reads with :has().
 */
export function FilterBar({ q, placeholder, children, active = 0, clearHref, submit = "Apply" }: { q?: string; placeholder?: string; children?: ReactNode; active?: number; clearHref?: string; submit?: string }) {
  const search = placeholder !== undefined;
  const fold = search && Boolean(children);
  return (
    <form className="group/f flex flex-wrap items-center gap-2 border-b border-line p-4">
      {search && (
        <span className="relative min-w-0 flex-1 basis-40 sm:max-w-64">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
          <input name="q" defaultValue={q} placeholder={placeholder} aria-label="Search" className={`${inputBase} w-full pl-9!`} />
        </span>
      )}
      {fold && (
        <label className={`${btnClass("secondary")} cursor-pointer has-[:checked]:bg-slate-100 has-[:focus-visible]:outline-2 sm:hidden`}>
          <input type="checkbox" className="sr-only" id="showFilters" /> Filters{active ? ` (${active})` : ""}
        </label>
      )}
      {children && <div className={cx("contents", fold ? "max-sm:hidden max-sm:w-full max-sm:grid-cols-2 max-sm:gap-2 max-sm:group-has-[#showFilters:checked]/f:grid" : "max-sm:[&>*]:flex-1")}>{children}</div>}
      <button className={cx(btnClass("primary"), fold && "max-sm:hidden max-sm:group-has-[#showFilters:checked]/f:inline-flex")}>{submit}</button>
      {clearHref && <Link href={clearHref} className={btnClass("ghost")}>Clear</Link>}
    </form>
  );
}
