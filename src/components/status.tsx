import { Badge, cx, type Tone } from "./ui";
import { CONDITION, CRITICALITY, DISPOSAL_STATUS, LIFECYCLE_STAGE, MAINTENANCE_CLASS, OPERATIONAL_STATUS, REPLACEMENT_PRIORITY, REPLACEMENT_STATUS } from "@/lib/domain";

const OP_TONE: Record<string, Tone> = { in_service: "green", standby: "blue", under_repair: "amber", out_of_service: "red", decommissioned: "gray", disposed: "gray", lost: "violet" };
const COND_TONE: Record<string, Tone> = { excellent: "green", good: "green", fair: "amber", poor: "orange", critical: "red", not_assessed: "gray" };
const CRIT_LEVEL: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };

export const OpStatus = ({ v }: { v: string }) => <Badge tone={OP_TONE[v]}>{OPERATIONAL_STATUS[v as keyof typeof OPERATIONAL_STATUS] ?? v}</Badge>;
export const ConditionBadge = ({ v }: { v: string }) => <Badge tone={COND_TONE[v]}>{CONDITION[v as keyof typeof CONDITION] ?? v}</Badge>;
/** Criticality is a property of the asset, not an alarm, so it is a level meter instead of a coloured pill. */
export const CriticalityBadge = ({ v }: { v: string }) => (
  <span className="inline-flex items-center gap-2 whitespace-nowrap text-[13px]">
    <span className="flex items-end gap-0.5" aria-hidden>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={cx("w-[3px] rounded-sm", i <= (CRIT_LEVEL[v] ?? 0) ? "bg-brand-900" : "bg-slate-300")} style={{ height: 3 + i * 2.5 }} />
      ))}
    </span>
    {CRITICALITY[v as keyof typeof CRITICALITY] ?? v}
  </span>
);
export const StageBadge = ({ v }: { v: string }) => <Badge>{LIFECYCLE_STAGE[v as keyof typeof LIFECYCLE_STAGE] ?? v}</Badge>;
export const ClassBadge = ({ v }: { v: string }) => <Badge>{MAINTENANCE_CLASS[v as keyof typeof MAINTENANCE_CLASS] ?? v}</Badge>;

import { WORK_PRIORITY, WORK_STATUS, WORK_TYPE } from "@/lib/domain";
const WS_TONE: Record<string, Tone> = { open: "blue", in_progress: "violet", on_hold: "amber", completed: "orange", closed: "green", cancelled: "gray" };
const PRI_TONE: Record<string, Tone> = { emergency: "red", high: "orange", medium: "blue", low: "gray" };
export const WorkStatusBadge = ({ v }: { v: string }) => <Badge tone={WS_TONE[v]}>{WORK_STATUS[v as keyof typeof WORK_STATUS] ?? v}</Badge>;
export const PriorityBadge = ({ v }: { v: string }) => <Badge tone={PRI_TONE[v]}>{WORK_PRIORITY[v as keyof typeof WORK_PRIORITY] ?? v}</Badge>;
export const workTypeLabel = (v: string) => WORK_TYPE[v as keyof typeof WORK_TYPE] ?? v;

import { daysBetween, formatDate, todayIso } from "@/lib/dates";
export function ExpiryBadge({ date, what }: { date: string | null; what: string }) {
  if (!date) return <span className="text-xs text-muted">{what}: not recorded</span>;
  const d = daysBetween(todayIso(), date) ?? 0;
  if (d < 0) return <Badge tone="red">{what} expired {formatDate(date)}</Badge>;
  if (d <= 30) return <Badge tone="amber">{what} expires {formatDate(date)}</Badge>;
  return <span className="text-xs text-muted">{what} to {formatDate(date)}</span>;
}


const PLAN_TONE: Record<string, Tone> = { proposed: "amber", approved: "green", ordered: "blue", deferred: "gray", completed: "violet", cancelled: "gray" };
export const PlanStatusBadge = ({ v }: { v: string }) => <Badge tone={PLAN_TONE[v] ?? "gray"}>{REPLACEMENT_STATUS[v as keyof typeof REPLACEMENT_STATUS] ?? v}</Badge>;
const DISP_TONE: Record<string, Tone> = { requested: "amber", approved: "blue", rejected: "red", completed: "gray", cancelled: "gray" };
export const DisposalStatusBadge = ({ v }: { v: string }) => <Badge tone={DISP_TONE[v] ?? "gray"}>{DISPOSAL_STATUS[v as keyof typeof DISPOSAL_STATUS] ?? v}</Badge>;
const RP_TONE: Record<string, Tone> = { urgent: "red", high: "orange", medium: "blue", low: "gray" };
export const PlanPriorityBadge = ({ v }: { v: string }) => <Badge tone={RP_TONE[v] ?? "gray"}>{REPLACEMENT_PRIORITY[v as keyof typeof REPLACEMENT_PRIORITY] ?? v}</Badge>;
