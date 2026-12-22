"use client";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import type { ActionState } from "@/lib/action-state";
import { Button, type BtnVariant } from "./ui";
import { FormMessage, Submit } from "./forms";

/** Opens a modal with a form bound to a server action; closes on success. */
export function DialogForm({
  trigger,
  title,
  action,
  children,
  submitLabel = "Save",
  variant = "secondary",
  size = "sm",
}: {
  trigger: string;
  title: string;
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  children: (s: ActionState) => ReactNode;
  submitLabel?: string;
  variant?: BtnVariant;
  size?: "sm" | "md";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [state, formAction] = useActionState(action, {});
  const seen = useRef(state);
  useEffect(() => {
    if (state !== seen.current && state.ok) ref.current?.close();
    seen.current = state;
  }, [state]);
  useEffect(() => {
    if (open) ref.current?.showModal();
  }, [open]);
  return (
    <>
      <Button type="button" size={size} variant={variant} onClick={() => setOpen(true)}>
        {trigger}
      </Button>
      {open && (
        <dialog ref={ref} onClose={() => setOpen(false)} className="m-auto max-h-[92dvh] w-[min(94vw,34rem)] overflow-y-auto rounded-lg p-0 text-ink shadow-pop">
          <form action={formAction} className="space-y-4 p-6" noValidate>
            <h3 className="text-lg font-semibold">{title}</h3>
            {children(state)}
            <FormMessage state={state.ok ? {} : state} />
            <div className="flex justify-end gap-2">
              <Button type="button" onClick={() => ref.current?.close()}>Cancel</Button>
              <Submit>{submitLabel}</Submit>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
