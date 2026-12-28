import Link from "next/link";
import { CONDITION, CRITICALITY } from "@/lib/domain";
import { cx } from "./ui";

const ROWS = ["excellent", "good", "fair", "poor", "critical", "not_assessed"] as const;
const COLS = ["critical", "high", "medium", "low"] as const;
/** How bad each combination is, 0 to 3: a poor chiller matters more than a poor desk. */
const HEAT: Record<string, [number, number, number, number]> = { fair: [2, 1, 1, 0], poor: [3, 3, 2, 1], critical: [3, 3, 3, 2] };
const TINT = ["bg-slate-100 text-ink", "bg-amber-100 text-amber-900", "bg-orange-100 text-orange-900", "bg-red-600 text-white"];

/** Condition down, criticality across: the top-right of the list can wait, the bottom-left can't. */
export function ConditionMatrix({ cells }: { cells: { condition: string; criticality: string; n: number }[] }) {
  const at = (c: string, k: string) => cells.find((x) => x.condition === c && x.criticality === k)?.n ?? 0;
  const rowTotal = (c: string) => cells.reduce((s, x) => s + (x.condition === c ? x.n : 0), 0);
  const colTotal = (k: string) => cells.reduce((s, x) => s + (x.criticality === k ? x.n : 0), 0);
  const head = "pb-1.5 text-center text-[13px] font-normal text-muted";
  const total = "text-right text-sm font-semibold hover:text-brand-600";
  return (
    <table className="-mx-[3px] w-[calc(100%+6px)] table-fixed border-separate border-spacing-[3px] text-sm">
      <colgroup>
        <col className="w-24 sm:w-28" />
        {COLS.map((k) => <col key={k} />)}
        <col className="w-10 sm:w-12" />
      </colgroup>
      <thead>
        <tr>
          <td />
          {COLS.map((k) => <th key={k} scope="col" className={head}>{CRITICALITY[k]}</th>)}
          <th scope="col" className={`${head} text-right!`}>All</th>
        </tr>
      </thead>
      <tbody>
        {ROWS.filter((c) => rowTotal(c) > 0).map((c) => (
          <tr key={c}>
            <th scope="row" className="text-left font-normal">{CONDITION[c]}</th>
            {COLS.map((k, i) => {
              const n = at(c, k);
              return (
                <td key={k} className="h-9 p-0">
                  {n > 0 ? (
                    <Link href={`/assets?condition=${c}&criticality=${k}`} aria-label={`${n} assets, condition ${CONDITION[c].toLowerCase()}, criticality ${CRITICALITY[k].toLowerCase()}`} className={cx("grid h-full place-items-center rounded font-semibold transition-opacity hover:opacity-80", TINT[HEAT[c]?.[i] ?? 0])}>{n.toLocaleString()}</Link>
                  ) : (
                    <span className="grid h-full place-items-center rounded bg-slate-50 text-slate-300" aria-label="0">·</span>
                  )}
                </td>
              );
            })}
            <td className={total}><Link href={`/assets?condition=${c}`}>{rowTotal(c).toLocaleString()}</Link></td>
          </tr>
        ))}
        <tr>
          <th scope="row" className="pt-1.5 text-left font-normal text-muted">All</th>
          {COLS.map((k) => <td key={k} className="pt-1.5 text-center font-semibold hover:text-brand-600">{colTotal(k) ? <Link href={`/assets?criticality=${k}`}>{colTotal(k).toLocaleString()}</Link> : <span className="font-normal text-slate-400">0</span>}</td>)}
          <td />
        </tr>
      </tbody>
    </table>
  );
}
