import type { ReactNode } from "react";
import { addMonths, daysBetween, formatDate, parseIsoDate } from "@/lib/dates";
import { cx } from "./ui";

type Mark = { date: string; label: string };

const monthYear = (iso: string) => formatDate(iso).split(" ").slice(1).join(" ");

/**
 * One asset's life on one line: when it started, where it is today, when its design life runs out and
 * when the engine expects to replace it. Breakdowns sit on the line as dots. Drawn only when both the
 * service date and the design life are known, because every position on it depends on them.
 */
export function LifeLine({ start, today, lifeYears, planAt, replaceYear, breakdowns, startLabel, lifeLabel = "Design life" }: { start: string; today: string; lifeYears: number; planAt: number; replaceYear: number | null; breakdowns: Mark[]; startLabel: string; lifeLabel?: string }) {
  const lifeEnd = addMonths(start, Math.round(lifeYears * 12))!;
  // Mid-year stands for "some time that year", but never before today.
  const replaceOn = replaceYear ? [`${replaceYear}-07-01`, today].sort()[1] : null;
  const last = [lifeEnd, today, replaceOn ?? today].sort()[2];
  const span = Math.max(1, daysBetween(start, last) ?? 1) * 1.04;
  const x = (iso: string) => Math.min(100, Math.max(0, ((daysBetween(start, iso) ?? 0) / span) * 100));
  const planOn = addMonths(start, Math.round(lifeYears * planAt * 12))!;
  const now = x(today);
  const end = x(lifeEnd);
  const past = today > lifeEnd;
  const years = (daysBetween(start, today) ?? 0) / 365.25;

  return (
    <figure aria-label={`In service since ${formatDate(start)}. ${lifeLabel} ends ${formatDate(lifeEnd)}${replaceYear ? `. Replace by ${replaceYear}` : ""}.`}>
      <div className="pb-1 text-[13px]">
        <Pin at={now} className="font-semibold">Today, {years < 1 ? "first year" : `year ${Math.floor(years) + 1}`}</Pin>
      </div>
      <div className="relative h-4">
        <div className="absolute inset-0 overflow-hidden rounded-full bg-slate-100">
          <span className="absolute inset-y-0 bg-orange-100" style={{ left: `${x(planOn)}%`, width: `${Math.max(0, end - x(planOn))}%` }} />
          <span className="absolute inset-y-0 right-0 bg-red-100" style={{ left: `${end}%` }} />
          <span className={cx("absolute inset-y-0 left-0", past ? "bg-red-600" : today >= planOn ? "bg-orange-500" : "bg-brand-500")} style={{ width: `${now}%` }} />
        </div>
        {breakdowns.map((b, i) => (
          <span key={i} title={`${b.label}, ${formatDate(b.date)}`} className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-ink" style={{ left: `${x(b.date)}%` }} />
        ))}
        <span className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded bg-ink" style={{ left: `${now}%` }} aria-hidden />
        <span className="absolute -bottom-8 top-0 w-px bg-slate-500 sm:-bottom-2" style={{ left: `${end}%` }} aria-hidden />
        {replaceOn && <span className="absolute -bottom-13 top-0 w-px bg-slate-500 sm:-bottom-7" style={{ left: `${x(replaceOn)}%` }} aria-hidden />}
      </div>
      {/* On a phone the start date takes a row of its own, because two dates side by side do not fit. */}
      <div className="relative pb-1.5 pt-2 text-[13px] text-muted">
        <span className="block whitespace-nowrap sm:absolute sm:left-0 sm:top-2" title={formatDate(start)}>{startLabel} {monthYear(start)}</span>
        <Pin at={end}>{lifeLabel} {past ? "ended" : "ends"} {monthYear(lifeEnd)}</Pin>
        {replaceOn && <Pin at={x(replaceOn)} className="font-semibold text-ink">Replace by {replaceYear}</Pin>}
      </div>
      {breakdowns.length > 0 && <figcaption className="flex items-center gap-2 text-[13px] text-muted"><span className="h-2 w-2 rounded-full bg-ink" aria-hidden />{breakdowns.length} breakdown{breakdowns.length === 1 ? "" : "s"} recorded</figcaption>}
    </figure>
  );
}

/**
 * A label under or over its tick at `at` percent. The free space around it is shared in the same ratio,
 * so the tick always falls inside the label and the label never leaves the card, whatever its width.
 */
function Pin({ at, className, children }: { at: number; className?: string; children: ReactNode }) {
  return (
    <div className="relative flex h-5 items-center">
      <span className="basis-0" style={{ flexGrow: at }} />
      <span className={cx("shrink-0 whitespace-nowrap bg-white px-1", className)}>{children}</span>
      <span className="basis-0" style={{ flexGrow: 100 - at }} />
    </div>
  );
}

/** True when the line can be drawn honestly. */
export const canDrawLife = (start: string | null | undefined, today: string, lifeYears: number | null | undefined): start is string => Boolean(start && parseIsoDate(start) && start <= today && lifeYears && lifeYears > 0);
