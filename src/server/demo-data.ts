import { eq } from "drizzle-orm";
import { assets, locationLevels } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { loadActor } from "./actor";
import { createNode } from "./services/locations";
import { saveCategory, saveDiscipline, saveField } from "./services/categories";
import { createAsset } from "./services/assets";
import { saveContractor } from "./services/contractors";
import { saveSparePart } from "./services/stock";
import { createSchedule } from "./services/ppm";
import { addDays, todayIso } from "@/lib/dates";

/**
 * A small, obviously fictitious dataset ("DEMO" codes) so a new install can be explored.
 * Only loaded when SEED_DEMO_DATA=true and the register is empty.
 */
export async function loadDemoData(db: DbOrTx, adminUserId: string) {
  const actor = await loadActor(db, adminUserId);
  if (!actor) throw new Error("Admin user not active");
  const [existing] = await db.select({ id: assets.id }).from(assets).where(eq(assets.orgId, actor.orgId)).limit(1);
  if (existing) return false;
  const levels = await db.select().from(locationLevels).where(eq(locationLevels.orgId, actor.orgId)).orderBy(locationLevels.depth);
  const L = (depth: number) => levels.find((l) => l.depth === depth)!.id;
  const node = (parentId: string | null, depth: number, code: string, name: string) => createNode(db, actor, { parentId, levelId: L(depth), code, name });

  const client = await node(null, 1, "DEMO-CL", "Demo Client (sample data)");
  const project = await node(client.id, 2, "DEMO-FM", "Demo FM Contract");
  const siteA = await node(project.id, 3, "DEMO-TWR", "Demo Tower");
  const siteB = await node(project.id, 3, "DEMO-VIL", "Demo Villa Compound");
  const bA = await node(siteA.id, 4, "B1", "Main Building");
  const roof = await node(bA.id, 5, "RF", "Roof");
  const gf = await node(bA.id, 5, "GF", "Ground Floor");
  const l03 = await node(bA.id, 5, "L03", "Level 3");
  const plant = await node(gf.id, 7, "GF-PR", "Plant Room");
  const lobby = await node(gf.id, 7, "GF-LOB", "Main Lobby");
  const office = await node(l03.id, 7, "L03-OFF1", "Office 301");
  const bB = await node(siteB.id, 4, "V01", "Villa 01");
  const vgf = await node(bB.id, 5, "GF", "Ground Floor");

  const mep = await saveDiscipline(db, actor, null, { code: "HVAC", name: "HVAC" });
  const elec = await saveDiscipline(db, actor, null, { code: "ELEC", name: "Electrical" });
  const fls = await saveDiscipline(db, actor, null, { code: "FLS", name: "Fire & Life Safety" });
  const civ = await saveDiscipline(db, actor, null, { code: "CIVIL", name: "Civil & Soft Furnishing" });
  const cat = (code: string, name: string, parentId: string | null, disciplineId: string | null, life: number | null) =>
    saveCategory(db, actor, null, { code, name, parentId, disciplineId, defaultUsefulLifeYears: life, active: true });
  const hvac = await cat("HVAC", "HVAC", null, mep.id, 20);
  const chillers = await cat("HVAC-CH", "Chillers", hvac.id, mep.id, 20);
  const airCooled = await cat("HVAC-CH-AC", "Air-cooled screw chiller", chillers.id, mep.id, 20);
  const ahu = await cat("HVAC-AHU", "Air handling units", hvac.id, mep.id, 20);
  const fcu = await cat("HVAC-FCU", "Fan coil units", hvac.id, mep.id, 15);
  const el = await cat("ELEC", "Electrical", null, elec.id, 25);
  const db_ = await cat("ELEC-DB", "Distribution boards", el.id, elec.id, 25);
  const gen = await cat("ELEC-GEN", "Generators", el.id, elec.id, 25);
  const fire = await cat("FIRE", "Fire protection", null, fls.id, 20);
  const pump = await cat("FIRE-PMP", "Fire pumps", fire.id, fls.id, 20);
  const ext = await cat("FIRE-EXT", "Fire extinguishers", fire.id, fls.id, 10);
  const ff = await cat("FF", "Furniture & fittings", null, civ.id, 10);
  const desks = await cat("FF-DESK", "Desks and workstations", ff.id, civ.id, 10);

  await saveField(db, actor, chillers.id, null, { key: "cooling_capacity_tr", label: "Cooling capacity", fieldType: "number", unit: "TR", required: true, sortOrder: 1 });
  await saveField(db, actor, chillers.id, null, { key: "refrigerant", label: "Refrigerant", fieldType: "select", options: ["R134a", "R410A", "R513A", "R1234ze"], sortOrder: 2 });
  await saveField(db, actor, gen.id, null, { key: "rating_kva", label: "Rating", fieldType: "number", unit: "kVA", sortOrder: 1 });

  const base = { maintenanceClass: "maintainable", maintenanceStrategy: "ppm", ppmRequired: true, currency: "AED" } as const;
  const list: Record<string, unknown>[] = [
    { ...base, name: "Chiller 1", categoryId: hvac.id, subcategoryId: chillers.id, typeId: airCooled.id, locationId: roof.id, manufacturer: "Demo Chillers Co", modelNumber: "DC-400", serialNumber: "DEMO-CH-0001", commissioningDate: "2012-05-01", criticality: "critical", condition: "fair", maintenanceFrequency: "Quarterly", isCriticalEquipment: true, purchaseCost: 850000, customFields: { cooling_capacity_tr: 400, refrigerant: "R134a" } },
    { ...base, name: "Chiller 2", categoryId: hvac.id, subcategoryId: chillers.id, typeId: airCooled.id, locationId: roof.id, manufacturer: "Demo Chillers Co", modelNumber: "DC-400", serialNumber: "DEMO-CH-0002", commissioningDate: "2012-05-01", criticality: "critical", condition: "poor", maintenanceFrequency: "Quarterly", isCriticalEquipment: true, purchaseCost: 850000, customFields: { cooling_capacity_tr: 400, refrigerant: "R134a" } },
    { ...base, name: "AHU-GF-01", categoryId: hvac.id, subcategoryId: ahu.id, locationId: plant.id, manufacturer: "Demo Air", serialNumber: "DEMO-AHU-01", installationDate: "2015-03-10", purchaseCost: 120000, criticality: "high", condition: "good", maintenanceFrequency: "Monthly" },
    { ...base, name: "FCU L03-01", categoryId: hvac.id, subcategoryId: fcu.id, locationId: office.id, manufacturer: "Demo Air", serialNumber: "DEMO-FCU-301", commissioningDate: "2016-01-15", criticality: "medium", condition: "good", maintenanceFrequency: "Quarterly" },
    { ...base, name: "Main LV distribution board", categoryId: el.id, subcategoryId: db_.id, locationId: plant.id, manufacturer: "Demo Switchgear", serialNumber: "DEMO-MDB-01", commissioningDate: "2012-04-01", criticality: "critical", condition: "good", maintenanceFrequency: "Half-yearly", isCriticalEquipment: true },
    { ...base, name: "Standby generator", categoryId: el.id, subcategoryId: gen.id, locationId: plant.id, manufacturer: "Demo Power", serialNumber: "DEMO-GEN-01", commissioningDate: "2012-04-20", purchaseCost: 420000, replacementCost: 560000, criticality: "critical", condition: "fair", maintenanceStrategy: "statutory", maintenanceFrequency: "Monthly", customFields: { rating_kva: 1000 }, warrantyStartDate: "2012-04-20", warrantyExpiryDate: "2014-04-19" },
    { ...base, name: "Fire pump set (duty)", categoryId: fire.id, subcategoryId: pump.id, locationId: plant.id, manufacturer: "Demo Pumps", serialNumber: "DEMO-FP-01", commissioningDate: "2012-03-01", purchaseCost: 180000, criticality: "critical", condition: "good", maintenanceStrategy: "statutory", maintenanceFrequency: "Monthly" },
    { ...base, name: "Fire extinguisher CO2 5kg – Lobby", categoryId: fire.id, subcategoryId: ext.id, locationId: lobby.id, manufacturer: "Demo Safety", serialNumber: "DEMO-EXT-0101", installationDate: "2022-06-01", criticality: "high", condition: "excellent", maintenanceStrategy: "statutory", maintenanceFrequency: "Yearly", warrantyStartDate: "2022-06-01", warrantyExpiryDate: "2027-02-28" },
    { maintenanceClass: "non_maintainable", maintenanceStrategy: "none", name: "Reception desk", categoryId: ff.id, subcategoryId: desks.id, locationId: lobby.id, installationDate: "2019-09-01", criticality: "low", condition: "good" },
    { maintenanceClass: "non_maintainable", maintenanceStrategy: "none", name: "Workstation cluster L03 (8 seats)", categoryId: ff.id, subcategoryId: desks.id, locationId: office.id, criticality: "low", condition: "not_assessed" },
    { ...base, name: "Villa 01 split AC – living room", categoryId: hvac.id, locationId: vgf.id, manufacturer: "Demo Air", serialNumber: "DEMO-SPLIT-V01", inServiceDate: "2018-07-01", usefulLifeYears: 12, purchaseCost: 4500, replacementCost: 5200, criticality: "medium", condition: "fair", maintenanceFrequency: "Quarterly" },
  ];
  const made: Record<string, string> = {};
  for (const a of list) made[a.name as string] = (await createAsset(db, actor, a, { source: "demo data" })).id;

  // Contractors: one limited to the villa compound, one covering every site.
  const cooling = await saveContractor(db, actor, null, { code: "DEMO-COOL", name: "Demo Cooling Services (sample)", trades: "HVAC", contactName: "Demo Supervisor", locationIds: [siteB.id] });
  await saveContractor(db, actor, null, { code: "DEMO-FIRE", name: "Demo Fire Contracting (sample)", trades: "Fire & life safety", locationIds: [] });

  // Two PPM schedules so the PPM screen and work orders are not empty.
  const today = todayIso();
  await createSchedule(db, actor, made["AHU-GF-01"], { title: "Monthly AHU service", workType: "preventive", frequency: "Monthly", nextDueOn: addDays(today, 5), leadDays: 7, tasks: "Check belts and bearings\nClean or replace filters\nCheck drain pan and condensate line\nRecord supply and return temperatures" });
  await createSchedule(db, actor, made["Villa 01 split AC – living room"], { title: "Quarterly split AC service", workType: "preventive", frequency: "Quarterly", nextDueOn: addDays(today, 40), leadDays: 7, contractorId: cooling.id, tasks: "Clean filters and coil\nCheck refrigerant pressures\nClean drain line" });

  // A small store in the plant room and a central one. One part is below its minimum.
  const spare = (code: string, name: string, unit: string, categoryId: string, minLevel: number, opening: number, locationId: string | null, shelf: string) =>
    saveSparePart(db, actor, null, { code, name, unit, categoryId, minLevel, opening, locationId, shelf });
  await spare("DEMO-BELT-B52", "V-belt B52 (sample)", "pcs", ahu.id, 4, 6, plant.id, "A1");
  await spare("DEMO-FLT-G4", "Panel filter G4 592 x 592 (sample)", "pcs", ahu.id, 12, 8, plant.id, "A2");
  await spare("DEMO-OIL-RL68", "Compressor oil (sample)", "litre", chillers.id, 20, 40, null, "C3");
  await spare("DEMO-BAT-12V", "Generator starting battery 12 V (sample)", "pcs", gen.id, 2, 2, null, "D1");
  return true;
}
