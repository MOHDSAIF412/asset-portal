"use client";
import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { saveAssetAction } from "@/app/actions/assets";
import { FormMessage, SelectInput, Submit, TextInput } from "./forms";
import { Card, Field, btnClass, inputClass } from "./ui";
import {
  CONDITION,
  CRITICALITY,
  ENVIRONMENT,
  LIFECYCLE_STAGE,
  MAINTENANCE_CLASS,
  MAINTENANCE_FREQUENCY,
  MAINTENANCE_STRATEGY,
  OPERATIONAL_STATUS,
  OWNERSHIP,
} from "@/lib/domain";

export type FormCategory = { id: string; parentId: string | null; level: "category" | "subcategory" | "type"; code: string; name: string; active: boolean; defaultUsefulLifeYears: number | null };
export type FormField = { id: string; categoryId: string; key: string; label: string; fieldType: "text" | "number" | "date" | "select" | "boolean"; unit: string | null; options: string[] | null; required: boolean; active: boolean };
export type FormLocation = { id: string; label: string; selectable: boolean; depth: number };
export type AssetValues = Record<string, unknown> & { customFields?: Record<string, unknown> };

const opts = (o: Record<string, string>) => Object.entries(o) as [string, string][];
const str = (v: unknown) => (v == null ? "" : String(v));

