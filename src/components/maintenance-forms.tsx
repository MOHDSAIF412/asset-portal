"use client";
import { useActionState, useState } from "react";
import {
  archiveScheduleAction,
  assignWorkOrderAction,
  cancelWorkOrderAction,
  completeWorkOrderAction,
  holdWorkOrderAction,
  noteWorkOrderAction,
  pauseScheduleAction,
  raiseWorkOrderAction,
  recordPastServiceAction,
  rejectWorkOrderAction,
  resumeScheduleAction,
  saveContractorAction,
  saveMaintenanceSettingsAction,
  saveScheduleAction,
  setContractorActiveAction,
  startWorkOrderAction,
  uploadWorkOrderFilesAction,
  verifyWorkOrderAction,
} from "@/app/actions/maintenance";
import { ActionForm, ConfirmAction, FormMessage, SelectInput, Submit, TextInput } from "./forms";
import { DialogForm } from "./dialog-form";
import { Card, Field, inputClass } from "./ui";
import { MAINTENANCE_FREQUENCY, OPERATIONAL_STATUS, PLANNED_WORK_TYPES, WORK_PRIORITY, WORK_TYPE } from "@/lib/domain";

type Opt = { id: string; name: string };
type Person = { id: string; fullName: string; contractorName?: string | null };
const opts = (o: Record<string, string>) => Object.entries(o) as [string, string][];
const STATUS_AFTER: [string, string][] = (["in_service", "standby", "under_repair", "out_of_service"] as const).map((k) => [k, OPERATIONAL_STATUS[k]]);
const personOpts = (people: Person[]): [string, string][] => people.map((p) => [p.id, p.contractorName ? `${p.fullName} (${p.contractorName})` : p.fullName]);

function TextArea({ name, label, state, rows = 3, required, hint, defaultValue, className, placeholder }: { name: string; label: string; state: { fieldErrors?: Record<string, string[]> }; rows?: number; required?: boolean; hint?: string; defaultValue?: string | null; className?: string; placeholder?: string }) {
  return (
    <Field label={label} htmlFor={name} error={state.fieldErrors?.[name]} required={required} hint={hint} className={className}>
      <textarea id={name} name={name} rows={rows} defaultValue={defaultValue ?? ""} placeholder={placeholder} aria-invalid={Boolean(state.fieldErrors?.[name])} className={inputClass} />
    </Field>
  );
}

/* Raise ----------------------------------------------------------- */

export function RaiseWorkOrderForm({ assetId, maintainable, contractors, people, today, lockContractor, start }: { assetId: string; maintainable: boolean; contractors: Opt[]; people: Person[]; today: string; lockContractor?: string | null; start?: { title: string; problem: string } }) {
  const [state, action] = useActionState(raiseWorkOrderAction, {});
  const types = opts(WORK_TYPE).filter(([k]) => maintainable || (k !== "preventive" && k !== "planned"));
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="assetId" value={assetId} />
      <Card title="What needs doing">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput name="title" label="Job title" required state={state} defaultValue={start?.title} placeholder="e.g. AHU-3 supply fan noisy" className="sm:col-span-2" />
          <SelectInput name="workType" label="Type of work" options={types} defaultValue="reactive" state={state} required />
          <SelectInput name="priority" label="Priority" options={opts(WORK_PRIORITY)} defaultValue="medium" state={state} required hint="Sets the due date if you leave it blank: emergency today, high 2 days, medium 7, low 30" />
          <TextArea name="problem" label="Problem reported" state={state} defaultValue={start?.problem} className="sm:col-span-2" placeholder="What the caller or inspector saw" />
          <TextInput name="reportedOn" label="Reported on" type="date" defaultValue={today} max={today} required state={state} />
          <TextInput name="reportedBy" label="Reported by" state={state} hint="Caller, tenant or inspector" />
          <TextInput name="scheduledFor" label="Scheduled for" type="date" state={state} />
          <TextInput name="dueBy" label="Due by" type="date" state={state} hint="Leave blank to use the priority's response time" />
        </div>
      </Card>
      <Card title="Who does it">
        <div className="grid gap-4 sm:grid-cols-2">
          {lockContractor ? (
            <input type="hidden" name="contractorId" value={lockContractor} />
          ) : (
            <SelectInput name="contractorId" label="Contractor" options={contractors.map((c) => [c.id, c.name])} placeholder="— In-house —" state={state} />
          )}
          <SelectInput name="assigneeId" label="Assign to" options={personOpts(people)} placeholder="— Not yet —" state={state} hint="Only people who can work orders on this site are listed" />
          <SelectInput name="setStatus" label="Asset status now" options={STATUS_AFTER} placeholder="— Leave as it is —" state={state} hint="For a breakdown, mark it out of service" />
        </div>
      </Card>
      <FormMessage state={state} />
      <div className="flex justify-end">
        <Submit pendingText="Raising…">Raise work order</Submit>
      </div>
    </form>
  );
}

