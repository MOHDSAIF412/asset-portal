import ExcelJS from "exceljs";
import { and, asc, eq } from "drizzle-orm";
import { locationLevels } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, canSeePath } from "@/server/actor";
import { audit } from "@/server/audit";
import { invalid } from "@/server/errors";
import { codePaths, createNode } from "./locations";
import { parseSpreadsheet } from "./import-export";

/**
 * Bulk import of the location hierarchy from a sheet with one row per location path:
 * "<Level> Code" and "<Level> Name" columns for every level, left to right. Blank levels are skipped
 * (a room straight under a floor, with no zone). Existing locations are matched by code path and reused,
 * so the same file can be imported twice. All-or-nothing: if any row has an error nothing is created.
 */
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

async function activeLevels(db: DbOrTx, orgId: string) {
  return db.select().from(locationLevels).where(and(eq(locationLevels.orgId, orgId), eq(locationLevels.active, true))).orderBy(asc(locationLevels.depth));
}

export async function locationTemplate(db: DbOrTx, actor: Actor) {
  assertCan(actor, "locations:view");
  const levels = await activeLevels(db, actor.orgId);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Locations");
  ws.addRow(levels.flatMap((l) => [`${l.name} Code`, `${l.name} Name`])).font = { bold: true };
  const example = ["CL01", "Client name", "IFM26", "Contract name", "TWR", "Marina Tower", "T1", "Tower", "B1", "Basement 1", "", "", "B1-PR", "Pump room"];
  ws.addRow(levels.flatMap((_, i) => [example[i * 2] ?? "", example[i * 2 + 1] ?? ""]));
  ws.columns.forEach((c) => (c.width = 18));
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const notes = wb.addWorksheet("How to fill");
  for (const line of [
    "One row per location path. Repeat the parent codes on every row; existing locations are matched and reused.",
    "Leave a level blank to skip it (e.g. no Zone). Codes: letters, numbers, dot, dash or underscore; unique under the same parent.",
    "Delete the example row before importing. If any row has an error, nothing is created and every error is listed.",
  ])
    notes.addRow([line]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export type LocationImportResult = { created: number; existing: number; errors: { row: number; message: string }[] };

export async function importLocations(db: DbOrTx, actor: Actor, fileName: string, buf: Buffer, ip?: string | null): Promise<LocationImportResult> {
  assertCan(actor, "locations:create");
  const { rows } = await parseSpreadsheet(fileName, buf);
  if (!rows.length) throw invalid("The file has no data rows");
  if (rows.length > 10000) throw invalid("Import up to 10,000 rows at a time");
  const levels = await activeLevels(db, actor.orgId);
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const headerOf = (r: Record<string, string>, want: string) => Object.keys(r).find((k) => norm(k) === norm(want));
  const sample = rows[0];
  const cols = levels.map((l) => ({ level: l, code: headerOf(sample, `${l.name} Code`), name: headerOf(sample, `${l.name} Name`) }));
  if (!cols.some((c) => c.code)) throw invalid(`Header row not recognised. Download the template: it has "<Level> Code" and "<Level> Name" columns for ${levels.map((l) => l.name).join(", ")}.`);

  const existing = new Map([...(await codePaths(db, actor.orgId)).values()].map((n) => [n.codePath.toUpperCase(), n]));
  // Plan: unique new nodes in creation order (parents first, because rows are read left to right).
  const planned = new Map<string, { row: number; levelId: string; depth: number; levelName: string; code: string; name: string; parent: string | null }>();
  const errors: LocationImportResult["errors"] = [];
  let reused = 0;
  const seenExisting = new Set<string>();

  rows.forEach((r, i) => {
    const rowNo = i + 2;
    let parent: string | null = null;
    let parentDepth = 0;
    let any = false;
    for (const c of cols) {
      const code = (c.code ? (r[c.code] ?? "") : "").trim();
      const name = (c.name ? (r[c.name] ?? "") : "").trim();
      if (!code && !name) continue;
      any = true;
      if (!code) return void errors.push({ row: rowNo, message: `${c.level.name}: name "${name}" has no code` });
      if (!CODE_RE.test(code) || code.length > 40) return void errors.push({ row: rowNo, message: `${c.level.name}: code "${code}" may only use letters, numbers, dot, dash or underscore (max 40)` });
      if (parent === null && c.level.depth !== levels[0].depth) return void errors.push({ row: rowNo, message: `The first filled level must be ${levels[0].name}` });
      const path: string = parent ? `${parent}/${code.toUpperCase()}` : code.toUpperCase();
      if (existing.has(path)) {
        const n = existing.get(path)!;
        if (!canSeePath(actor, n.path)) return void errors.push({ row: rowNo, message: `${path} is outside your assigned sites` });
        if (!seenExisting.has(path)) {
          seenExisting.add(path);
          reused++;
        }
      } else if (planned.has(path)) {
        const p = planned.get(path)!;
        if (p.levelId !== c.level.id) return void errors.push({ row: rowNo, message: `${path} is a ${p.levelName} on row ${p.row} but a ${c.level.name} here` });
        if (name && p.name !== name) return void errors.push({ row: rowNo, message: `${path} is named "${p.name}" on row ${p.row} but "${name}" here` });
      } else {
        if (!name) return void errors.push({ row: rowNo, message: `${c.level.name} ${code}: a new location needs a name` });
        if (name.length > 200) return void errors.push({ row: rowNo, message: `${c.level.name} ${code}: name is too long` });
        if (!parent && !actor.allLocations) return void errors.push({ row: rowNo, message: "Only users with access to all locations can add top-level locations" });
        if (parent && existing.has(parent) && !canSeePath(actor, existing.get(parent)!.path)) return void errors.push({ row: rowNo, message: `${parent} is outside your assigned sites` });
        if (c.level.depth <= parentDepth) return void errors.push({ row: rowNo, message: `${c.level.name} cannot sit under a level at the same depth or deeper` });
        planned.set(path, { row: rowNo, levelId: c.level.id, depth: c.level.depth, levelName: c.level.name, code: code.toUpperCase(), name, parent });
      }
      parent = path;
      parentDepth = c.level.depth;
    }
    if (!any) errors.push({ row: rowNo, message: "Empty row" });
  });
  if (errors.length) return { created: 0, existing: reused, errors: errors.slice(0, 500) };

  const ids = new Map([...existing].map(([k, v]) => [k, v.id]));
  for (const [path, p] of planned) {
    // Recursive guard: every planned parent was planned on an earlier row or exists already.
    const parentId = p.parent ? ids.get(p.parent) : null;
    if (p.parent && !parentId) throw invalid(`Row ${p.row}: parent ${p.parent} not found`);
    const node = await createNode(db, actor, { parentId: parentId ?? null, levelId: p.levelId, code: p.code, name: p.name });
    ids.set(path, node.id);
  }
  await audit(db, actor, { action: "location.import", entityType: "location", summary: `Imported locations from ${fileName}: ${planned.size} created, ${reused} already existed`, ip });
  return { created: planned.size, existing: reused, errors: [] };
}
