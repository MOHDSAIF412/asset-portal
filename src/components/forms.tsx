"use client";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Alert, Button, Field, btnClass, inputClass, type BtnVariant } from "./ui";
import type { ActionState } from "@/lib/action-state";

export function Submit({ children, variant = "primary", pendingText = "Saving…", className }: { children: ReactNode; variant?: BtnVariant; pendingText?: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={`${btnClass(variant)} ${className ?? ""}`}>
      {pending ? pendingText : children}
    </button>
  );
}

export function FormMessage({ state }: { state: ActionState }) {
  if (state.error) return <div data-form-error><Alert>{state.error}</Alert></div>;
  if (state.ok && state.message) return <Alert tone="green">{state.message}</Alert>;
  return null;
}

type Act = (s: ActionState, f: FormData) => Promise<ActionState>;

/** Small form wrapper around a server action with inline errors. */
export function ActionForm({ action, children, className, onDone }: { action: Act; children: (s: ActionState) => ReactNode; className?: string; onDone?: (s: ActionState) => void }) {
  const [state, formAction] = useActionState(action, {});
  const last = useRef(state);
  useEffect(() => {
    if (state !== last.current && state.ok) onDone?.(state);
    last.current = state;
  }, [state, onDone]);
  return (
    <form action={formAction} className={className} noValidate>
      {children(state)}
    </form>
  );
}

export function TextInput({ name, label, state, defaultValue, type = "text", required, hint, className, ...rest }: { name: string; label: string; state?: ActionState; defaultValue?: string | number | null; type?: string; required?: boolean; hint?: ReactNode; className?: string; autoComplete?: string; placeholder?: string; step?: string; min?: string; max?: string; inputMode?: "decimal" | "numeric" | "text" }) {
  const err = state?.fieldErrors?.[name];
  return (
    <Field label={label} htmlFor={name} error={err} hint={hint} required={required} className={className}>
      <input id={name} name={name} type={type} defaultValue={defaultValue ?? ""} aria-invalid={Boolean(err)} required={required} className={inputClass} {...rest} />
    </Field>
  );
}

export function SelectInput({ name, label, state, defaultValue, options, required, placeholder, hint, className, onChange }: { name: string; label: string; state?: ActionState; defaultValue?: string | null; options: [string, string][]; required?: boolean; placeholder?: string; hint?: ReactNode; className?: string; onChange?: (v: string) => void }) {
  const err = state?.fieldErrors?.[name];
  return (
    <Field label={label} htmlFor={name} error={err} hint={hint} required={required} className={className}>
      <select id={name} name={name} defaultValue={defaultValue ?? ""} aria-invalid={Boolean(err)} className={inputClass} onChange={(e) => onChange?.(e.target.value)}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** A button that opens a confirmation dialog, optionally asking for a reason, before submitting. */
export function ConfirmAction({ action, label, title, body, confirmLabel, variant = "danger", reason, hidden }: { action: Act; label: string; title: string; body: ReactNode; confirmLabel: string; variant?: BtnVariant; reason?: boolean; hidden?: Record<string, string> }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, formAction] = useActionState(action, {});
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (state.ok) ref.current?.close();
  }, [state]);
  useEffect(() => {
    if (open) ref.current?.showModal();
  }, [open]);
  return (
    <>
      <Button type="button" variant={variant} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <dialog ref={ref} onClose={() => setOpen(false)} className="m-auto max-h-[92dvh] w-[min(92vw,28rem)] overflow-y-auto rounded-lg p-0 text-ink shadow-pop">
        <form action={formAction} className="space-y-4 p-6">
          <h3 className="text-lg font-semibold">{title}</h3>
          <div className="text-sm text-muted">{body}</div>
          {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          {reason && (
            <Field label="Reason" htmlFor="reason" required error={state.fieldErrors?.reason}>
              <textarea id="reason" name="reason" rows={3} className={inputClass} required minLength={5} />
            </Field>
          )}
          <FormMessage state={state} />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" onClick={() => ref.current?.close()}>
              Cancel
            </Button>
            <Submit variant={variant === "danger" ? "danger" : "primary"} pendingText="Working…">
              {confirmLabel}
            </Submit>
          </div>
        </form>
      </dialog>
    </>
  );
}