/* Work it --------------------------------------------------------- */

export function AssignDialog({ id, contractors, people, contractorId, assigneeId, canChangeContractor }: { id: string; contractors: Opt[]; people: Person[]; contractorId: string | null; assigneeId: string | null; canChangeContractor: boolean }) {
  return (
    <DialogForm trigger="Assign" size="md" title="Assign work order" action={assignWorkOrderAction}>
      {(s) => (
        <>
          <input type="hidden" name="id" value={id} />
          {canChangeContractor ? (
            <SelectInput name="contractorId" label="Contractor" options={contractors.map((c) => [c.id, c.name])} placeholder="— In-house —" defaultValue={contractorId} state={s} />
          ) : (
            <input type="hidden" name="contractorId" value={contractorId ?? ""} />
          )}
          <SelectInput name="assigneeId" label="Assign to" options={personOpts(people)} placeholder="— Nobody yet —" defaultValue={assigneeId} state={s} />
        </>
      )}
    </DialogForm>
  );
}

export function StartButton({ id, label = "Start work" }: { id: string; label?: string }) {
  return (
    <ActionForm action={startWorkOrderAction}>
      {(s) => (
        <>
          <input type="hidden" name="id" value={id} />
          <Submit pendingText="Starting…">{label}</Submit>
          {s.error && <p className="mt-1 text-xs text-red-700">{s.error}</p>}
        </>
      )}
    </ActionForm>
  );
}

export const HoldButton = ({ id }: { id: string }) => (
  <ConfirmAction action={holdWorkOrderAction} label="Put on hold" variant="secondary" title="Put this work order on hold?" body="Say what it is waiting for (parts, access, approval). The reason shows on the order." confirmLabel="Put on hold" reason hidden={{ id }} />
);
export const CancelButton = ({ id }: { id: string }) => (
  <ConfirmAction action={cancelWorkOrderAction} label="Cancel work order" variant="danger" title="Cancel this work order?" body="It stays on record as cancelled with your reason. A cancelled PPM visit moves the schedule to the next date and counts as missed." confirmLabel="Cancel work order" reason hidden={{ id }} />
);
export const RejectButton = ({ id }: { id: string }) => (
  <ConfirmAction action={rejectWorkOrderAction} label="Send back" variant="secondary" title="Send this back to the technician?" body="It returns to In progress. Say what is missing or wrong; they are notified." confirmLabel="Send back" reason hidden={{ id }} />
);

export function VerifyForm({ id }: { id: string }) {
  return (
    <ActionForm action={verifyWorkOrderAction} className="space-y-2">
      {(s) => (
        <>
          <input type="hidden" name="id" value={id} />
          <Field label="Verification notes" htmlFor="vnotes" hint="Optional: what you checked">
            <textarea id="vnotes" name="notes" rows={2} className={inputClass} />
          </Field>
          <FormMessage state={s} />
          <Submit pendingText="Verifying…">Verify and close</Submit>
        </>
      )}
    </ActionForm>
  );
}

