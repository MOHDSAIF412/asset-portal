import { RANK, type PartResult, type PartStatus } from "@/lib/parts";
import type { Tone } from "../ui";

/**
 * Colour says how bad, surface says how we know: solid when someone checked the part, striped when it is
 * only an estimate from age. Lighter than the page palette because the drawing sits on a dark ground.
 */
export const PART_COLOR: Record<PartStatus, string> = {
  not_usable: "#FF6B57",
  poor: "#FF9F45",
  past_life: "#FF9F45",
  worn: "#F2CC4D",
  due_soon: "#F2CC4D",
  good: "#4FD1BD",
  within_life: "#4FD1BD",
  unknown: "#9DB3AF",
};
export const PART_TONE: Record<PartStatus, Tone> = { not_usable: "red", poor: "orange", past_life: "orange", worn: "amber", due_soon: "amber", good: "green", within_life: "gray", unknown: "gray" };

export const lookOf = (p: Pick<PartResult, "status" | "evidence">) => ({ color: PART_COLOR[p.status], solid: p.evidence === "checked", alert: p.status === "past_life" || p.status === "due_soon" || p.evidence === "checked", order: RANK.length - RANK.indexOf(p.status) });
export const swatch = (color: string, kind: "solid" | "striped" | "clear") =>
  kind === "solid" ? { background: color, borderColor: color } : kind === "striped" ? { background: `repeating-linear-gradient(135deg, ${color} 0 2px, transparent 2px 5px)`, borderColor: color } : { background: `${color}22`, borderColor: color };
export const swatchOf = (p: Pick<PartResult, "status" | "evidence">) => {
  const l = lookOf(p);
  return swatch(l.color, l.solid ? "solid" : l.alert ? "striped" : "clear");
};
