import { Badge, type Tone, cx } from "./ui";
import { RECOMMENDATION_LABEL, STAGE_LABEL, type Recommendation, type Stage } from "@/lib/engine";

export const REC_TONE: Record<string, Tone> = { replace: "red", plan: "orange", overhaul: "violet", monitor: "amber", maintain: "green", retired: "gray" };

export function healthColor(h: number | null | undefined) {
  if (h == null) return "bg-slate-300 text-slate-700";
  if (h >= 75) return "bg-emerald-600 text-white";
  if (h >= 55) return "bg-lime-600 text-white";
  if (h >= 40) return "bg-amber-500 text-white";
  if (h >= 25) return "bg-orange-600 text-white";
  return "bg-red-700 text-white";
}

export function HealthPill({ h, size = "sm" }: { h: number | null | undefined; size?: "sm" | "lg" }) {
  return (
    <span
      title={h == null ? "Not enough data to score" : "Health score (0–100)"}
      className={cx("inline-flex items-center justify-center rounded-full font-semibold tabular-nums", healthColor(h), size === "lg" ? "h-14 w-14 text-xl" : "h-7 min-w-7 px-1.5 text-xs")}
    >
      {h ?? "–"}
    </span>
  );
}

export const RecBadge = ({ r }: { r: string | null | undefined }) => (r ? <Badge tone={REC_TONE[r] ?? "gray"}>{RECOMMENDATION_LABEL[r as Recommendation] ?? r}</Badge> : <span className="text-muted">—</span>);
export const StageText = ({ s }: { s: string | null | undefined }) => <>{s ? (STAGE_LABEL[s as Stage] ?? s) : "—"}</>;
