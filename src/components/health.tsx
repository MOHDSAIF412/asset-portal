import { Badge, type Tone, cx } from "./ui";
import { RECOMMENDATION_LABEL, STAGE_LABEL, type Recommendation, type Stage } from "@/lib/engine";

export const REC_TONE: Record<string, Tone> = { replace: "red", plan: "orange", overhaul: "violet", monitor: "amber", maintain: "green", retired: "gray" };

export function healthHex(h: number | null | undefined) {
  if (h == null) return "#C3CECB";
  if (h >= 55) return "#008F7A";
  if (h >= 40) return "#D9AE1E";
  if (h >= 25) return "#EA8A2F";
  return "#C4321F";
}

/** Ring gauge for a single headline score. */
export function HealthRing({ h, size = 88, onDark = false, caption, className }: { h: number | null | undefined; size?: number; onDark?: boolean; caption?: string; className?: string }) {
  const R = 42;
  const C = 2 * Math.PI * R;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={cx("shrink-0", className)} role="img" aria-label={h == null ? "Health not scored" : `Health score ${h} out of 100`}>
      <circle cx="50" cy="50" r={R} fill="none" strokeWidth="9" stroke={onDark ? "rgb(255 255 255 / 0.14)" : "#EDF1F0"} />
      {h != null && <circle cx="50" cy="50" r={R} fill="none" strokeWidth="9" strokeLinecap="round" stroke={onDark && h >= 55 ? "#4FD1BD" : healthHex(h)} strokeDasharray={`${(h / 100) * C} ${C}`} transform="rotate(-90 50 50)" />}
      <text x="50" y={caption ? 54 : 60} textAnchor="middle" fill={onDark ? "#fff" : "#14211F"} style={{ fontSize: 28, fontWeight: 650 }}>{h ?? "–"}</text>
      {caption && <text x="50" y="69" textAnchor="middle" fill={onDark ? "rgb(255 255 255 / 0.72)" : "#586763"} style={{ fontSize: 11 }}>{caption}</text>}
    </svg>
  );
}

/** Score with a small meter, for table rows. */
export function HealthPill({ h }: { h: number | null | undefined }) {
  return (
    <span title={h == null ? "Not enough data to score" : "Health score (0–100)"} className="inline-flex items-center gap-2 font-semibold">
      <span className={cx("w-6 text-right", h == null && "text-slate-400")}>{h ?? "–"}</span>
      <span className="h-1.5 w-9 overflow-hidden rounded-full bg-slate-200" aria-hidden>
        <span className="block h-full rounded-full" style={{ width: `${h ?? 0}%`, background: healthHex(h) }} />
      </span>
    </span>
  );
}

export const RecBadge = ({ r }: { r: string | null | undefined }) => (r ? <Badge tone={REC_TONE[r] ?? "gray"}>{RECOMMENDATION_LABEL[r as Recommendation] ?? r}</Badge> : <span className="text-muted">—</span>);
export const StageText = ({ s }: { s: string | null | undefined }) => <>{s ? (STAGE_LABEL[s as Stage] ?? s) : "—"}</>;
