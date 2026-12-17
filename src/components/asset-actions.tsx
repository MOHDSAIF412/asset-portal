"use client";
import { useActionState, useEffect, useRef } from "react";
import { addEventAction, approveEventAction, archiveAssetAction, restoreAssetAction } from "@/app/actions/assets";
import { ConfirmAction, FormMessage, SelectInput, Submit, TextInput } from "./forms";
import { Field, inputClass } from "./ui";
import { LIFECYCLE_EVENT, MANUAL_EVENT_TYPES } from "@/lib/domain";

export function ArchiveButton({ id, code, archived }: { id: string; code: string; archived: boolean }) {
  return archived ? (
    <ConfirmAction action={restoreAssetAction} label="Restore" variant="secondary" title={`Restore ${code}?`} body="The asset returns to the active register." confirmLabel="Restore" hidden={{ id }} />
  ) : (
    <ConfirmAction
      action={archiveAssetAction}
      label="Archive"
      title={`Archive ${code}?`}
      body="Archived assets leave the active register but keep their full history. Nothing is deleted, and you can restore it later."
      confirmLabel="Archive asset"
      reason
      hidden={{ id }}
    />
  );
}

export function AddEventForm({ assetId, today }: { assetId: string; today: string }) {
  const [state, action] = useActionState(addEventAction, {});
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="grid gap-3 sm:grid-cols-2" noValidate>
      <input type="hidden" name="assetId" value={assetId} />
      <SelectInput name="eventType" label="Event" options={MANUAL_EVENT_TYPES.map((t) => [t, LIFECYCLE_EVENT[t]])} placeholder="Choose…" state={state} />
      <TextInput name="eventDate" label="Date" type="date" defaultValue={today} max={today} state={state} />
      <Field label="Description" htmlFor="description" error={state.fieldErrors?.description} className="sm:col-span-2">
        <textarea id="description" name="description" rows={2} className={inputClass} />
      </Field>
      <TextInput name="relatedReference" label="Related reference" hint="Work order, inspection or document number" state={state} />
      <div className="flex items-end justify-end gap-2">
        <Submit pendingText="Recording…">Record event</Submit>
      </div>
      <div className="sm:col-span-2">
        <FormMessage state={state} />
      </div>
      <p className="text-xs text-muted sm:col-span-2">Disposal, replacement and permanent decommissioning need approval by a second person.</p>
    </form>
  );
}

export function ApproveEventButton({ eventId, assetId }: { eventId: string; assetId: string }) {
  return <ConfirmAction action={approveEventAction} label="Approve" variant="primary" title="Approve this event?" body="Your name and the time are recorded against the event. This can't be undone." confirmLabel="Approve" hidden={{ eventId, assetId }} />;
}
