"use client";
import { useActionState, useEffect, useRef } from "react";
import {
  addAssessmentAction,
  addClaimAction,
  addInspectionAction,
  archiveDocumentAction,
  archiveWarrantyAction,
  saveWarrantyAction,
  updateClaimAction,
  uploadDocumentAction,
  voidAssessmentAction,
  voidInspectionAction,
} from "@/app/actions/lifecycle";
import { ConfirmAction, FormMessage, SelectInput, Submit, TextInput } from "./forms";
import { DialogForm } from "./dialog-form";
import { Field, inputClass } from "./ui";
import { ASSESSMENT_METHOD, DOCUMENT_KIND, INSPECTION_RESULT, INSPECTION_TYPE, WARRANTY_CLAIM_STATUS } from "@/lib/domain";
import { CONDITION_GRADE_LABEL } from "@/lib/engine";

const opts = (o: Record<string, string>) => Object.entries(o) as [string, string][];

function useResetOnOk(state: { ok?: boolean }) {
  const ref = useRef<HTMLFormElement>(null);
  const last = useRef(state);
  useEffect(() => {
    if (state !== last.current && state.ok) ref.current?.reset();
    last.current = state;
  }, [state]);
  return ref;
}

export function AssessmentForm({ assetId, today }: { assetId: string; today: string }) {
  const [state, action] = useActionState(addAssessmentAction, {});
  const ref = useResetOnOk(state);
  return (
    <form ref={ref} action={action} className="space-y-3" noValidate>
      <input type="hidden" name="assetId" value={assetId} />
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Condition grade</legend>
        <div className="grid grid-cols-5 gap-1.5">
          {[1, 2, 3, 4, 5].map((g) => (
            <label key={g} className="flex cursor-pointer flex-col items-center rounded-md border border-line px-1 py-2 text-center text-xs has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50 has-[:checked]:text-brand-700">
              <input type="radio" name="grade" value={g} className="sr-only" />
              <span className="text-base font-semibold">{g}</span>
              {CONDITION_GRADE_LABEL[g]}
            </label>
          ))}
        </div>
        {state.fieldErrors?.grade && <p className="mt-1 text-xs text-red-700">{state.fieldErrors.grade[0]}</p>}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextInput name="assessedOn" label="Date" type="date" defaultValue={today} max={today} state={state} />
        <SelectInput name="method" label="Method" options={opts(ASSESSMENT_METHOD)} defaultValue="visual" state={state} />
      </div>
      <TextInput name="assessor" label="Assessed by" hint="Name or company, if not you" state={state} />
      <Field label="Notes" htmlFor="notes" error={state.fieldErrors?.notes}>
        <textarea id="notes" name="notes" rows={2} className={inputClass} placeholder="What you saw: corrosion, leaks, noise, vibration…" />
      </Field>
      <FormMessage state={state} />
      <div className="flex justify-end">
        <Submit pendingText="Recording…">Record assessment</Submit>
      </div>
    </form>
  );
}

export function InspectionForm({ assetId, today }: { assetId: string; today: string }) {
  const [state, action] = useActionState(addInspectionAction, {});
  const ref = useResetOnOk(state);
  return (
    <form ref={ref} action={action} className="grid gap-3 sm:grid-cols-2" noValidate>
      <input type="hidden" name="assetId" value={assetId} />
      <SelectInput name="inspectionType" label="Type" options={opts(INSPECTION_TYPE)} placeholder="Choose…" state={state} />
      <TextInput name="inspectedOn" label="Inspected on" type="date" defaultValue={today} max={today} state={state} />
      <SelectInput name="result" label="Result" options={opts(INSPECTION_RESULT)} placeholder="Choose…" state={state} />
      <TextInput name="certificateNo" label="Certificate / report no." state={state} />
      <TextInput name="company" label="Inspection company" state={state} />
      <TextInput name="inspector" label="Inspector" state={state} />
      <Field label="Findings" htmlFor="findings" error={state.fieldErrors?.findings} className="sm:col-span-2" hint="Required when the result is Fail">
        <textarea id="findings" name="findings" rows={2} className={inputClass} />
      </Field>
      <TextInput name="intervalMonths" label="Next due in (months)" type="number" min="1" max="120" inputMode="numeric" hint="Or give an exact date" state={state} />
      <TextInput name="nextDueOn" label="Next due on" type="date" state={state} />
      <div className="sm:col-span-2">
        <FormMessage state={state} />
      </div>
      <div className="flex justify-end sm:col-span-2">
        <Submit pendingText="Recording…">Record inspection</Submit>
      </div>
    </form>
  );
}

export function UploadForm({ assetId, accept, acceptedText, inspections, warranties }: { assetId: string; accept: string; acceptedText: string; inspections: [string, string][]; warranties: [string, string][] }) {
  const [state, action] = useActionState(uploadDocumentAction, {});
  const ref = useResetOnOk(state);
  return (
    <form ref={ref} action={action} className="space-y-3" noValidate>
      <input type="hidden" name="assetId" value={assetId} />
      <Field label="Files" htmlFor="file" error={state.fieldErrors?.file} hint={`${acceptedText}. Up to 25 MB each, 10 files at a time.`}>
        <input id="file" name="file" type="file" multiple accept={accept} className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-white file:px-3 file:py-1.5 file:text-sm" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectInput name="kind" label="Type" options={opts(DOCUMENT_KIND)} defaultValue="certificate" state={state} />
        <TextInput name="title" label="Title" hint="Optional. For a single file only." state={state} />
        {inspections.length > 0 && <SelectInput name="inspectionId" label="For inspection" options={inspections} placeholder="—" state={state} />}
        {warranties.length > 0 && <SelectInput name="warrantyId" label="For warranty" options={warranties} placeholder="—" state={state} />}
      </div>
      <FormMessage state={state} />
      <div className="flex justify-end">
        <Submit pendingText="Uploading…">Upload</Submit>
      </div>
    </form>
  );
}

