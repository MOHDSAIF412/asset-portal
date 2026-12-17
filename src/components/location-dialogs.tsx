"use client";
import { useActionState } from "react";
import { importLocationsAction, saveLevelAction, saveNodeAction } from "@/app/actions/setup";
import { DialogForm } from "./dialog-form";
import { FormMessage, SelectInput, Submit, TextInput } from "./forms";
import { Field, inputClass } from "./ui";

type Level = { id: string; name: string; depth: number; allowAssets: boolean; active: boolean };
type Node = { id: string; code: string; name: string; description: string | null; gpsLat: number | null; gpsLng: number | null; active: boolean; depth: number };

export function LevelDialog({ level }: { level?: Level }) {
  return (
    <DialogForm trigger={level ? "Edit" : "Add level"} title={level ? `Edit level ${level.depth}` : "Add a level at the bottom of the hierarchy"} action={saveLevelAction} variant={level ? "ghost" : "secondary"}>
      {(s) => (
        <>
          {level && <input type="hidden" name="id" value={level.id} />}
          <TextInput name="name" label="Level name" defaultValue={level?.name} state={s} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="allowAssets" defaultChecked={level?.allowAssets ?? true} /> Assets can be placed at this level</label>
          {level && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={level.active} /> Active</label>}
        </>
      )}
    </DialogForm>
  );
}

export function AddNodeDialog({ parentId, parentLabel, levels }: { parentId: string | null; parentLabel: string; levels: Level[] }) {
  return (
    <DialogForm trigger={parentId ? "Add inside" : "Add top-level location"} title={`Add location${parentId ? ` inside ${parentLabel}` : ""}`} action={saveNodeAction} variant={parentId ? "ghost" : "primary"} size={parentId ? "sm" : "md"}>
      {(s) => (
        <>
          {parentId && <input type="hidden" name="parentId" value={parentId} />}
          <SelectInput name="levelId" label="Level" options={levels.map((l) => [l.id, `${l.depth}. ${l.name}`])} defaultValue={levels[0]?.id} state={s} hint="Skip levels you don't use, e.g. a room directly on a floor." />
          <div className="grid grid-cols-3 gap-3">
            <TextInput name="code" label="Code" state={s} hint="No spaces or /" />
            <TextInput name="name" label="Name" state={s} className="col-span-2" />
          </div>
          <Field label="Description" htmlFor="description"><textarea id="description" name="description" rows={2} className={inputClass} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <TextInput name="gpsLat" label="GPS latitude" state={s} inputMode="decimal" />
            <TextInput name="gpsLng" label="GPS longitude" state={s} inputMode="decimal" />
          </div>
        </>
      )}
    </DialogForm>
  );
}

export function EditNodeDialog({ node }: { node: Node }) {
  return (
    <DialogForm trigger="Edit" title={`Edit ${node.code}`} action={saveNodeAction} variant="ghost">
      {(s) => (
        <>
          <input type="hidden" name="id" value={node.id} />
          <div className="grid grid-cols-3 gap-3">
            <TextInput name="code" label="Code" defaultValue={node.code} state={s} />
            <TextInput name="name" label="Name" defaultValue={node.name} state={s} className="col-span-2" />
          </div>
          <Field label="Description" htmlFor="description"><textarea id="description" name="description" rows={2} defaultValue={node.description ?? ""} className={inputClass} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <TextInput name="gpsLat" label="GPS latitude" defaultValue={node.gpsLat} state={s} inputMode="decimal" />
            <TextInput name="gpsLng" label="GPS longitude" defaultValue={node.gpsLng} state={s} inputMode="decimal" />
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={node.active} /> Active (inactive locations can&apos;t receive new assets)</label>
        </>
      )}
    </DialogForm>
  );
}

export function LocationImportForm() {
  const [state, action] = useActionState(importLocationsAction, {});
  const errors = (state.data?.errors as { row: number; message: string }[] | undefined) ?? [];
  return (
    <form action={action} className="space-y-3" noValidate>
      <input name="file" type="file" accept=".xlsx,.csv" aria-label="Location file" className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-white file:px-3 file:py-1.5 file:text-sm" />
      <FormMessage state={state} />
      {errors.length > 0 && (
        <ul className="max-h-60 space-y-1 overflow-auto rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800">
          {errors.map((e, i) => (
            <li key={i}>
              Row {e.row}: {e.message}
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <Submit pendingText="Importing…">Import locations</Submit>
      </div>
    </form>
  );
}
