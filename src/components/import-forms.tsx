"use client";
import { useActionState } from "react";
import { uploadImportAction, commitImportAction, discardImportAction } from "@/app/actions/imports";
import { ConfirmAction, FormMessage, Submit } from "./forms";
import { inputClass } from "./ui";

export function UploadForm() {
  const [state, action] = useActionState(uploadImportAction, {});
  return (
    <form action={action} className="space-y-3">
      <input type="file" name="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className={inputClass} required />
      <FormMessage state={state} />
      <Submit pendingText="Checking every row…">Upload and preview</Submit>
      <p className="text-xs text-muted">Nothing is saved until you review the preview and confirm.</p>
    </form>
  );
}

export function CommitButtons({ id, valid, invalid }: { id: string; valid: number; invalid: number }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ConfirmAction action={discardImportAction} label="Discard" variant="secondary" title="Discard this import?" body="No assets will be created or changed." confirmLabel="Discard" hidden={{ id }} />
      {valid > 0 && (
        <ConfirmAction
          action={commitImportAction}
          label={`Import ${valid} valid row${valid === 1 ? "" : "s"}`}
          variant="primary"
          title={`Import ${valid} row${valid === 1 ? "" : "s"}?`}
          body={
            <>
              Each row is checked again and the whole import is saved in one step: if any row fails now, nothing is saved.
              {invalid > 0 && ` ${invalid} row${invalid === 1 ? "" : "s"} with errors will be skipped. Download the error report, fix them and upload that file.`}
            </>
          }
          confirmLabel="Import now"
          hidden={{ id }}
        />
      )}
    </div>
  );
}
