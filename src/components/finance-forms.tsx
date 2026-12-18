"use client";
import { useActionState, useState } from "react";
import {
  addFinancialEntryAction,
  approveDisposalAction,
  approvePlanAction,
  cancelDisposalAction,
  cancelPlanAction,
  completeDisposalAction,
  completePlanAction,
  deferPlanAction,
  orderPlanAction,
  rejectDisposalAction,
  requestDisposalAction,
  saveFinancialSettingsAction,
  savePlanAction,
  uploadDisposalFilesAction,
  voidFinancialEntryAction,
} from "@/app/actions/finance";
import { ActionForm, ConfirmAction, FormMessage, SelectInput, Submit, TextInput } from "./forms";
import { DialogForm } from "./dialog-form";
import { Card, Field, inputClass } from "./ui";
import { escalate } from "@/lib/finance";
import { DISPOSAL_METHOD, DISPOSAL_REASON, FINANCIAL_ENTRY_TYPE, MANUAL_FINANCIAL_TYPES, REPLACEMENT_PRIORITY } from "@/lib/domain";

const opts = (o: Record<string, string>) => Object.entries(o) as [string, string][];

function TextArea({ name, label, state, rows = 3, required, hint, defaultValue, className, placeholder }: { name: string; label: string; state: { fieldErrors?: Record<string, string[]> }; rows?: number; required?: boolean; hint?: string; defaultValue?: string | null; className?: string; placeholder?: string }) {
  return (
    <Field label={label} htmlFor={name} error={state.fieldErrors?.[name]} required={required} hint={hint} className={className}>
      <textarea id={name} name={name} rows={rows} defaultValue={defaultValue ?? ""} placeholder={placeholder} aria-invalid={Boolean(state.fieldErrors?.[name])} className={inputClass} />
    </Field>
  );
}

/* Ledger ----------------------------------------------------------- */

export function FinancialEntryDialog({ assetId, currency, today }: { assetId: string; currency: string; today: string }) {
  return (
    <DialogForm trigger="Record a cost" title="Record a cost against this asset" action={addFinancialEntryAction} variant="primary">
      {(s) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="assetId" value={assetId} />
          <p className="text-xs text-muted sm:col-span-2">
            Purchase, installation and commissioning costs belong on the asset record; work order costs are counted automatically once verified. Use this for everything else.
          </p>
          <SelectInput name="entryType" label="Type" options={MANUAL_FINANCIAL_TYPES.map((t) => [t, FINANCIAL_ENTRY_TYPE[t]])} defaultValue="capital_improvement" state={s} required />
          <TextInput name="entryDate" label="Date" type="date" defaultValue={today} max={today} required state={s} />
          <TextInput name="amount" label={`Amount (${currency})`} inputMode="decimal" required state={s} />
          <TextInput name="reference" label="Invoice / PO no." state={s} />
          <TextInput name="supplier" label="Supplier" state={s} className="sm:col-span-2" />
          <TextArea name="description" label="What it was for" required state={s} className="sm:col-span-2" rows={2} />
        </div>
      )}
    </DialogForm>
  );
}

export const VoidEntryButton = ({ id, assetId }: { id: string; assetId: string }) => (
  <ConfirmAction action={voidFinancialEntryAction} label="Void" variant="ghost" title="Void this entry?" body="It stays on record, struck through, with your reason. Add a new entry if the amount was wrong." confirmLabel="Void" reason hidden={{ id, assetId }} />
);

/* Replacement plans ------------------------------------------------ */

type PlanV = { id: string; plannedYear: number; estimatedCost: number; priority: string; justification: string; proposedSpec: string | null; budgetRef: string | null };

export type PlanDefaults = { plannedYear: number; baseCost: number | null; escalationPct: number; fromYear: number };

/** Year and cost for a new plan: the estimate follows the year (escalated from today's cost) until the user types their own figure. */
function YearCost({ s, currency, d }: { s: { fieldErrors?: Record<string, string[]> }; currency: string; d: PlanDefaults }) {
  const [year, setYear] = useState(String(d.plannedYear));
  const [cost, setCost] = useState<string | null>(null);
  const y = Number(year);
  const auto = d.baseCost == null || !Number.isFinite(y) ? "" : String(escalate(d.baseCost, d.escalationPct, y - d.fromYear));
  const err = (n: string) => s.fieldErrors?.[n];
  return (
    <>
      <Field label="Replace in year" htmlFor="plannedYear" error={err("plannedYear")} required>
        <input id="plannedYear" name="plannedYear" type="number" value={year} onChange={(e) => setYear(e.target.value)} aria-invalid={Boolean(err("plannedYear"))} className={inputClass} />
      </Field>
      <Field
        label={`Estimated cost (${currency})`}
        htmlFor="estimatedCost"
        error={err("estimatedCost")}
        required
        hint={d.baseCost != null && cost === null ? (d.escalationPct ? `Replacement cost escalated ${d.escalationPct}% a year to ${year}` : "From the asset's replacement cost") : undefined}
      >
        <input id="estimatedCost" name="estimatedCost" inputMode="decimal" value={cost ?? auto} onChange={(e) => setCost(e.target.value)} aria-invalid={Boolean(err("estimatedCost"))} className={inputClass} />
      </Field>
    </>
  );
}