export function AssetForm({
  mode,
  initial,
  categories,
  fields,
  locations,
  disciplines,
  cancelHref,
}: {
  mode: "create" | "edit";
  initial: AssetValues;
  categories: FormCategory[];
  fields: FormField[];
  locations: FormLocation[];
  disciplines: { id: string; code: string; name: string }[];
  cancelHref: string;
}) {
  const [state, action] = useActionState(saveAssetAction, {});
  const [cat, setCat] = useState(str(initial.categoryId));
  const [sub, setSub] = useState(str(initial.subcategoryId));
  const [typ, setTyp] = useState(str(initial.typeId));
  const [mclass, setMclass] = useState(str(initial.maintenanceClass) || "maintainable");
  const nonMaint = mclass === "non_maintainable";

  const active = categories.filter((c) => c.active || [cat, sub, typ].includes(c.id));
  const tops = active.filter((c) => c.level === "category");
  const subs = active.filter((c) => c.level === "subcategory" && c.parentId === cat);
  const types = active.filter((c) => c.level === "type" && c.parentId === sub);
  const applicable = useMemo(() => fields.filter((f) => f.active && [cat, sub, typ].includes(f.categoryId)), [fields, cat, sub, typ]);
  const defaultLife = (categories.find((c) => c.id === typ) ?? categories.find((c) => c.id === sub) ?? categories.find((c) => c.id === cat))?.defaultUsefulLifeYears;
  const cf = initial.customFields ?? {};
  const fe = state.fieldErrors ?? {};
  const v = (k: string) => str(initial[k]);

  return (
    <form action={action} className="space-y-5" noValidate>
      {mode === "edit" && (
        <>
          <input type="hidden" name="_id" value={v("id")} />
          <input type="hidden" name="_version" value={v("version")} />
        </>
      )}
      {state.error && (
        <div className="space-y-2">
          <FormMessage state={state} />
          {state.data?.duplicate ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="_allowDuplicates" /> I&apos;ve checked: this is a different asset. Save anyway.
            </label>
          ) : null}
        </div>
      )}

      <Card title="Identification">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TextInput name="name" label="Asset name" required defaultValue={v("name")} state={state} className="sm:col-span-2" />
          {mode === "edit" ? (
            <Field label="Asset code" hint="System-generated, cannot change">
              <input className={inputClass} value={v("assetCode")} disabled readOnly />
            </Field>
          ) : (
            <Field label="Asset code" hint="Generated when you save">
              <input className={inputClass} value="Auto" disabled readOnly />
            </Field>
          )}
          <Field label="Category" htmlFor="categoryId" required error={fe.categoryId}>
            <select id="categoryId" name="categoryId" value={cat} onChange={(e) => (setCat(e.target.value), setSub(""), setTyp(""))} className={inputClass} aria-invalid={Boolean(fe.categoryId)}>
              <option value="">Choose…</option>
              {tops.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
              ))}
            </select>
          </Field>
          <Field label="Subcategory" htmlFor="subcategoryId" error={fe.subcategoryId}>
            <select id="subcategoryId" name="subcategoryId" value={sub} onChange={(e) => (setSub(e.target.value), setTyp(""))} className={inputClass} disabled={!subs.length}>
              <option value="">{subs.length ? "None" : "—"}</option>
              {subs.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Type" htmlFor="typeId" error={fe.typeId}>
            <select id="typeId" name="typeId" value={typ} onChange={(e) => setTyp(e.target.value)} className={inputClass} disabled={!types.length}>
              <option value="">{types.length ? "None" : "—"}</option>
              {types.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </Field>
          <SelectInput name="disciplineId" label="Discipline / trade" defaultValue={v("disciplineId")} options={disciplines.map((d) => [d.id, d.name])} placeholder="From category" state={state} />
          <TextInput name="assetTag" label="Asset tag" defaultValue={v("assetTag")} state={state} />
          <TextInput name="legacyId" label="Legacy asset ID" defaultValue={v("legacyId")} state={state} hint="Code from your previous CAFM or register" />
          <TextInput name="qrRef" label="QR / barcode reference" defaultValue={v("qrRef")} state={state} hint="Defaults to the asset code" />
          <TextInput name="parentAssetCode" label="Parent asset code" defaultValue={v("parentAssetCode")} state={state} hint="e.g. a chiller for its compressor" />
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" name="isCriticalEquipment" defaultChecked={Boolean(initial.isCriticalEquipment)} /> Critical equipment
          </label>
          <Field label="Description" htmlFor="description" className="sm:col-span-2 lg:col-span-3">
            <textarea id="description" name="description" rows={2} defaultValue={v("description")} className={inputClass} />
          </Field>
        </div>
      </Card>

      <Card title="Status">
        <p className="mb-3 text-xs text-muted">Five separate classifications. Changes to status, stage and condition are written to the lifecycle timeline.</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Maintenance class" htmlFor="maintenanceClass" required error={fe.maintenanceClass}>
            <select id="maintenanceClass" name="maintenanceClass" value={mclass} onChange={(e) => setMclass(e.target.value)} className={inputClass}>
              {opts(MAINTENANCE_CLASS).map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </select>
          </Field>
          <SelectInput name="operationalStatus" label="Operational status" defaultValue={v("operationalStatus") || "in_service"} options={opts(OPERATIONAL_STATUS).filter(([k]) => k !== "disposed" || v("operationalStatus") === "disposed" || !v("id"))} state={state} hint={v("id") && v("operationalStatus") !== "disposed" ? "To dispose of an asset, use Request disposal on its Finance tab" : undefined} />
          <SelectInput name="condition" label="Physical condition" defaultValue={v("condition") || "not_assessed"} options={opts(CONDITION)} state={state} />
          <SelectInput name="criticality" label="Criticality" defaultValue={v("criticality") || "medium"} options={opts(CRITICALITY)} state={state} />
          <SelectInput name="lifecycleStage" label="Lifecycle stage" defaultValue={v("lifecycleStage") || "operational"} options={opts(LIFECYCLE_STAGE).filter(([k]) => k !== "disposed" || v("lifecycleStage") === "disposed" || !v("id"))} state={state} />
        </div>
      </Card>

      <Card title="Location">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Location" htmlFor="locationId" required error={fe.locationId} className="sm:col-span-2">
            <select id="locationId" name="locationId" defaultValue={v("locationId")} className={inputClass} aria-invalid={Boolean(fe.locationId)}>
              <option value="">Choose…</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id} disabled={!l.selectable}>
                  {"\u00A0\u00A0".repeat(l.depth)}
                  {l.label}
                </option>
              ))}
            </select>
          </Field>
          <TextInput name="locationDetail" label="Exact location" defaultValue={v("locationDetail")} state={state} hint="e.g. above ceiling grid C4" />
          <TextInput name="gpsLat" label="GPS latitude" defaultValue={v("gpsLat")} state={state} inputMode="decimal" />
          <TextInput name="gpsLng" label="GPS longitude" defaultValue={v("gpsLng")} state={state} inputMode="decimal" />
        </div>
      </Card>

      <Card title="Technical specifications">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(
            [
              ["manufacturer", "Manufacturer"],
              ["brand", "Brand"],
              ["modelNumber", "Model number"],
              ["serialNumber", "Serial number"],
              ["capacity", "Capacity"],
              ["rating", "Rating"],
              ["powerSupply", "Power supply"],
              ["meterType", "Meter type"],
            ] as const
          ).map(([k, l]) => (
            <TextInput key={k} name={k} label={l} defaultValue={v(k)} state={state} />
          ))}
          {applicable.map((f) => {
            const name = `cf.${f.key}`;
            const err = fe[name];
            const label = `${f.label}${f.unit ? ` (${f.unit})` : ""}`;
            return f.fieldType === "select" ? (
              <SelectInput key={f.id} name={name} label={label} required={f.required} defaultValue={str(cf[f.key])} options={(f.options ?? []).map((o) => [o, o])} placeholder="Choose…" state={state} />
            ) : f.fieldType === "boolean" ? (
              <SelectInput key={f.id} name={name} label={label} required={f.required} defaultValue={cf[f.key] === true ? "yes" : cf[f.key] === false ? "no" : ""} options={[["yes", "Yes"], ["no", "No"]]} placeholder="—" state={state} />
            ) : (
              <Field key={f.id} label={label} htmlFor={name} required={f.required} error={err}>
                <input id={name} name={name} type={f.fieldType === "date" ? "date" : "text"} inputMode={f.fieldType === "number" ? "decimal" : undefined} defaultValue={str(cf[f.key])} className={inputClass} aria-invalid={Boolean(err)} />
              </Field>
            );
          })}
          {(
            [
              ["technicalSpecs", "Technical specifications"],
              ["installationDetails", "Installation details"],
              ["operatingParameters", "Operating parameters"],
            ] as const
          ).map(([k, l]) => (
            <Field key={k} label={l} htmlFor={k}>
              <textarea id={k} name={k} rows={2} defaultValue={v(k)} className={inputClass} />
            </Field>
          ))}
        </div>
        {cat && !applicable.length && <p className="mt-3 text-xs text-muted">No category-specific fields are configured for this classification.</p>}
      </Card>

      <Card title="Dates and useful life">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              ["acquisitionDate", "Acquisition date"],
              ["installationDate", "Installation date"],
              ["commissioningDate", "Commissioning date"],
              ["inServiceDate", "In-service date"],
              ["warrantyStartDate", "Warranty start"],
              ["warrantyExpiryDate", "Warranty expiry"],
              ["expectedReplacementDate", "Expected replacement (override)"],
              ["decommissioningDate", "Decommissioning date"],
              ["disposalDate", "Disposal date"],
            ] as const
          ).map(([k, l]) => (
            <TextInput key={k} name={k} label={l} type="date" defaultValue={v(k)} state={state} />
          ))}
          <TextInput name="usefulLifeYears" label="Expected useful life (years)" defaultValue={v("usefulLifeYears")} state={state} inputMode="decimal" hint={defaultLife ? `Blank = category default (${defaultLife} y)` : undefined} />
          <SelectInput name="environment" label="Operating environment" defaultValue={v("environment") || "indoor"} options={opts(ENVIRONMENT)} state={state} hint="Plant rooms and roofs wear equipment faster" />
        </div>
        <p className="mt-3 text-xs text-muted">Age is calculated from commissioning, then in-service, then installation date. Leave the replacement override blank to calculate it from useful life. Once the asset has warranty records, warranty dates follow the Warranty tab.</p>
      </Card>

      <Card title="Maintenance">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <SelectInput
            name="maintenanceStrategy"
            label="Maintenance strategy"
            defaultValue={v("maintenanceStrategy") || (nonMaint ? "none" : "ppm")}
            options={opts(MAINTENANCE_STRATEGY).filter(([k]) => !nonMaint || ["none", "run_to_failure"].includes(k))}
            state={state}
            key={`strategy-${nonMaint}`}
          />
          <Field label="PPM required" htmlFor="ppmRequired" error={fe.ppmRequired} hint={nonMaint ? "Not available for non-maintainable assets" : undefined}>
            <label className="flex h-[34px] items-center gap-2 text-sm">
              <input id="ppmRequired" type="checkbox" name="ppmRequired" defaultChecked={!nonMaint && Boolean(initial.ppmRequired ?? true)} disabled={nonMaint} key={`ppm-${nonMaint}`} /> Yes
            </label>
          </Field>
          <SelectInput name="maintenanceFrequency" label="Maintenance frequency" defaultValue={v("maintenanceFrequency")} options={MAINTENANCE_FREQUENCY.map((f) => [f, f])} placeholder="—" state={state} />
          <TextInput name="maintenanceResponsibility" label="Maintenance responsibility" defaultValue={v("maintenanceResponsibility")} state={state} />
          <TextInput name="maintenanceContractor" label="Maintenance contractor" defaultValue={v("maintenanceContractor")} state={state} />
          <TextInput name="serviceContractRef" label="Service contract ref" defaultValue={v("serviceContractRef")} state={state} />
        </div>
      </Card>

      <Card title="Procurement and ownership">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <TextInput name="supplier" label="Supplier" defaultValue={v("supplier")} state={state} />
          <TextInput name="purchaseOrderNo" label="Purchase order no." defaultValue={v("purchaseOrderNo")} state={state} />
          <TextInput name="procurementDate" label="Procurement date" type="date" defaultValue={v("procurementDate")} state={state} />
          <TextInput name="currency" label="Currency" defaultValue={v("currency") || "AED"} state={state} />
          <TextInput name="purchaseCost" label="Purchase cost" defaultValue={v("purchaseCost")} state={state} inputMode="decimal" />
          <TextInput name="installationCost" label="Installation cost" defaultValue={v("installationCost")} state={state} inputMode="decimal" />
          <TextInput name="commissioningCost" label="Commissioning cost" defaultValue={v("commissioningCost")} state={state} inputMode="decimal" />
          <TextInput name="replacementCost" label="Replacement cost (today)" defaultValue={v("replacementCost")} state={state} inputMode="decimal" hint="Used for repair-vs-replace and the capex horizon" />
          <SelectInput name="ownership" label="Ownership" defaultValue={v("ownership")} options={opts(OWNERSHIP)} placeholder="—" state={state} />
          <TextInput name="responsibleDepartment" label="Responsible department" defaultValue={v("responsibleDepartment")} state={state} />
          <TextInput name="responsibleTeam" label="Responsible team" defaultValue={v("responsibleTeam")} state={state} />
          <TextInput name="assignedContractor" label="Assigned contractor" defaultValue={v("assignedContractor")} state={state} />
        </div>
      </Card>

      <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t border-line bg-white/95 px-4 py-3 backdrop-blur md:-mx-6 md:px-6">
        <Link href={cancelHref} className={btnClass("secondary")}>Cancel</Link>
        <Submit>{mode === "create" ? "Create asset" : "Save changes"}</Submit>
      </div>
    </form>
  );
}
