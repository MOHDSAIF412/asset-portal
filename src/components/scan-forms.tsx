"use client";
import { useActionState } from "react";
import { reportFaultAction } from "@/app/actions/scan";
import { FormMessage, SelectInput, Submit, TextInput } from "./forms";
import { Field, inputClass } from "./ui";
import { WORK_PRIORITY } from "@/lib/domain";

const tile = "flex min-h-12 cursor-pointer items-center justify-center rounded-md border border-slate-300 px-3 text-center text-sm font-medium has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50 has-[:checked]:text-brand-700 has-[:focus-visible]:outline-2";

export function ReportFaultForm({ assetId, assetCode, photos }: { assetId: string; assetCode: string; photos: boolean }) {
  const [state, action] = useActionState(reportFaultAction, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="assetId" value={assetId} />
      <input type="hidden" name="assetCode" value={assetCode} />
      <TextInput name="title" label="What is wrong?" required state={state} placeholder="e.g. Leaking from the drain pan" />
      <fieldset>
        <legend className="mb-1.5 text-[13px] font-medium text-slate-700">Does it still work?<span className="text-red-600"> *</span></legend>
        <div className="grid grid-cols-2 gap-2">
          <label className={tile}><input type="radio" name="running" value="yes" className="sr-only" />Yes, with a fault</label>
          <label className={tile}><input type="radio" name="running" value="no" className="sr-only" />No, it stopped</label>
        </div>
        {state.fieldErrors?.running ? <p className="mt-1 text-xs text-red-700">{state.fieldErrors.running[0]}</p> : <p className="mt-1 text-xs text-muted">If it stopped, the asset is marked out of service and the fault counts as a breakdown.</p>}
      </fieldset>
      <SelectInput name="priority" label="How urgent?" options={Object.entries(WORK_PRIORITY) as [string, string][]} defaultValue="medium" state={state} />
      <Field label="More details" htmlFor="problem" error={state.fieldErrors?.problem}>
        <textarea id="problem" name="problem" rows={3} className={inputClass} placeholder="Noise, smell, error code, since when" />
      </Field>
      {photos && (
        <Field label="Photos" htmlFor="faultPhotos" error={state.fieldErrors?.file}>
          <input id="faultPhotos" name="file" type="file" accept="image/*" multiple className="block w-full text-sm" />
        </Field>
      )}
      <FormMessage state={state} />
      <Submit className="w-full" pendingText="Sending…">Report fault</Submit>
    </form>
  );
}
