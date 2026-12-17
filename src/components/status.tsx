import { Badge, type Tone } from "./ui";
import { CONDITION, CRITICALITY, LIFECYCLE_STAGE, MAINTENANCE_CLASS, OPERATIONAL_STATUS } from "@/lib/domain";

const OP_TONE: Record<string, Tone> = { in_service: "green", standby: "blue", under_repair: "amber", out_of_service: "red", decommissioned: "gray", disposed: "gray", lost: "violet" };
const COND_TONE: Record<string, Tone> = { excellent: "green", good: "green", fair: "amber", poor: "orange", critical: "red", not_assessed: "gray" };
const CRIT_TONE: Record<string, Tone> = { critical: "red", high: "orange", medium: "blue", low: "gray" };

export const OpStatus = ({ v }: { v: string }) => <Badge tone={OP_TONE[v]}>{OPERATIONAL_STATUS[v as keyof typeof OPERATIONAL_STATUS] ?? v}</Badge>;
export const ConditionBadge = ({ v }: { v: string }) => <Badge tone={COND_TONE[v]}>{CONDITION[v as keyof typeof CONDITION] ?? v}</Badge>;
export const CriticalityBadge = ({ v }: { v: string }) => <Badge tone={CRIT_TONE[v]}>{CRITICALITY[v as keyof typeof CRITICALITY] ?? v}</Badge>;
export const StageBadge = ({ v }: { v: string }) => <Badge tone="violet">{LIFECYCLE_STAGE[v as keyof typeof LIFECYCLE_STAGE] ?? v}</Badge>;
export const ClassBadge = ({ v }: { v: string }) => <Badge tone={v === "maintainable" ? "blue" : "gray"}>{MAINTENANCE_CLASS[v as keyof typeof MAINTENANCE_CLASS] ?? v}</Badge>;