export function TakePhotoForm({ assetId }: { assetId: string }) {
  const [state, action] = useActionState(uploadDocumentAction, {});
  const ref = useResetOnOk(state);
  return (
    <form ref={ref} action={action} className="flex flex-wrap items-end gap-2" noValidate>
      <input type="hidden" name="assetId" value={assetId} />
      <input type="hidden" name="kind" value="photo" />
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Take or choose photos</span>
        <input name="file" type="file" accept="image/*" capture="environment" multiple className="block text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-white file:px-3 file:py-1.5 file:text-sm" />
      </label>
      <Submit pendingText="Uploading…">Add photos</Submit>
      <div className="w-full">
        <FormMessage state={state} />
      </div>
    </form>
  );
}

export function VoidButton({ kind, id, assetId }: { kind: "assessment" | "inspection"; id: string; assetId: string }) {
  return (
    <ConfirmAction
      action={kind === "assessment" ? voidAssessmentAction : voidInspectionAction}
      label="Void"
      variant="ghost"
      title={`Void this ${kind}?`}
      body="It stays visible, struck through, with your reason. It no longer counts towards the asset's condition or due dates."
      confirmLabel="Void"
      reason
      hidden={{ id, assetId }}
    />
  );
}

export function ArchiveDocumentButton({ id, assetId, title }: { id: string; assetId: string; title: string }) {
  return (
    <ConfirmAction action={archiveDocumentAction} label="Archive" variant="ghost" title={`Archive "${title}"?`} body="It is hidden from the list but kept in storage and the audit log." confirmLabel="Archive" hidden={{ id, assetId }} />
  );
}

type W = { id: string; provider: string; reference: string | null; startDate: string; endDate: string; coverage: string | null; contact: string | null; notes: string | null };
export function WarrantyDialog({ assetId, w }: { assetId: string; w?: W }) {
  return (
    <DialogForm trigger={w ? "Edit" : "Add warranty"} variant={w ? "ghost" : "primary"} title={w ? "Edit warranty" : "Add a warranty"} action={saveWarrantyAction}>
      {(s) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="assetId" value={assetId} />
          {w && <input type="hidden" name="id" value={w.id} />}
          <TextInput name="provider" label="Provider" required defaultValue={w?.provider} state={s} hint="Manufacturer, supplier or installer" />
          <TextInput name="reference" label="Reference / certificate no." defaultValue={w?.reference} state={s} />
          <TextInput name="startDate" label="Start" type="date" required defaultValue={w?.startDate} state={s} />
          <TextInput name="endDate" label="End" type="date" required defaultValue={w?.endDate} state={s} />
          <Field label="Coverage" htmlFor="coverage" className="sm:col-span-2" error={s.fieldErrors?.coverage}>
            <textarea id="coverage" name="coverage" rows={2} defaultValue={w?.coverage ?? ""} className={inputClass} placeholder="Parts and labour, compressor only, excludes consumables…" />
          </Field>
          <TextInput name="contact" label="Claims contact" defaultValue={w?.contact} state={s} className="sm:col-span-2" />
          <Field label="Notes" htmlFor="wnotes" className="sm:col-span-2">
            <textarea id="wnotes" name="notes" rows={2} defaultValue={w?.notes ?? ""} className={inputClass} />
          </Field>
        </div>
      )}
    </DialogForm>
  );
}

export function ArchiveWarrantyButton({ id, assetId }: { id: string; assetId: string }) {
  return <ConfirmAction action={archiveWarrantyAction} label="Archive" variant="ghost" title="Archive this warranty?" body="Use this for a warranty entered by mistake. Expired warranties don't need archiving." confirmLabel="Archive" hidden={{ id, assetId }} />;
}

export function ClaimDialog({ assetId, warrantyId, today }: { assetId: string; warrantyId: string; today: string }) {
  return (
    <DialogForm trigger="Raise claim" title="Raise a warranty claim" action={addClaimAction}>
      {(s) => (
        <div className="grid gap-3">
          <input type="hidden" name="assetId" value={assetId} />
          <input type="hidden" name="warrantyId" value={warrantyId} />
          <TextInput name="raisedOn" label="Raised on" type="date" defaultValue={today} max={today} state={s} />
          <TextInput name="claimRef" label="Claim reference" state={s} />
          <Field label="Fault" htmlFor="description" error={s.fieldErrors?.description} required>
            <textarea id="description" name="description" rows={3} className={inputClass} />
          </Field>
        </div>
      )}
    </DialogForm>
  );
}

export function ClaimUpdateDialog({ assetId, claim }: { assetId: string; claim: { id: string; status: string; outcome: string | null } }) {
  return (
    <DialogForm trigger="Update" variant="ghost" title="Update claim" action={updateClaimAction}>
      {(s) => (
        <div className="grid gap-3">
          <input type="hidden" name="assetId" value={assetId} />
          <input type="hidden" name="id" value={claim.id} />
          <SelectInput name="status" label="Status" options={opts(WARRANTY_CLAIM_STATUS)} defaultValue={claim.status} state={s} />
          <Field label="Outcome" htmlFor="outcome" error={s.fieldErrors?.outcome} hint="Required to close or reject">
            <textarea id="outcome" name="outcome" rows={3} defaultValue={claim.outcome ?? ""} className={inputClass} />
          </Field>
        </div>
      )}
    </DialogForm>
  );
}