export function CompleteForm({ id, today, needsRootCause, defaults }: { id: string; today: string; needsRootCause: boolean; defaults: { attendedOn: string | null; technician: string | null } }) {
  const [state, action] = useActionState(completeWorkOrderAction, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="id" value={id} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <TextInput name="attendedOn" label="Attended on" type="date" defaultValue={defaults.attendedOn} max={today} state={state} />
        <TextInput name="completedOn" label="Completed on" type="date" defaultValue={today} max={today} required state={state} />
        <TextInput name="technician" label="Technician(s)" defaultValue={defaults.technician} state={state} className="sm:col-span-2" />
        <TextArea name="workPerformed" label="Work performed" required state={state} className="sm:col-span-2 lg:col-span-4" rows={3} />
        <TextArea name="rootCause" label="Root cause" required={needsRootCause} state={state} className="sm:col-span-2" rows={2} />
        <TextArea name="actionTaken" label="Action taken" state={state} className="sm:col-span-2" rows={2} />
        <TextArea name="partsReplaced" label="Parts replaced" state={state} className="sm:col-span-2" rows={2} />
        <TextArea name="materials" label="Materials consumed" state={state} className="sm:col-span-2" rows={2} />
        <TextInput name="labourHours" label="Labour hours" inputMode="decimal" state={state} />
        <TextInput name="labourCost" label="Labour cost" inputMode="decimal" state={state} />
        <TextInput name="partsCost" label="Parts and materials cost" inputMode="decimal" state={state} />
        <TextInput name="contractorCost" label="Contractor invoice" inputMode="decimal" state={state} />
        <TextInput name="downtimeHours" label="Asset downtime (hours)" inputMode="decimal" state={state} />
        <TextInput name="nextServiceOn" label="Next service recommended" type="date" state={state} />
        <SelectInput name="setStatus" label="Asset status after the work" options={STATUS_AFTER} placeholder="— Leave as it is —" state={state} />
        <TextArea name="recommendations" label="Recommendations" state={state} className="sm:col-span-2 lg:col-span-4" rows={2} />
      </div>
      <FormMessage state={state} />
      <div className="flex justify-end">
        <Submit pendingText="Saving…">Mark completed</Submit>
      </div>
    </form>
  );
}

export function NoteForm({ id, correction }: { id: string; correction: boolean }) {
  return (
    <ActionForm action={noteWorkOrderAction} className="space-y-2">
      {(s) => (
        <>
          <input type="hidden" name="id" value={id} />
          <Field label={correction ? "Add a correction" : "Add a note"} htmlFor="note" error={s.fieldErrors?.note} hint={correction ? "Closed work orders can't be edited. A correction is kept alongside the original." : undefined}>
            <textarea id="note" name="note" rows={2} className={inputClass} />
          </Field>
          <FormMessage state={s} />
          <Submit variant="secondary" pendingText="Adding…">{correction ? "Add correction" : "Add note"}</Submit>
        </>
      )}
    </ActionForm>
  );
}

export function WorkOrderUpload({ id, assetId, accept }: { id: string; assetId: string; accept: string }) {
  return (
    <ActionForm action={uploadWorkOrderFilesAction} className="space-y-3">
      {(s) => (
        <>
          <input type="hidden" name="workOrderId" value={id} />
          <input type="hidden" name="assetId" value={assetId} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="What is it" htmlFor="wokind">
              <select id="wokind" name="kind" defaultValue="before_photo" className={inputClass}>
                <option value="before_photo">Photo before work</option>
                <option value="after_photo">Photo after work</option>
                <option value="report">Service report</option>
                <option value="certificate">Certificate</option>
                <option value="invoice">Invoice / PO</option>
                <option value="other">Other</option>
              </select>
            </Field>
            <Field label="Files or camera" htmlFor="wofile" error={s.fieldErrors?.file} hint="Up to 10 files, 25 MB each">
              <input id="wofile" name="file" type="file" multiple accept={accept} className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-white file:px-3 file:py-1.5" />
            </Field>
          </div>
          <FormMessage state={s} />
          <Submit variant="secondary" pendingText="Uploading…">Upload</Submit>
        </>
      )}
    </ActionForm>
  );
}

/* Past service ---------------------------------------------------- */

export function PastServiceDialog({ assetId, contractors, today, maintainable }: { assetId: string; contractors: Opt[]; today: string; maintainable: boolean }) {
  const types = opts(WORK_TYPE).filter(([k]) => maintainable || (k !== "preventive" && k !== "planned"));
  return (
    <DialogForm trigger="Record past service" size="md" title="Record past service" action={recordPastServiceAction} submitLabel="Add to history">
      {(s) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="assetId" value={assetId} />
          <p className="text-xs text-muted sm:col-span-2">For work already done (paper job cards, another CAFM). It goes straight into the asset&apos;s history, marked as entered after the fact.</p>
          <TextInput name="title" label="Job" required state={s} className="sm:col-span-2" />
          <SelectInput name="workType" label="Type of work" options={types} defaultValue={maintainable ? "preventive" : "corrective"} state={s} />
          <TextInput name="externalRef" label="Job card / CAFM WO no." state={s} />
          <TextInput name="completedOn" label="Completed on" type="date" max={today} required state={s} />
          <TextInput name="reportedOn" label="Reported on" type="date" max={today} state={s} />
          <SelectInput name="contractorId" label="Contractor" options={contractors.map((c) => [c.id, c.name])} placeholder="— In-house —" state={s} />
          <TextInput name="technician" label="Technician" state={s} />
          <TextArea name="workPerformed" label="Work performed" required state={s} className="sm:col-span-2" rows={2} />
          <TextArea name="rootCause" label="Root cause" state={s} className="sm:col-span-2" rows={2} />
          <TextInput name="partsReplaced" label="Parts replaced" state={s} className="sm:col-span-2" />
          <TextInput name="labourCost" label="Labour cost" inputMode="decimal" state={s} />
          <TextInput name="partsCost" label="Parts cost" inputMode="decimal" state={s} />
          <TextInput name="contractorCost" label="Contractor invoice" inputMode="decimal" state={s} />
          <TextInput name="downtimeHours" label="Downtime (hours)" inputMode="decimal" state={s} />
        </div>
      )}
    </DialogForm>
  );
}

