"use client";
import { callPlaceAction, noAssetAction, recordCallAction, syncCafmAction } from "@/app/actions/calls";
import { DialogForm } from "./dialog-form";
import { ActionForm, FormMessage, SelectInput, Submit } from "./forms";
import { Field } from "./ui";

export function ReadCafmButton() {
  return (
    <ActionForm action={syncCafmAction} className="flex flex-col items-end gap-2">
      {(s) => (
        <>
          <Submit pendingText="Reading…">Read the CAFM now</Submit>
          <FormMessage state={s} />
        </>
      )}
    </ActionForm>
  );
}

export function RecordCallForm({ id, equipment, suggested }: { id: string; equipment: { id: string; assetCode: string; name: string }[]; suggested?: string }) {
  return (
    <ActionForm action={recordCallAction} className="space-y-4">
      {(s) => (
        <>
          <input type="hidden" name="id" value={id} />
          <SelectInput name="assetId" label="Equipment" required state={s} placeholder="Choose the equipment" defaultValue={suggested} options={equipment.map((a) => [a.id, `${a.name} (${a.assetCode})`])} />
          <Field label="Had it stopped working?" required error={s.fieldErrors?.stopped} hint="Yes counts as a breakdown in the lifecycle figures.">
            <div className="flex gap-5 text-sm">
              <label className="flex min-h-10 items-center gap-2"><input type="radio" name="stopped" value="yes" /> Yes</label>
              <label className="flex min-h-10 items-center gap-2"><input type="radio" name="stopped" value="no" /> No</label>
            </div>
          </Field>
          <FormMessage state={s} />
          <Submit>Add to its history</Submit>
        </>
      )}
    </ActionForm>
  );
}

export function NoAssetButton({ id, noAsset }: { id: string; noAsset: boolean }) {
  return (
    <ActionForm action={noAssetAction} className="space-y-2">
      {(s) => (
        <>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="noAsset" value={noAsset ? "1" : "0"} />
          <Submit variant="secondary">{noAsset ? "Not about registered equipment" : "Choose equipment after all"}</Submit>
          <FormMessage state={s.ok ? {} : s} />
        </>
      )}
    </ActionForm>
  );
}

export function CallPlaceDialog({ id, reference, locations, current }: { id: string; reference: string; locations: [string, string][]; current: string | null }) {
  return (
    <DialogForm trigger={current ? "Change location" : "Choose location"} title={`Where is ${reference}?`} action={callPlaceAction}>
      {(s) => (
        <>
          <input type="hidden" name="id" value={id} />
          <SelectInput name="locationId" label="Location in this portal" required state={s} options={locations} placeholder="Choose a location" defaultValue={current} hint="Used for every call at this place." />
        </>
      )}
    </DialogForm>
  );
}