export function PlanDialog({ assetId, plan, defaults, currency, label }: { assetId: string; plan?: PlanV; defaults?: PlanDefaults; currency: string; label?: string }) {
  return (
    <DialogForm trigger={label ?? (plan ? "Edit" : "Propose replacement")} variant={plan ? "ghost" : "primary"} title={plan ? "Edit replacement plan" : "Propose a replacement"} action={savePlanAction}>
      {(s) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="assetId" value={assetId} />
          {plan && <input type="hidden" name="id" value={plan.id} />}
          {plan || !defaults ? (
            <>
              <TextInput name="plannedYear" label="Replace in year" type="number" required defaultValue={plan?.plannedYear} state={s} />
              <TextInput name="estimatedCost" label={`Estimated cost (${currency})`} inputMode="decimal" required defaultValue={plan?.estimatedCost} state={s} />
            </>
          ) : (
            <YearCost s={s} currency={currency} d={defaults} />
          )}
          <SelectInput name="priority" label="Priority" options={opts(REPLACEMENT_PRIORITY)} defaultValue={plan?.priority ?? "medium"} state={s} />
          <TextInput name="budgetRef" label="Budget / capex reference" defaultValue={plan?.budgetRef} state={s} />
          <TextArea name="justification" label="Why replace" required defaultValue={plan?.justification} state={s} className="sm:col-span-2" placeholder="e.g. Compressor at end of life, repair spend above 50% of new, R22 refrigerant" />
          <TextArea name="proposedSpec" label="Proposed replacement (optional)" defaultValue={plan?.proposedSpec} state={s} className="sm:col-span-2" rows={2} placeholder="Model, capacity, efficiency class" />
        </div>
      )}
    </DialogForm>
  );
}

export const ApprovePlanButton = ({ id, assetId }: { id: string; assetId: string }) => (
  <ConfirmAction action={approvePlanAction} label="Approve" variant="primary" title="Approve this replacement?" body="It counts as committed spend in its year. The approval records your name." confirmLabel="Approve" hidden={{ id, assetId }} />
);
export const OrderPlanButton = ({ id, assetId }: { id: string; assetId: string }) => (
  <ConfirmAction action={orderPlanAction} label="Mark ordered" variant="secondary" title="Mark as ordered?" body="Use once the purchase order is raised." confirmLabel="Mark ordered" hidden={{ id, assetId }} />
);
export const CancelPlanButton = ({ id, assetId }: { id: string; assetId: string }) => (
  <ConfirmAction action={cancelPlanAction} label="Cancel plan" variant="ghost" title="Cancel this replacement plan?" body="It stays on record as cancelled with your reason." confirmLabel="Cancel plan" reason hidden={{ id, assetId }} />
);

export function DeferPlanDialog({ id, assetId, year }: { id: string; assetId: string; year: number }) {
  return (
    <DialogForm trigger="Defer" title="Defer to a later year" action={deferPlanAction} variant="ghost">
      {(s) => (
        <div className="grid gap-3">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="assetId" value={assetId} />
          <p className="text-xs text-muted">A deferred plan needs approving again in its new year.</p>
          <TextInput name="plannedYear" label="New year" type="number" defaultValue={year + 1} required state={s} />
          <TextArea name="reason" label="Why" required state={s} rows={2} />
        </div>
      )}
    </DialogForm>
  );
}

export function CompletePlanDialog({ id, assetId, today, candidates }: { id: string; assetId: string; today: string; candidates: [string, string][] }) {
  return (
    <DialogForm trigger="Record replacement" title="Record the replacement" action={completePlanAction} variant="primary" submitLabel="Record">
      {(s) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="assetId" value={assetId} />
          <TextInput name="completedOn" label="Replaced on" type="date" max={today} defaultValue={today} required state={s} />
          <TextInput name="actualCost" label="Actual cost" inputMode="decimal" state={s} />
          <SelectInput name="replacementAssetId" label="New asset (add it to the register first)" options={candidates} placeholder="— Not in the register yet —" state={s} className="sm:col-span-2" />
          <p className="text-xs text-muted sm:col-span-2">The old asset is marked Replaced. Disposing of it is a separate request that needs approval.</p>
        </div>
      )}
    </DialogForm>
  );
}

/* Disposal --------------------------------------------------------- */

export function RequestDisposalForm({ assetId, currency, today }: { assetId: string; currency: string; today: string }) {
  const [state, action] = useActionState(requestDisposalAction, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="assetId" value={assetId} />
      <Card>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectInput name="reason" label="Reason" options={opts(DISPOSAL_REASON)} placeholder="— Choose —" required state={state} />
          <SelectInput name="method" label="Proposed method" options={opts(DISPOSAL_METHOD)} placeholder="— Choose —" required state={state} />
          <TextArea name="justification" label="Justification" required state={state} className="sm:col-span-2" placeholder="Condition, repair history, cost to repair against value, what replaces it" />
          <TextInput name="proposedDate" label="Proposed date" type="date" min={today} state={state} />
          <span />
          <TextInput name="estimatedProceeds" label={`Expected proceeds (${currency})`} inputMode="decimal" state={state} />
          <TextInput name="estimatedCost" label={`Expected disposal cost (${currency})`} inputMode="decimal" state={state} />
          <TextArea name="environmentalNotes" label="Environmental and safety notes" state={state} className="sm:col-span-2" rows={2} placeholder="Refrigerant recovery, batteries, e-waste, oil, data wiping" />
        </div>
      </Card>
      <FormMessage state={state} />
      <div className="flex justify-end">
        <Submit pendingText="Sending…">Send for approval</Submit>
      </div>
    </form>
  );
}

