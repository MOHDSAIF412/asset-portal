import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { assetCategories, categoryFields, disciplines } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan } from "@/server/actor";
import { audit } from "@/server/audit";
import { invalid, notFound } from "@/server/errors";
import { diffRecords } from "@/lib/diff";
import type { FieldDef } from "@/server/validation/asset";

const code = z
  .string()
  .trim()
  .min(1, "Code is required")
  .max(30)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "Use letters, numbers, dot, dash or underscore")
  .transform((s) => s.toUpperCase());

/* Disciplines ------------------------------------------------------ */

export async function listDisciplines(db: DbOrTx, actor: Actor) {
  assertCan(actor, "categories:view");
  return db.select().from(disciplines).where(eq(disciplines.orgId, actor.orgId)).orderBy(asc(disciplines.name));
}

const disciplineSchema = z.object({ code, name: z.string().trim().min(1).max(100), active: z.boolean().default(true) });

export async function saveDiscipline(db: DbOrTx, actor: Actor, id: string | null, input: unknown) {
  const data = disciplineSchema.parse(input);
  if (!id) {
    assertCan(actor, "categories:create");
    const [row] = await db.insert(disciplines).values({ ...data, orgId: actor.orgId }).returning();
    await audit(db, actor, { action: "discipline.create", entityType: "discipline", entityId: row.id, summary: `Added discipline ${row.code}` });
    return row;
  }
  assertCan(actor, "categories:edit");
  const [before] = await db.select().from(disciplines).where(and(eq(disciplines.id, id), eq(disciplines.orgId, actor.orgId)));
  if (!before) throw notFound();
  const [row] = await db.update(disciplines).set({ ...data, updatedAt: new Date() }).where(eq(disciplines.id, id)).returning();
  await audit(db, actor, { action: "discipline.update", entityType: "discipline", entityId: id, changes: diffRecords(before, row, ["updatedAt", "createdAt"]) });
  return row;
}

/* Categories → subcategories → types ------------------------------- */

export async function listCategories(db: DbOrTx, actor: Actor) {
  assertCan(actor, "categories:view");
  return db.select().from(assetCategories).where(eq(assetCategories.orgId, actor.orgId)).orderBy(asc(assetCategories.code));
}

const categorySchema = z.object({
  parentId: z.uuid().nullable(),
  code,
  name: z.string().trim().min(1, "Name is required").max(120),
  disciplineId: z.uuid().nullable(),
  defaultUsefulLifeYears: z.number().positive().max(200).nullable(),
  active: z.boolean().default(true),
});

const CHILD_LEVEL = { category: "subcategory", subcategory: "type" } as const;

export async function saveCategory(db: DbOrTx, actor: Actor, id: string | null, input: unknown) {
  const data = categorySchema.parse(input);
  if (!id) {
    assertCan(actor, "categories:create");
    let level: "category" | "subcategory" | "type" = "category";
    if (data.parentId) {
      const [parent] = await db.select().from(assetCategories).where(and(eq(assetCategories.id, data.parentId), eq(assetCategories.orgId, actor.orgId)));
      if (!parent) throw notFound("Parent category not found");
      if (parent.level === "type") throw invalid("Types cannot have children");
      level = CHILD_LEVEL[parent.level];
    }
    const [row] = await db.insert(assetCategories).values({ ...data, level, orgId: actor.orgId }).returning();
    await audit(db, actor, { action: "category.create", entityType: "category", entityId: row.id, summary: `Added ${level} ${row.code} – ${row.name}` });
    return row;
  }
  assertCan(actor, "categories:edit");
  const [before] = await db.select().from(assetCategories).where(and(eq(assetCategories.id, id), eq(assetCategories.orgId, actor.orgId)));
  if (!before) throw notFound();
  // Parent and level are fixed once created: moving categories would silently re-classify assets.
  const [row] = await db
    .update(assetCategories)
    .set({ code: data.code, name: data.name, disciplineId: data.disciplineId, defaultUsefulLifeYears: data.defaultUsefulLifeYears, active: data.active, updatedAt: new Date() })
    .where(eq(assetCategories.id, id))
    .returning();
  await audit(db, actor, { action: "category.update", entityType: "category", entityId: id, changes: diffRecords(before, row, ["updatedAt", "createdAt"]) });
  return row;
}

/* Custom fields ---------------------------------------------------- */

