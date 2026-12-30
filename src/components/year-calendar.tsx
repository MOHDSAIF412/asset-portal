import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "./ui";
import { dayLevel, MONTH_NAMES, monthWeeks } from "@/lib/planner";

type Month = { month: number; visits: number; done: number; overdue: number; warranties: number; days: Record<number, { visits: number; overdue: number; warranties: number }> };

const SHADE = ["", "bg-brand-50", "bg-brand-100", "bg-brand-200", "bg-brand-300"];
const OVERDUE = "bg-red-100 text-red-800";
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** Twelve small months. The darker a day, the more maintenance falls on it. Each month opens its own list. */
export function YearCalendar({ year, months, busiestDay, today, selected, href, maintenance, warranties, children }: { year: number; months: Month[]; busiestDay: number; today: string; selected: number; href: (month: number) => string; maintenance: boolean; warranties: boolean; children?: ReactNode }) {
  return (
    <section className="mb-5 overflow-hidden rounded-lg border border-line bg-white shadow-card" aria-label={`Calendar ${year}`}>
      {children}
      <ol className="grid grid-cols-2 gap-1 p-2 sm:gap-2 sm:p-3 md:grid-cols-3 xl:grid-cols-4">
        {months.map((m) => {
          const facts = [m.visits && plural(m.visits, "visit"), m.overdue && `${m.overdue} overdue`, m.warranties && plural(m.warranties, "warranty ends", "warranties end")].filter(Boolean);
          return (
            <li key={m.month}>
              <Link
                href={href(m.month)}
                aria-current={selected === m.month ? "true" : undefined}
                aria-label={`${MONTH_NAMES[m.month - 1]} ${year}: ${facts.join(", ") || "nothing planned"}`}
                className={cx("block h-full rounded-md p-2 transition-colors sm:p-3", selected === m.month ? "bg-slate-50 ring-2 ring-inset ring-brand-600" : "hover:bg-slate-50")}
              >
                <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="text-[15px] font-semibold">{MONTH_NAMES[m.month - 1]}</span>
                  {m.visits > 0 && <span className="text-[13px] text-muted">{plural(m.visits, "visit")}</span>}
                </span>
                <span className="mt-2 grid grid-cols-7 gap-0.5 text-center text-[11px] sm:text-xs" aria-hidden>
                  {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
                    <span key={i} className="pb-0.5 text-[11px] text-slate-500">{d}</span>
                  ))}
                  {monthWeeks(year, m.month).flat().map((day, i) => {
                    if (!day) return <span key={i} />;
                    const d = m.days[day];
                    const isToday = today === `${year}-${String(m.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                    return (
                      <span key={i} className={cx("relative grid h-6 place-items-center rounded-sm sm:h-7", d?.overdue ? OVERDUE : d ? SHADE[dayLevel(d.visits, busiestDay)] : "text-slate-500", isToday && "font-bold text-ink ring-1 ring-inset ring-ink")}>
                        {day}
                        {Boolean(d?.warranties) && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-orange-500 ring-1 ring-white" />}
                      </span>
                    );
                  })}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      <ul className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line px-5 py-3 text-[13px] text-muted">
        {maintenance && <li className="flex items-center gap-2">
          Fewer visits
          <span className="flex gap-0.5" aria-hidden>{SHADE.slice(1).map((s) => <span key={s} className={cx("h-3.5 w-3.5 rounded-sm", s)} />)}</span>
          more
        </li>}
        {months.some((m) => m.overdue) && <li className="flex items-center gap-2"><span className="h-3.5 w-3.5 rounded-sm bg-red-100 ring-1 ring-inset ring-red-200" aria-hidden />Overdue visit</li>}
        {warranties && <li className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-orange-500" aria-hidden />Warranty ends</li>}
      </ul>
    </section>
  );
}