/* PPM schedules --------------------------------------------------- */

type Sched = { id: string; title: string; workType: string; frequency: string; nextDueOn: string; leadDays: number; contractorId: string | null; assigneeId: string | null; tasks: string | null; estimatedHours: number | null };

export function ScheduleDialog({ assetId, schedule, contractors, people, leadDays, today }: { assetId: string; schedule?: Sched; contractors: Opt[]; people: Person[]; leadDays: number; today: string }) {
  return (
    <DialogForm trigger={schedule ? "Edit" : "Add PPM schedule"} variant={schedule ? "ghost" : "primary"} size="sm" title={schedule ? "Edit PPM schedule" : "Add a PPM schedule"} action={saveScheduleAction}>
      {(s) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="assetId" value={assetId} />
          {schedule && <input type="hidden" name="id" value={schedule.id} />}
          <TextInput name="title" label="Name" required defaultValue={schedule?.title} state={s} className="sm:col-span-2" placeholder="e.g. Quarterly AHU service" />
          <SelectInput name="workType" label="Type" options={PLANNED_WORK_TYPES.map((t) => [t, WORK_TYPE[t]])} defaultValue={schedule?.workType ?? "preventive"} state={s} />
          <SelectInput name="frequency" label="Every" options={MAINTENANCE_FREQUENCY.map((f) => [f, f])} defaultValue={schedule?.frequency ?? "Quarterly"} state={s} />
          <TextInput name="nextDueOn" label="Next due" type="date" required defaultValue={schedule?.nextDueOn ?? today} state={s} />
          <TextInput name="leadDays" label="Raise work order (days before)" type="number" min="0" max="90" defaultValue={schedule?.leadDays ?? leadDays} state={s} />
          <SelectInput name="contractorId" label="Contractor" options={contractors.map((c) => [c.id, c.name])} placeholder="— In-house —" defaultValue={schedule?.contractorId} state={s} />
          <SelectInput name="assigneeId" label="Assign to" options={personOpts(people)} placeholder="— Nobody —" defaultValue={schedule?.assigneeId} state={s} />
          <TextArea name="tasks" label="Task list" state={s} className="sm:col-span-2" rows={4} defaultValue={schedule?.tasks} placeholder={"One task per line, e.g.\nCheck belts and pulleys\nReplace filters\nClean coils"} />
          <TextInput name="estimatedHours" label="Estimated hours" inputMode="decimal" defaultValue={schedule?.estimatedHours} state={s} />
        </div>
      )}
    </DialogForm>
  );
}
export const PauseScheduleButton = ({ id, assetId }: { id: string; assetId: string }) => (
  <ConfirmAction action={pauseScheduleAction} label="Pause" variant="ghost" title="Pause this schedule?" body="No work orders are raised while it is paused. Say why (e.g. unit isolated for fit-out)." confirmLabel="Pause" reason hidden={{ id, assetId }} />
);
export const ResumeScheduleButton = ({ id, assetId }: { id: string; assetId: string }) => (
  <ConfirmAction action={resumeScheduleAction} label="Resume" variant="ghost" title="Resume this schedule?" body="If it is already due, a work order is raised straight away." confirmLabel="Resume" hidden={{ id, assetId }} />
);
export const ArchiveScheduleButton = ({ id, assetId }: { id: string; assetId: string }) => (
  <ConfirmAction action={archiveScheduleAction} label="Archive" variant="ghost" title="Archive this schedule?" body="It stops for good and is kept on record. Open work orders it raised stay open." confirmLabel="Archive" reason hidden={{ id, assetId }} />
);

/* Contractors ----------------------------------------------------- */

type C = { id: string; code: string; name: string; trades: string | null; contactName: string | null; phone: string | null; email: string | null; tradeLicenceNo: string | null; tradeLicenceExpiry: string | null; insuranceExpiry: string | null; notes: string | null; siteIds: string[] };