export const ApproveDisposalButton = ({ id, assetId }: { id: string; assetId: string }) => (
  <ConfirmAction
    action={approveDisposalAction}
    label="Approve disposal"
    variant="primary"
    title="Approve this disposal?"
    body="The asset is decommissioned now and its PPM schedules are archived. It is marked disposed only when the disposal is completed."
    confirmLabel="Approve"
    hidden={{ id, assetId }}
  />
);
export const RejectDisposalButton = ({ id, assetId }: { id: string; assetId: string }) => (
  <ConfirmAction action={rejectDisposalAction} label="Reject" variant="secondary" title="Reject this disposal?" body="The asset stays as it is. Say why so the requester knows." confirmLabel="Reject" reason hidden={{ id, assetId }} />
);
export const CancelDisposalButton = ({ id, assetId, approved }: { id: string; assetId: string; approved: boolean }) => (
  <ConfirmAction
    action={cancelDisposalAction}
    label="Cancel disposal"
    variant="ghost"
    title="Cancel this disposal?"
    body={approved ? "The asset stays decommissioned; set its status on the asset if it goes back into service." : "It stays on record as cancelled."}
    confirmLabel="Cancel disposal"
    reason
    hidden={{ id, assetId }}
  />
);

export function CompleteDisposalForm({ id, assetId, method, currency, today }: { id: string; assetId: string; method: string; currency: string; today: string }) {
  const [state, action] = useActionState(completeDisposalAction, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="assetId" value={assetId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextInput name="disposedOn" label="Date it left" type="date" max={today} defaultValue={today} required state={state} />
        <SelectInput name="method" label="Method" options={opts(DISPOSAL_METHOD)} defaultValue={method} required state={state} />
        <TextInput name="disposedTo" label="Received by" state={state} className="sm:col-span-2" hint="Buyer, recycler, supplier or receiving entity" />
        <TextInput name="actualProceeds" label={`Proceeds (${currency})`} inputMode="decimal" state={state} />
        <TextInput name="actualCost" label={`Disposal cost (${currency})`} inputMode="decimal" state={state} />
        <TextInput name="certificateRef" label="Certificate / waste transfer note no." state={state} className="sm:col-span-2" />
      </div>
      <FormMessage state={state} />
      <div className="flex justify-end">
        <Submit pendingText="Saving…">Complete disposal</Submit>
      </div>
    </form>
  );
}

export function DisposalUpload({ id, assetId, accept }: { id: string; assetId: string; accept: string }) {
  return (
    <ActionForm action={uploadDisposalFilesAction} className="space-y-3">
      {(s) => (
        <>
          <input type="hidden" name="disposalId" value={id} />
          <input type="hidden" name="assetId" value={assetId} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="What is it" htmlFor="dkind">
              <select id="dkind" name="kind" defaultValue="disposal_certificate" className={inputClass}>
                <option value="disposal_certificate">Disposal / recycling certificate</option>
                <option value="photo">Photo</option>
                <option value="invoice">Invoice / sale receipt</option>
                <option value="report">Report / quote</option>
                <option value="other">Other</option>
              </select>
            </Field>
            <Field label="Files" htmlFor="dfile" error={s.fieldErrors?.file} hint="Up to 10 files, 25 MB each">
              <input id="dfile" name="file" type="file" multiple accept={accept} className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-white file:px-3 file:py-1.5" />
            </Field>
          </div>
          <FormMessage state={s} />
          <Submit variant="secondary" pendingText="Uploading…">Upload</Submit>
        </>
      )}
    </ActionForm>
  );
}

/* Settings --------------------------------------------------------- */

export function FinancialSettingsForm({ residualValuePct, costEscalationPct }: { residualValuePct: number; costEscalationPct: number }) {
  return (
    <ActionForm action={saveFinancialSettingsAction} className="space-y-4">
      {(s) => (
        <>
          <TextInput name="residualValuePct" label="Residual value at end of life (% of capital cost)" inputMode="decimal" defaultValue={residualValuePct} state={s} className="max-w-sm" hint="Used for straight-line book value. 0 means fully depreciated at the end of useful life." />
          <TextInput name="costEscalationPct" label="Yearly cost escalation for replacement estimates (%)" inputMode="decimal" defaultValue={costEscalationPct} state={s} className="max-w-sm" hint="Applied to engine estimates in the capex forecast, not to plans you enter." />
          <FormMessage state={s} />
          <Submit>Save</Submit>
        </>
      )}
    </ActionForm>
  );
}
