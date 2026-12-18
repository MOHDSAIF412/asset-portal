"use client";
import { useActionState, useState } from "react";
import { archiveWebhookAction, createApiKeyAction, createWebhookAction, retryDeliveryAction, rotateWebhookSecretAction, setWebhookActiveAction, testWebhookAction, updateWebhookAction } from "@/app/actions/integrations";
import { ConfirmAction, FormMessage, Submit, TextInput } from "./forms";
import { DialogForm } from "./dialog-form";
import { Alert, Button, Field } from "./ui";
import type { ActionState } from "@/lib/action-state";

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button type="button" size="sm" onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true))}>
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

function ShowOnce({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <Alert tone="amber">
      <p>{label} It is shown only now. Copy it into the other system; the portal keeps only a fingerprint.</p>
      <div className="mt-2 flex items-start gap-2">
        <code className="block flex-1 break-all rounded bg-white/70 p-2 font-mono text-xs" data-testid={testId}>
          {value}
        </code>
        <CopyButton value={value} />
      </div>
    </Alert>
  );
}

export function NewApiKey() {
  const [state, action] = useActionState(createApiKeyAction, {});
  const key = state.ok && typeof state.data?.key === "string" ? state.data.key : null;
  return (
    <div className="space-y-3">
      {key && <ShowOnce label="Your new API key." value={key} testId="new-api-key" />}
      <form action={action} className="flex flex-wrap items-end gap-3" noValidate>
        <TextInput name="name" label="Used by" state={state} placeholder="e.g. Power BI" className="w-64" />
        <TextInput name="expiresInDays" label="Expires after (days)" state={state} inputMode="numeric" defaultValue="365" className="w-40" hint="Blank = never" />
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" name="readOnly" defaultChecked /> Read-only
        </label>
        <Submit pendingText="Creating…">Create key</Submit>
        <div className="w-full">{!state.ok && <FormMessage state={state} />}</div>
      </form>
    </div>
  );
}

type Hook = { id: string; name: string; url: string; events: string[] };

function HookFields({ state, hook, events }: { state: ActionState; hook?: Hook; events: [string, string][] }) {
  const err = state.fieldErrors?.events;
  return (
    <>
      <TextInput name="name" label="Name" state={state} defaultValue={hook?.name} placeholder="e.g. CAFM" />
      <TextInput name="url" label="Receiving address" state={state} defaultValue={hook?.url} placeholder="https://…" />
      <Field label="Events" error={err}>
        <div className="grid gap-1 text-sm">
          {events.map(([k, l]) => (
            <label key={k} className="flex items-start gap-2">
              <input type="checkbox" name="events" value={k} defaultChecked={hook ? hook.events.includes(k) : true} className="mt-1" />
              <span>
                <code className="text-xs">{k}</code> <span className="text-muted">{l}</span>
              </span>
            </label>
          ))}
        </div>
      </Field>
    </>
  );
}

export function NewWebhook({ events }: { events: [string, string][] }) {
  const [state, action] = useActionState(createWebhookAction, {});
  const secret = state.ok && typeof state.data?.secret === "string" ? state.data.secret : null;
  return (
    <div className="space-y-3">
      {secret && <ShowOnce label="Signing secret for the new webhook." value={secret} testId="webhook-secret" />}
      <details className="rounded-md border border-line p-3" open={Boolean(state.error)}>
        <summary className="cursor-pointer text-sm font-medium">Add a webhook</summary>
        <form action={action} className="mt-3 space-y-3" noValidate>
          <HookFields state={state} events={events} />
          {!state.ok && <FormMessage state={state} />}
          <Submit pendingText="Adding…">Add webhook</Submit>
        </form>
      </details>
    </div>
  );
}

export function EditWebhook({ hook, events }: { hook: Hook; events: [string, string][] }) {
  return (
    <DialogForm trigger="Edit" title={`Edit webhook "${hook.name}"`} action={updateWebhookAction}>
      {(s) => (
        <>
          <input type="hidden" name="id" value={hook.id} />
          <HookFields state={s} hook={hook} events={events} />
        </>
      )}
    </DialogForm>
  );
}

export function RotateSecret({ id }: { id: string }) {
  const [state, action] = useActionState(rotateWebhookSecretAction, {});
  const secret = state.ok && typeof state.data?.secret === "string" ? state.data.secret : null;
  if (secret) return <ShowOnce label="New signing secret." value={secret} testId="webhook-secret" />;
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <Submit variant="secondary" pendingText="Rotating…">New secret</Submit>
      {state.error && <FormMessage state={state} />}
    </form>
  );
}

export function SmallAction({ action, id, label, extra }: { action: typeof testWebhookAction; id: string; label: string; extra?: Record<string, string> }) {
  const [state, formAction] = useActionState(action, {});
  return (
    <form action={formAction} className="inline-flex flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      {extra && Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <Submit variant="secondary" pendingText="…">{label}</Submit>
      {(state.error || state.message) && <span className={`text-xs ${state.error ? "text-red-700" : "text-emerald-700"}`}>{state.error ?? state.message}</span>}
    </form>
  );
}

export const TestWebhook = ({ id }: { id: string }) => <SmallAction action={testWebhookAction} id={id} label="Send test" />;
export const RetryDelivery = ({ id }: { id: string }) => <SmallAction action={retryDeliveryAction} id={id} label="Retry" />;
export const ToggleWebhook = ({ id, active }: { id: string; active: boolean }) => <SmallAction action={setWebhookActiveAction} id={id} label={active ? "Pause" : "Enable"} extra={{ active: String(!active) }} />;
export const RemoveWebhook = ({ id, name }: { id: string; name: string }) => (
  <ConfirmAction action={archiveWebhookAction} label="Remove" title={`Remove webhook "${name}"?`} body="Nothing more is sent to it and queued deliveries are dropped. The delivery history stays in the audit log." confirmLabel="Remove" hidden={{ id }} />
);
