"use client";
import { countStockAction, receiveStockAction, returnPartAction, saveSparePartAction, setSparePartActiveAction, takePartAction } from "@/app/actions/stock";
import { PART_UNIT, quantity } from "@/lib/domain";
import { DialogForm } from "./dialog-form";
import { ConfirmAction, SelectInput, TextInput } from "./forms";
import { Field, inputClass } from "./ui";

type Opt = [string, string];
type Part = { id: string; code: string; name: string; unit: string; locationId: string | null; shelf: string | null; categoryId: string | null; manufacturer: string | null; supplier: string | null; notes: string | null; minLevel: number | null };

export function SparePartDialog({ part, locations, categories, central }: { part?: Part; locations: Opt[]; categories: Opt[]; central: boolean }) {
  return (
    <DialogForm trigger={part ? "Edit" : "Add spare part"} size="md" variant={part ? "secondary" : "primary"} title={part ? "Edit spare part" : "Add a spare part"} action={saveSparePartAction} submitLabel={part ? "Save" : "Add"}>
      {(s) => (
        <div className="grid gap-3 sm:grid-cols-2">
          {part && <input type="hidden" name="id" value={part.id} />}
          <TextInput name="name" label="Name" required defaultValue={part?.name} state={s} className="sm:col-span-2" placeholder="e.g. V-belt B52" />
          <TextInput name="code" label="Part number" required defaultValue={part?.code} state={s} />
          <SelectInput name="unit" label="Counted in" options={Object.entries(PART_UNIT)} defaultValue={part?.unit ?? "pcs"} state={s} />
          {!part && <TextInput name="opening" label="In stock now" inputMode="decimal" state={s} />}
          <TextInput name="minLevel" label="Minimum to keep" inputMode="decimal" defaultValue={part?.minLevel} state={s} hint="Stock managers are told when it drops below this" />
          <SelectInput name="locationId" label="Kept at" options={locations} placeholder={central ? "Central store" : "Choose a location"} defaultValue={part?.locationId} state={s} className="sm:col-span-2" required={!central} />
          <TextInput name="shelf" label="Shelf or bin" defaultValue={part?.shelf} state={s} />
          <SelectInput name="categoryId" label="For assets of type" options={categories} placeholder="Any" defaultValue={part?.categoryId} state={s} />
          <TextInput name="manufacturer" label="Manufacturer" defaultValue={part?.manufacturer} state={s} />
          <TextInput name="supplier" label="Supplier" defaultValue={part?.supplier} state={s} />
          <Field label="Notes" htmlFor="partNote" error={s.fieldErrors?.notes} className="sm:col-span-2">
            <textarea id="partNote" name="notes" rows={2} defaultValue={part?.notes ?? ""} className={inputClass} />
          </Field>
        </div>
      )}
    </DialogForm>
  );
}

export function ReceiveDialog({ id, unit }: { id: string; unit: string }) {
  return (
    <DialogForm trigger="Receive stock" size="md" variant="primary" title="Receive stock" action={receiveStockAction} submitLabel="Add to stock">
      {(s) => (
        <>
          <input type="hidden" name="id" value={id} />
          <TextInput name="quantity" label={`How many arrived (${unit})`} inputMode="decimal" required state={s} />
          <TextInput name="reference" label="Delivery note or order number" state={s} />
          <TextInput name="note" label="Note" state={s} />
        </>
      )}
    </DialogForm>
  );
}

export function CountDialog({ id, unit, onHand }: { id: string; unit: string; onHand: number }) {
  return (
    <DialogForm trigger="Count" size="md" title="Enter a count" action={countStockAction} submitLabel="Save count">
      {(s) => (
        <>
          <input type="hidden" name="id" value={id} />
          <p className="text-sm text-muted">The portal has {quantity(onHand, unit)}. Enter what is really on the shelf.</p>
          <TextInput name="counted" label={`Counted (${unit})`} inputMode="decimal" required state={s} />
          <TextInput name="note" label="Reason, if it differs" state={s} placeholder="e.g. 2 found damaged" />
        </>
      )}
    </DialogForm>
  );
}

export function RetirePartButton({ id, active, name }: { id: string; active: boolean; name: string }) {
  return active ? (
    <ConfirmAction action={setSparePartActiveAction} label="Retire" variant="ghost" title={`Retire ${name}?`} body="It leaves the stock list and can't be taken for jobs. Its history stays. The count must be 0 first." confirmLabel="Retire" hidden={{ id, active: "0" }} />
  ) : (
    <ConfirmAction action={setSparePartActiveAction} label="Bring back" variant="primary" title={`Bring back ${name}?`} body="It returns to the stock list." confirmLabel="Bring back" hidden={{ id, active: "1" }} />
  );
}

/* On a work order -------------------------------------------------- */

type Option = { id: string; code: string; name: string; unit: string; onHand: number; store: string; fits: boolean };

export function TakePartDialog({ workOrderId, parts }: { workOrderId: string; parts: Option[] }) {
  const text = (p: Option) => `${p.name} (${p.code}), ${quantity(p.onHand, p.unit)}, ${p.store}`;
  const fits = parts.filter((p) => p.fits);
  const others = parts.filter((p) => !p.fits);
  const options = (list: Option[]) => list.map((p) => <option key={p.id} value={p.id}>{text(p)}</option>);
  return (
    <DialogForm trigger="Take a part" title="Take a part from stock" action={takePartAction} submitLabel="Take from stock">
      {(s) => (
        <>
          <input type="hidden" name="workOrderId" value={workOrderId} />
          <Field label="Part" htmlFor="sparePartId" required error={s.fieldErrors?.sparePartId}>
            <select id="sparePartId" name="sparePartId" defaultValue="" aria-invalid={Boolean(s.fieldErrors?.sparePartId)} className={inputClass}>
              <option value="">Choose a part</option>
              {fits.length > 0 && others.length > 0 ? (
                <>
                  <optgroup label="For this type of asset">{options(fits)}</optgroup>
                  <optgroup label="Other parts">{options(others)}</optgroup>
                </>
              ) : (
                options(parts)
              )}
            </select>
          </Field>
          <TextInput name="quantity" label="How many" inputMode="decimal" required defaultValue={1} state={s} />
        </>
      )}
    </DialogForm>
  );
}

export function ReturnPartDialog({ workOrderId, part }: { workOrderId: string; part: { partId: string; name: string; unit: string; used: number } }) {
  return (
    <DialogForm trigger="Return" variant="ghost" title={`Return ${part.name}`} action={returnPartAction} submitLabel="Return to stock">
      {(s) => (
        <>
          <input type="hidden" name="workOrderId" value={workOrderId} />
          <input type="hidden" name="sparePartId" value={part.partId} />
          <p className="text-sm text-muted">This job took {quantity(part.used, part.unit)}.</p>
          <TextInput name="quantity" label="How many go back" inputMode="decimal" required defaultValue={part.used} state={s} />
        </>
      )}
    </DialogForm>
  );
}
