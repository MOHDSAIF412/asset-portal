"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { addEventAction, approveEventAction, archiveAssetAction, restoreAssetAction } from "@/app/actions/assets";
import { ConfirmAction, FormMessage, SelectInput, Submit, TextInput } from "./forms";
import { Field, inputClass } from "./ui";
import { LIFECYCLE_EVENT, MANUAL_EVENT_TYPES, OPERATIONAL_STATUS } from "@/lib/domain";

const EVENT_STATUSES = ["in_service", "standby", "under_repair", "out_of_service"] as const;
/** What the status usually becomes after the event. The user can change or clear it. */
const SUGGESTED_STATUS: Partial<Record<string, (typeof EVENT_STATUSES)[number]>> = {
  breakdown_reported: "out_of_service",
  repair_completed: "in_service",
  commissioned: "in_service",
  installed: "in_service",
  refurbished: "in_service",
  temporarily_decommissioned: "out_of_service",
};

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

export function AddEventForm({ assetId, today, currentStatus }: { assetId: string; today: string; currentStatus: string }) {
  const [state, action] = useActionState(addEventAction, {});
  const ref = useRef<HTMLFormElement>(null);
  const [setStatus, setSetStatus] = useState("");
  useEffect(() => {
    if (state.ok) {
      ref.current?.reset();
      setSetStatus("");
    }
  }, [state]);
  return (
    <form ref={ref} action={action} className="grid gap-3 sm:grid-cols-2" noValidate>
      <input type="hidden" name="assetId" value={assetId} />
      <Field label="Event" htmlFor="eventType" error={state.fieldErrors?.eventType}>
        <select
          id="eventType"
          name="eventType"
          className={inputClass}
          defaultValue=""
          onChange={(e) => {
            const s = SUGGESTED_STATUS[e.target.value];
            setSetStatus(s && s !== currentStatus ? s : "");
          }}
        >
          <option value="">Choose…</option>
          {MANUAL_EVENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {LIFECYCLE_EVENT[t]}
            </option>
          ))}
        </select>
      </Field>
      <TextInput name="eventDate" label="Date" type="date" defaultValue={today} max={today} state={state} />
      <Field label="Description" htmlFor="description" error={state.fieldErrors?.description} className="sm:col-span-2">
        <textarea id="description" name="description" rows={2} className={inputClass} />
      </Field>
      <Field label="Status after this event" htmlFor="setStatus" hint={`Now: ${OPERATIONAL_STATUS[currentStatus as keyof typeof OPERATIONAL_STATUS] ?? currentStatus}`} error={state.fieldErrors?.setStatus} className="sm:col-span-2">
        <select id="setStatus" name="setStatus" className={inputClass} value={setStatus} onChange={(e) => setSetStatus(e.target.value)}>
          <option value="">Leave unchanged</option>
          {EVENT_STATUSES.filter((s) => s !== currentStatus).map((s) => (
            <option key={s} value={s}>
              {OPERATIONAL_STATUS[s]}
            </option>
          ))}
        </select>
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
