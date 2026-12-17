"use client";
import { useActionState } from "react";
import { saveEngineSettingsAction } from "@/app/actions/lifecycle";
import { ConfirmAction, FormMessage, Submit, TextInput } from "./forms";
import { Card } from "./ui";
import type { EngineSettings } from "@/lib/engine";

const T: [keyof EngineSettings["thresholds"], string, string][] = [
  ["planLifePct", "Plan replacement at life used (%)", "Default 85"],
  ["replaceCost12Pct", "Replace now at 12-month repair spend (% of replacement cost)", "Default 50"],
  ["planCost36Pct", "Plan replacement at 3-year repair spend (% of replacement cost)", "Default 30"],
  ["planBreakdowns12", "Plan replacement at breakdowns in 12 months", "Default 4"],
  ["overhaulLifePct", "Overhaul (not replace) a fair asset below life used (%)", "Default 70"],
  ["staleConditionDays", "Condition grade is stale after (days)", "Default 400"],
  ["warrantyWarnDays", "Warn before warranty expiry (days)", "Default 90"],
];

export function EngineSettingsForm({ s }: { s: EngineSettings }) {
  const [state, action] = useActionState(saveEngineSettingsAction, {});
  const fe = (k: string) => (state.fieldErrors?.[k] ? { ...state, fieldErrors: { [k.split(".").pop()!]: state.fieldErrors[k] } } : undefined);
  const num = (group: keyof EngineSettings, key: string, label: string, hint?: string) => (
    <TextInput key={key} name={`${group}.${key}`} label={label} hint={hint} type="number" step="any" inputMode="decimal" defaultValue={(s[group] as Record<string, number>)[key]} state={fe(`${group}.${key}`)} />
  );
  return (
    <form action={action} className="space-y-4" noValidate>
      <Card title="Recommendation thresholds">
        <div className="grid gap-4 sm:grid-cols-2">{T.map(([k, l, h]) => num("thresholds", k, l, h))}</div>
      </Card>
      <Card title="Health score weights" actions={<span className="text-xs text-muted">Relative; they don&apos;t have to add up to 100</span>}>
        <div className="grid gap-4 sm:grid-cols-4">
          {num("weights", "condition", "Condition", "Default 40")}
          {num("weights", "life", "Life remaining", "Default 25")}
          {num("weights", "ppm", "PPM compliance", "Default 20")}
          {num("weights", "reliability", "Reliability", "Default 15")}
        </div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Environment factor on design life">
          <div className="grid gap-4 sm:grid-cols-3">
            {num("environmentFactors", "indoor", "Indoor", "Default 1.0")}
            {num("environmentFactors", "outdoor", "Outdoor / plant room", "Default 0.9")}
            {num("environmentFactors", "harsh", "Harsh", "Default 0.8")}
          </div>
        </Card>
        <Card title="Criticality factor on risk">
          <div className="grid gap-4 sm:grid-cols-4">
            {num("criticalityFactors", "critical", "Critical", "Default 2")}
            {num("criticalityFactors", "high", "High", "Default 1.5")}
            {num("criticalityFactors", "medium", "Medium", "Default 1")}
            {num("criticalityFactors", "low", "Low", "Default 0.6")}
          </div>
        </Card>
      </div>
      <FormMessage state={state} />
      <div className="flex flex-wrap justify-end gap-2">
        <Submit pendingText="Saving and re-scoring…">Save and re-score all assets</Submit>
      </div>
    </form>
  );
}

export function ResetEngineSettings() {
  return (
    <ConfirmAction
      action={saveEngineSettingsAction}
      label="Restore defaults"
      variant="secondary"
      title="Restore the default settings?"
      body="Thresholds, weights and factors go back to the defaults and every asset is re-scored. The change is audited."
      confirmLabel="Restore defaults"
      hidden={{ reset: "1" }}
    />
  );
}