export async function listFields(db: DbOrTx, actor: Actor, categoryIds?: string[]) {
  assertCan(actor, "categories:view");
  const rows = await db
    .select({ f: categoryFields })
    .from(categoryFields)
    .innerJoin(assetCategories, eq(assetCategories.id, categoryFields.categoryId))
    .where(and(eq(assetCategories.orgId, actor.orgId), categoryIds?.length ? inArray(categoryFields.categoryId, categoryIds) : undefined))
    .orderBy(asc(categoryFields.sortOrder), asc(categoryFields.label));
  return rows.map((r) => r.f);
}

const fieldSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z][a-z0-9_]*$/, "Key: lower-case letters, numbers and underscores, starting with a letter"),
  label: z.string().trim().min(1).max(80),
  fieldType: z.enum(["text", "number", "date", "select", "boolean"]),
  unit: z.string().trim().max(20).nullish().transform((v) => v || null),
  options: z.array(z.string().trim().min(1)).nullish().transform((v) => (v?.length ? v : null)),
  required: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
  active: z.boolean().default(true),
});

export async function saveField(db: DbOrTx, actor: Actor, categoryId: string, id: string | null, input: unknown) {
  assertCan(actor, "categories:manage");
  const data = fieldSchema.parse(input);
  if (data.fieldType === "select" && !data.options) throw invalid("A list field needs at least one option");
  const [cat] = await db.select().from(assetCategories).where(and(eq(assetCategories.id, categoryId), eq(assetCategories.orgId, actor.orgId)));
  if (!cat) throw notFound("Category not found");
  if (!id) {
    const [row] = await db.insert(categoryFields).values({ ...data, categoryId }).returning();
    await audit(db, actor, { action: "category_field.create", entityType: "category", entityId: categoryId, summary: `Added field "${row.label}" to ${cat.code}` });
    return row;
  }
  const [before] = await db.select().from(categoryFields).where(and(eq(categoryFields.id, id), eq(categoryFields.categoryId, categoryId)));
  if (!before) throw notFound();
  const [row] = await db.update(categoryFields).set({ ...data, key: before.key, updatedAt: new Date() }).where(eq(categoryFields.id, id)).returning();
  await audit(db, actor, { action: "category_field.update", entityType: "category", entityId: categoryId, changes: diffRecords(before, row, ["updatedAt", "createdAt"]) });
  return row;
}

/**
 * Resolve and check the category/subcategory/type chosen for an asset, and return the custom
 * field definitions that apply (fields on any of the three levels).
 */
export async function resolveClassification(
  db: DbOrTx,
  orgId: string,
  sel: { categoryId: string; subcategoryId: string | null; typeId: string | null },
) {
  const ids = [sel.categoryId, sel.subcategoryId, sel.typeId].filter(Boolean) as string[];
  const rows = await db.select().from(assetCategories).where(and(eq(assetCategories.orgId, orgId), inArray(assetCategories.id, ids)));
  const by = new Map(rows.map((r) => [r.id, r]));
  const cat = by.get(sel.categoryId);
  const errors: Record<string, string[]> = {};
  if (!cat || cat.level !== "category") errors.categoryId = ["Choose a valid category"];
  else if (!cat.active) errors.categoryId = ["That category is inactive"];
  const sub = sel.subcategoryId ? by.get(sel.subcategoryId) : null;
  if (sel.subcategoryId && (!sub || sub.level !== "subcategory" || sub.parentId !== sel.categoryId || !sub.active))
    errors.subcategoryId = ["Subcategory does not belong to the chosen category"];
  const type = sel.typeId ? by.get(sel.typeId) : null;
  if (sel.typeId && (!type || type.level !== "type" || !type.active || type.parentId !== (sel.subcategoryId ?? "")))
    errors.typeId = ["Type does not belong to the chosen subcategory"];
  if (Object.keys(errors).length) throw invalid("Check the category selection", errors);

  const fieldRows = await db
    .select()
    .from(categoryFields)
    .where(and(inArray(categoryFields.categoryId, ids), eq(categoryFields.active, true)))
    .orderBy(asc(categoryFields.sortOrder));
  const fields: FieldDef[] = fieldRows.map((f) => ({ key: f.key, label: f.label, fieldType: f.fieldType, required: f.required, options: f.options ?? null }));
  const mostSpecific = type ?? sub ?? cat!;
  const defaultLife = type?.defaultUsefulLifeYears ?? sub?.defaultUsefulLifeYears ?? cat?.defaultUsefulLifeYears ?? null;
  const defaultDiscipline = type?.disciplineId ?? sub?.disciplineId ?? cat?.disciplineId ?? null;
  return { category: cat!, subcategory: sub ?? null, type: type ?? null, mostSpecific, fields, defaultLife, defaultDiscipline };
}