export function ContractorForm({ contractor, sites }: { contractor?: C; sites: { id: string; label: string; depth: number }[] }) {
  const [state, action] = useActionState(saveContractorAction, {});
  const [limit, setLimit] = useState((contractor?.siteIds.length ?? 0) > 0);
  return (
    <form action={action} className="space-y-4" noValidate>
      {contractor && <input type="hidden" name="id" value={contractor.id} />}
      <Card title="Company">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TextInput name="name" label="Company name" required defaultValue={contractor?.name} state={state} className="lg:col-span-2" />
          <TextInput name="code" label="Code" required defaultValue={contractor?.code} state={state} hint="Short unique code, e.g. COOLCO" />
          <TextInput name="trades" label="Trades / services" defaultValue={contractor?.trades} state={state} className="lg:col-span-3" placeholder="HVAC, chillers, BMS" />
          <TextInput name="contactName" label="Contact person" defaultValue={contractor?.contactName} state={state} />
          <TextInput name="phone" label="Phone" defaultValue={contractor?.phone} state={state} />
          <TextInput name="email" label="Email" type="email" defaultValue={contractor?.email} state={state} />
          <TextInput name="tradeLicenceNo" label="Trade licence no." defaultValue={contractor?.tradeLicenceNo} state={state} />
          <TextInput name="tradeLicenceExpiry" label="Trade licence expiry" type="date" defaultValue={contractor?.tradeLicenceExpiry} state={state} />
          <TextInput name="insuranceExpiry" label="Insurance expiry" type="date" defaultValue={contractor?.insuranceExpiry} state={state} />
          <TextArea name="notes" label="Notes" state={state} defaultValue={contractor?.notes} className="lg:col-span-3" rows={2} />
        </div>
      </Card>
      <Card title="Sites">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={limit} onChange={(e) => setLimit(e.target.checked)} /> Only engaged on specific sites
        </label>
        {limit && (
          <Field label="Sites (and everything inside them)" error={state.fieldErrors?.locationIds} className="mt-3">
            <div className="max-h-72 overflow-y-auto rounded-md border border-line p-2">
              {sites.map((l) => (
                <label key={l.id} className="flex items-center gap-2 py-0.5 text-sm" style={{ paddingLeft: l.depth * 16 }}>
                  <input type="checkbox" name="locationIds" value={l.id} defaultChecked={contractor?.siteIds.includes(l.id)} /> {l.label}
                </label>
              ))}
            </div>
          </Field>
        )}
        <p className="mt-2 text-xs text-muted">Work orders and PPM schedules can only be given to a contractor on their sites. Their staff&apos;s own site access is set on each user.</p>
      </Card>
      <FormMessage state={state} />
      <div className="flex justify-end">
        <Submit>{contractor ? "Save contractor" : "Add contractor"}</Submit>
      </div>
    </form>
  );
}

export function ContractorActiveButton({ id, active, name }: { id: string; active: boolean; name: string }) {
  return active ? (
    <ConfirmAction action={setContractorActiveAction} label="Deactivate" variant="danger" title={`Deactivate ${name}?`} body="They can't be given new work. Their history stays. Not allowed while they have open work orders." confirmLabel="Deactivate" hidden={{ id, active: "0" }} />
  ) : (
    <ConfirmAction action={setContractorActiveAction} label="Reactivate" variant="primary" title={`Reactivate ${name}?`} body="They can be given work again." confirmLabel="Reactivate" hidden={{ id, active: "1" }} />
  );
}

/* Settings -------------------------------------------------------- */

export function MaintenanceSettingsForm({ selfVerify, ppmLeadDays }: { selfVerify: boolean; ppmLeadDays: number }) {
  return (
    <ActionForm action={saveMaintenanceSettingsAction} className="space-y-4">
      {(s) => (
        <>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="selfVerify" defaultChecked={selfVerify} className="mt-1" />
            <span>
              <span className="font-medium">Let the person who completed a work order also verify it</span>
              <span className="block text-xs text-muted">Off by default: a second person signs off completed work. Turn on only for small teams. Every verification records who did it either way.</span>
            </span>
          </label>
          <TextInput name="ppmLeadDays" label="Default days before the due date to raise PPM work orders" type="number" min="0" max="90" defaultValue={ppmLeadDays} state={s} className="max-w-sm" />
          <FormMessage state={s} />
          <Submit>Save</Submit>
        </>
      )}
    </ActionForm>
  );
}
