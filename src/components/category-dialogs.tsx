"use client";
import { saveCategoryAction, saveDisciplineAction, saveFieldAction } from "@/app/actions/setup";
import { DialogForm } from "./dialog-form";
import { SelectInput, TextInput } from "./forms";

type Cat = { id: string; code: string; name: string; level: string; disciplineId: string | null; defaultUsefulLifeYears: number | null; active: boolean };
type Disc = { id: string; code: string; name: string; active: boolean };
type FieldRow = { id: string; key: string; label: string; fieldType: string; unit: string | null; options: string[] | null; required: boolean; sortOrder: number; active: boolean };

const CHILD = { category: "subcategory", subcategory: "type" } as Record<string, string>;

export function CategoryDialog({ cat, parent, disciplines }: { cat?: Cat; parent?: Cat; disciplines: Disc[] }) {
  const what = cat ? cat.level : parent ? CHILD[parent.level] : "category";
  return (
    <DialogForm trigger={cat ? "Edit" : parent ? `Add ${what}` : "Add category"} title={cat ? `Edit ${cat.code}` : parent ? `Add ${what} under ${parent.name}` : "Add category"} action={saveCategoryAction} variant={cat || parent ? "ghost" : "primary"} size={cat || parent ? "sm" : "md"}>
      {(s) => (
        <>
          {cat && <input type="hidden" name="id" value={cat.id} />}
          {parent && <input type="hidden" name="parentId" value={parent.id} />}
          <div className="grid grid-cols-3 gap-3">
            <TextInput name="code" label="Code" defaultValue={cat?.code ?? (parent ? `${parent.code}-` : "")} state={s} />
            <TextInput name="name" label="Name" defaultValue={cat?.name} state={s} className="col-span-2" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <SelectInput name="disciplineId" label="Discipline" defaultValue={cat?.disciplineId ?? null} options={disciplines.filter((d) => d.active || d.id === cat?.disciplineId).map((d) => [d.id, d.name])} placeholder="None" state={s} />
            <TextInput name="defaultUsefulLifeYears" label="Default useful life (years)" defaultValue={cat?.defaultUsefulLifeYears} state={s} inputMode="decimal" hint="e.g. CIBSE Guide M" />
          </div>
          {cat && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={cat.active} /> Active</label>}
        </>
      )}
    </DialogForm>
  );
}

export function DisciplineDialog({ d }: { d?: Disc }) {
  return (
    <DialogForm trigger={d ? "Edit" : "Add discipline"} title={d ? `Edit ${d.code}` : "Add discipline"} action={saveDisciplineAction} variant={d ? "ghost" : "secondary"}>
      {(s) => (
        <>
          {d && <input type="hidden" name="id" value={d.id} />}
          <div className="grid grid-cols-3 gap-3">
            <TextInput name="code" label="Code" defaultValue={d?.code} state={s} />
            <TextInput name="name" label="Name" defaultValue={d?.name} state={s} className="col-span-2" />
          </div>
          {d && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={d.active} /> Active</label>}
        </>
      )}
    </DialogForm>
  );
}

export function FieldDialog({ categoryId, field }: { categoryId: string; field?: FieldRow }) {
  return (
    <DialogForm trigger={field ? "Edit" : "Add field"} title={field ? `Edit field ${field.key}` : "Add a technical field"} action={saveFieldAction} variant="ghost">
      {(s) => (
        <>
          <input type="hidden" name="categoryId" value={categoryId} />
          {field && <input type="hidden" name="id" value={field.id} />}
          <div className="grid grid-cols-2 gap-3">
            {field ? (
              <>
                <input type="hidden" name="key" value={field.key} />
                <TextInput name="_key" label="Key (fixed)" defaultValue={field.key} />
              </>
            ) : (
              <TextInput name="key" label="Key" state={s} hint="e.g. cooling_capacity_tr. Used as cf:key in imports." />
            )}
            <TextInput name="label" label="Label" defaultValue={field?.label} state={s} />
            <SelectInput name="fieldType" label="Type" defaultValue={field?.fieldType ?? "text"} options={[["text", "Text"], ["number", "Number"], ["date", "Date"], ["select", "List"], ["boolean", "Yes / No"]]} state={s} />
            <TextInput name="unit" label="Unit" defaultValue={field?.unit} state={s} hint="e.g. kW, TR, kVA" />
            <TextInput name="options" label="List options" defaultValue={field?.options?.join(", ")} state={s} className="col-span-2" hint="Comma-separated, for List fields" />
            <TextInput name="sortOrder" label="Order" defaultValue={field?.sortOrder ?? 0} state={s} inputMode="numeric" />
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="required" defaultChecked={field?.required} /> Required</label>
          {field && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={field.active} /> Active</label>}
        </>
      )}
    </DialogForm>
  );
}
