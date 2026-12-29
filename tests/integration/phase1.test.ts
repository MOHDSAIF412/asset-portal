import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, closeDb } from "@/server/db";
import { assets, auditLogs, lifecycleEvents, sessions, users, organizations, locationLevels } from "@/db/schema";
import { authenticate, validateSession, MAX_FAILED_LOGINS } from "@/server/auth/core";
import { type Actor, loadActor } from "@/server/actor";
import { createAsset, updateAsset, archiveAsset, restoreAsset, listAssets, getAssetProfile, addLifecycleEvent, approveLifecycleEvent } from "@/server/services/assets";
import { createNode, updateNode, listNodes, addLevel, updateLevel } from "@/server/services/locations";
import { saveField, saveCategory } from "@/server/services/categories";
import { inviteUser, completeTokenPassword, setUserActive, saveRole, deleteRole, listRoles, listUsers, updateUser, adminIssueReset } from "@/server/services/users";
import { previewImport, commitImport, exportAssets, errorReportCsv } from "@/server/services/import-export";
import { registerSummary } from "@/server/services/dashboard";
import { toAppError } from "@/server/errors";
import { resetDatabase, makeUser, actorFor, buildFixture, baseAsset, PASSWORD } from "./helpers";

let orgId: string;
let admin: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    const a = toAppError(e);
    return a.code === "internal" ? (e as Error).message : a.code;
  }
};

beforeAll(async () => {
  const org = await resetDatabase();
  orgId = org.id;
  const a = await makeUser(orgId, "super_admin", { allLocations: true });
  admin = await actorFor(a.id);
  f = await buildFixture(orgId, admin);
});
afterAll(closeDb);

describe("A1 schema and bootstrap", () => {
  it("creates the default 7-level hierarchy and 10 system roles", async () => {
    const levels = await db.select().from(locationLevels).where(eq(locationLevels.orgId, orgId));
    expect(levels.map((l) => l.name)).toEqual(["Client", "Contract / Project", "Property / Site", "Building", "Floor", "Zone / Area", "Room / Location"]);
    expect((await listRoles(db, admin)).filter((r) => r.isSystem)).toHaveLength(10);
  });
});

describe("A2 authentication", () => {
  it("logs in by User ID, employee ID or email, case-insensitively", async () => {
    const u = await makeUser(orgId, "engineer", { employeeId: "EMP-1001", email: "Eng@Example.com", allLocations: true });
    for (const id of [u.userCode.toUpperCase(), "emp-1001", "eng@example.com"]) {
      const r = await authenticate(db, { identifier: id, password: PASSWORD });
      expect(r.ok).toBe(true);
    }
  });
  it("rejects a wrong password and unknown users with the same answer", async () => {
    const u = await makeUser(orgId, "engineer");
    expect(await authenticate(db, { identifier: u.userCode, password: "nope-nope-1" })).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticate(db, { identifier: "nobody", password: "nope-nope-1" })).toEqual({ ok: false, reason: "invalid" });
  });
  it(`locks the account after ${MAX_FAILED_LOGINS} failures, even for the right password`, async () => {
    const u = await makeUser(orgId, "engineer");
    for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) expect((await authenticate(db, { identifier: u.userCode, password: "bad-pass-123" })).ok).toBe(false);
    const fifth = await authenticate(db, { identifier: u.userCode, password: "bad-pass-123" });
    expect(fifth).toMatchObject({ ok: false, reason: "locked" });
    expect(await authenticate(db, { identifier: u.userCode, password: PASSWORD })).toMatchObject({ ok: false, reason: "locked" });
    // After the lockout window the right password works again.
    const later = new Date(Date.now() + 16 * 60000);
    expect((await authenticate(db, { identifier: u.userCode, password: PASSWORD }, later)).ok).toBe(true);
  });
  it("deactivation blocks login and kills existing sessions", async () => {
    const u = await makeUser(orgId, "technician");
    const r = await authenticate(db, { identifier: u.userCode, password: PASSWORD });
    if (!r.ok || r.mfa) throw new Error("login failed");
    expect(await validateSession(db, r.token)).not.toBeNull();
    await setUserActive(db, admin, u.id, false);
    expect(await validateSession(db, r.token)).toBeNull();
    expect(await authenticate(db, { identifier: u.userCode, password: PASSWORD })).toMatchObject({ ok: false, reason: "inactive" });
  });
  it("stores only a hash of the session token", async () => {
    const u = await makeUser(orgId, "technician");
    const r = await authenticate(db, { identifier: u.userCode, password: PASSWORD });
    if (!r.ok || r.mfa) throw new Error();
    const rows = await db.select().from(sessions).where(eq(sessions.userId, u.id));
    expect(rows[0].id).not.toBe(r.token);
    expect(rows[0].id).toHaveLength(64);
  });
  it("invitation link activates the account once; password rules apply", async () => {
    const roles = await listRoles(db, admin);
    const tech = roles.find((r) => r.code === "technician")!;
    const { user, token } = await inviteUser(db, admin, { userCode: "Tech.New", fullName: "New Tech", roleIds: [tech.id], allLocations: false, locationIds: [f.siteA.id] });
    expect(user.status).toBe("invited");
    expect(user.userCode).toBe("tech.new");
    expect(await authenticate(db, { identifier: "tech.new", password: "whatever-1" })).toMatchObject({ ok: false });
    expect(await code(completeTokenPassword(db, token, "invite", "short"))).toBe("validation_error");
    await completeTokenPassword(db, token, "invite", "Brand-new-pass-1");
    expect((await authenticate(db, { identifier: "tech.new", password: "Brand-new-pass-1" })).ok).toBe(true);
    expect(await code(completeTokenPassword(db, token, "invite", "Another-pass-2"))).toBe("validation_error");
  });
  it("admin-issued reset signs the user out and lets them set a new password", async () => {
    const u = await makeUser(orgId, "technician");
    const r = await authenticate(db, { identifier: u.userCode, password: PASSWORD });
    if (!r.ok || r.mfa) throw new Error();
    const { token, purpose } = await adminIssueReset(db, admin, u.id);
    expect(purpose).toBe("reset");
    expect(await validateSession(db, r.token)).toBeNull();
    await completeTokenPassword(db, token, "reset", "Reset-pass-123");
    expect((await authenticate(db, { identifier: u.userCode, password: "Reset-pass-123" })).ok).toBe(true);
  });
});

describe("A3 server-side permissions and location scope", () => {
  it("auditor can view but cannot create, edit or archive", async () => {
    const aud = await actorFor((await makeUser(orgId, "auditor")).id);
    expect(await code(listAssets(db, aud))).toBe("ok");
    expect(await code(createAsset(db, aud, baseAsset(f)))).toBe("forbidden");
    const a = await createAsset(db, admin, baseAsset(f, { name: "Perm test" }));
    expect(await code(updateAsset(db, aud, a.id, baseAsset(f)))).toBe("forbidden");
    expect(await code(archiveAsset(db, aud, a.id, "testing archive"))).toBe("forbidden");
  });
  it("a user scoped to Site A cannot see, open, edit or export Site B assets", async () => {
    const inA = await createAsset(db, admin, baseAsset(f, { name: "Scoped A", serialNumber: "SC-A" }));
    const inB = await createAsset(db, admin, baseAsset(f, { name: "Scoped B", locationId: f.roomB.id, serialNumber: "SC-B" }));
    const fm = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteA.id] })).id);
    const list = await listAssets(db, fm, { pageSize: 200 });
    expect(list.rows.some((r) => r.id === inA.id)).toBe(true);
    expect(list.rows.some((r) => r.id === inB.id)).toBe(false);
    expect(await code(getAssetProfile(db, fm, inB.id))).toBe("not_found");
    expect(await code(updateAsset(db, fm, inB.id, baseAsset(f, { locationId: f.roomB.id })))).toBe("not_found");
    expect(await code(createAsset(db, fm, baseAsset(f, { locationId: f.roomB.id })))).toBe("validation_error");
    const exp = await exportAssets(db, fm, {}, "csv");
    expect(exp.body.toString()).toContain("Scoped A");
    expect(exp.body.toString()).not.toContain("Scoped B");
    // Location tree shows Site B? No: only the scoped subtree plus ancestors.
    const nodes = await listNodes(db, fm);
    expect(nodes.some((n) => n.id === f.siteB.id)).toBe(false);
    expect(nodes.find((n) => n.id === f.project.id)?.inScope).toBe(false);
  });
  it("a scoped user with no scopes sees nothing", async () => {
    const u = await makeUser(orgId, "engineer", { allLocations: false });
    expect((await listAssets(db, await actorFor(u.id))).total).toBe(0);
  });
  it("cannot escalate privileges through roles or user edits", async () => {
    const fmUser = await makeUser(orgId, "org_admin", { allLocations: true });
    const oa = await actorFor(fmUser.id);
    const roles = await listRoles(db, admin);
    const superRole = roles.find((r) => r.code === "super_admin")!;
    // org_admin lacks settings:manage, so cannot give it out
    expect(await code(saveRole(db, oa, null, { name: "Sneaky", permissions: ["settings:manage"] }))).toBe("forbidden");
    expect(await code(saveRole(db, admin, superRole.id, { name: "Super admin lite", permissions: [] }))).toBe("forbidden");
    const t = await makeUser(orgId, "technician", { allLocations: true });
    expect(await code(updateUser(db, oa, t.id, { userCode: t.userCode, fullName: t.fullName, roleIds: [superRole.id], allLocations: true }))).toBe("forbidden");
    expect(await code(setUserActive(db, oa, oa.userId, false))).toBe("forbidden");
  });
  it("permission changes to a role take effect on the next request", async () => {
    const roles = await listRoles(db, admin);
    const custom = await saveRole(db, admin, null, { name: "Viewer plus", permissions: ["assets:view"] });
    const u = await makeUser(orgId, "auditor");
    await updateUser(db, admin, u.id, { userCode: u.userCode, fullName: u.fullName, roleIds: [custom.id], allLocations: true });
    expect(await code(createAsset(db, await actorFor(u.id), baseAsset(f, { name: "x" })))).toBe("forbidden");
    await saveRole(db, admin, custom.id, { name: "Viewer plus", permissions: ["assets:view", "assets:create"] });
    expect(await code(createAsset(db, await actorFor(u.id), baseAsset(f, { name: "Now allowed" })))).toBe("ok");
    expect(roles.length).toBeGreaterThan(0);
  });
});

describe("Managing roles", () => {
  it("deletes only custom roles that nobody has", async () => {
    const custom = await saveRole(db, admin, null, { name: "Short lived", permissions: ["assets:view", "settings:manage"] });
    const u = await makeUser(orgId, "auditor");
    const edit = (roleId: string) => updateUser(db, admin, u.id, { userCode: u.userCode, fullName: u.fullName, roleIds: [roleId], allLocations: false, locationIds: [f.siteA.id] });
    await edit(custom.id);
    const row = (await listUsers(db, admin)).find((x) => x.id === u.id)!;
    expect(row.roles).toEqual([{ id: custom.id, name: "Short lived" }]);
    expect(row.locations).toEqual(["Site A"]);
    expect(await code(deleteRole(db, admin, custom.id))).toBe("conflict");
    const auditor = (await listRoles(db, admin)).find((r) => r.code === "auditor")!;
    await edit(auditor.id);
    // org_admin lacks settings:manage, so can't delete a role that has it; an auditor can't delete at all
    expect(await code(deleteRole(db, await actorFor((await makeUser(orgId, "org_admin")).id), custom.id))).toBe("forbidden");
    expect(await code(deleteRole(db, await actorFor((await makeUser(orgId, "auditor")).id), custom.id))).toBe("forbidden");
    expect(await code(deleteRole(db, admin, auditor.id))).toBe("forbidden");
    expect(await code(deleteRole(db, admin, custom.id))).toBe("ok");
    expect((await listRoles(db, admin)).some((r) => r.id === custom.id)).toBe(false);
  });
  it("saving a role keeps the permissions that have no tick box", async () => {
    const role = (await listRoles(db, admin)).find((r) => r.code === "project_manager")!;
    expect(role.permissions).toContain("approvals:approve");
    await saveRole(db, admin, role.id, { name: role.name, permissions: ["assets:view"] });
    const after = (await listRoles(db, admin)).find((r) => r.id === role.id)!;
    expect(after.permissions).toContain("approvals:approve");
    expect(after.permissions).not.toContain("assets:export");
  });
});

describe("A4 configurable location hierarchy", () => {
  it("admins can rename and add levels without code changes", async () => {
    const levels = await db.select().from(locationLevels).where(eq(locationLevels.orgId, orgId)).orderBy(locationLevels.depth);
    const renamed = await updateLevel(db, admin, levels[5].id, { name: "Zone", allowAssets: true, active: true });
    expect(renamed.name).toBe("Zone");
    const added = await addLevel(db, admin, { name: "Cabinet / Bay", allowAssets: true, active: true });
    expect(added.depth).toBe(8);
  });
  it("enforces parent/child level order and sibling code uniqueness", async () => {
    const levels = await db.select().from(locationLevels).where(eq(locationLevels.orgId, orgId)).orderBy(locationLevels.depth);
    expect(await code(createNode(db, admin, { parentId: f.roomA.id, levelId: levels[3].id, code: "BAD", name: "Building under room" }))).toBe("validation_error");
    expect(await code(createNode(db, admin, { parentId: f.siteA.id, levelId: levels[6].id, code: "RA1", name: "Duplicate" }))).toBe("conflict");
    expect(await code(createNode(db, admin, { parentId: f.siteB.id, levelId: levels[6].id, code: "RA1", name: "Same code other parent" }))).toBe("ok");
  });
  it("won't place assets at levels that don't allow them, or deactivate occupied locations", async () => {
    expect(await code(createAsset(db, admin, baseAsset(f, { locationId: f.client.id })))).toBe("validation_error");
    expect(await code(updateNode(db, admin, f.roomA.id, { code: "RA1", name: "Room A1", active: false }))).toBe("conflict");
  });
});

describe("A5 asset master record", () => {
  it("generates sequential unique asset codes and defaults QR ref to the code", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "Seq 1" }));
    const b = await createAsset(db, admin, baseAsset(f, { name: "Seq 2" }));
    expect(a.assetCode).toMatch(/^TST-\d{6}$/);
    expect(Number(b.assetCode.slice(4))).toBe(Number(a.assetCode.slice(4)) + 1);
    expect(a.qrRef).toBe(a.assetCode);
  });
  it("concurrent creates never collide", async () => {
    const made = await Promise.all(Array.from({ length: 10 }, (_, i) => createAsset(db, admin, baseAsset(f, { name: `Par ${i}` }))));
    expect(new Set(made.map((m) => m.assetCode)).size).toBe(10);
  });
  it("keeps the five classifications in separate columns", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { operationalStatus: "standby", condition: "poor", criticality: "high", lifecycleStage: "refurbished" }));
    expect([a.maintenanceClass, a.operationalStatus, a.condition, a.criticality, a.lifecycleStage]).toEqual(["maintainable", "standby", "poor", "high", "refurbished"]);
  });
  it("defaults useful life from the most specific category", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "Life default" }));
    expect(a.usefulLifeYears).toBe(18);
  });
  it("the database itself refuses PPM on non-maintainable assets", async () => {
    const a = await createAsset(db, admin, { name: "Desk", categoryId: f.ff.id, locationId: f.roomA.id, maintenanceClass: "non_maintainable" });
    await expect(db.update(assets).set({ ppmRequired: true }).where(eq(assets.id, a.id))).rejects.toThrow();
    expect(await code(updateAsset(db, admin, a.id, { name: "Desk", categoryId: f.ff.id, locationId: f.roomA.id, maintenanceClass: "non_maintainable", ppmRequired: true, maintenanceFrequency: "Monthly" }))).toBe("validation_error");
  });
  it("validates category-specific fields", async () => {
    await saveField(db, admin, f.ahu.id, null, { key: "airflow_ls", label: "Airflow", fieldType: "number", unit: "l/s", required: true });
    expect(await code(createAsset(db, admin, baseAsset(f, { name: "No airflow" })))).toBe("validation_error");
    const ok = await createAsset(db, admin, baseAsset(f, { name: "With airflow", customFields: { airflow_ls: "2500" } }));
    expect(ok.customFields).toEqual({ airflow_ls: 2500 });
  });
  it("rejects a subcategory from another category", async () => {
    const other = await saveCategory(db, admin, null, { code: "FF-CH", name: "Chairs", parentId: f.ff.id, disciplineId: null, defaultUsefulLifeYears: null, active: true });
    expect(await code(createAsset(db, admin, baseAsset(f, { subcategoryId: other.id, customFields: { airflow_ls: 1 } })))).toBe("validation_error");
  });
  it("detects duplicates (manufacturer + serial, legacy ID, tag) and requires explicit confirmation", async () => {
    await createAsset(db, admin, baseAsset(f, { name: "Orig", manufacturer: "Acme", serialNumber: "DUP-1", customFields: { airflow_ls: 1 } }));
    expect(await code(createAsset(db, admin, baseAsset(f, { name: "Copy", manufacturer: "acme", serialNumber: "dup-1", customFields: { airflow_ls: 1 } })))).toBe("conflict");
    expect(await code(createAsset(db, admin, baseAsset(f, { name: "Copy", manufacturer: "acme", serialNumber: "dup-1", customFields: { airflow_ls: 1 } }), { allowDuplicates: true }))).toBe("ok");
  });
  it("optimistic locking stops silent overwrites", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "Lock", customFields: { airflow_ls: 1 } }));
    await updateAsset(db, admin, a.id, baseAsset(f, { name: "Lock v2", customFields: { airflow_ls: 1 } }), { expectedVersion: 1 });
    expect(await code(updateAsset(db, admin, a.id, baseAsset(f, { name: "Lock stale", customFields: { airflow_ls: 1 } }), { expectedVersion: 1 }))).toBe("conflict");
  });
  it("prevents parent loops", async () => {
    const p = await createAsset(db, admin, baseAsset(f, { name: "Parent", customFields: { airflow_ls: 1 } }));
    const c = await createAsset(db, admin, baseAsset(f, { name: "Child", parentAssetId: p.id, customFields: { airflow_ls: 1 } }));
    expect(await code(updateAsset(db, admin, p.id, baseAsset(f, { name: "Parent", parentAssetId: c.id, customFields: { airflow_ls: 1 } })))).toBe("validation_error");
    expect(await code(archiveAsset(db, admin, p.id, "has a child"))).toBe("conflict");
  });
  it("profile shows Unknown age when no dates, and computed replacement date when dates exist", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "No dates", customFields: { airflow_ls: 1 } }));
    expect((await getAssetProfile(db, admin, a.id)).derived.ageYears).toBeNull();
    const b = await createAsset(db, admin, baseAsset(f, { name: "Dated", commissioningDate: "2010-03-01", usefulLifeYears: 20, customFields: { airflow_ls: 1 } }));
    const p = await getAssetProfile(db, admin, b.id);
    expect(p.derived.replacement).toEqual({ date: "2030-03-01", source: "calculated" });
    expect(p.derived.ageBasis).toBe("commissioning");
  });
  it("archive and restore instead of delete; the database blocks hard deletes", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "To archive", customFields: { airflow_ls: 1 } }));
    expect(await code(archiveAsset(db, admin, a.id, "x"))).toBe("validation_error");
    await archiveAsset(db, admin, a.id, "Duplicate record created in error");
    expect((await listAssets(db, admin, { q: "To archive" })).total).toBe(0);
    expect((await listAssets(db, admin, { q: "To archive", archived: "only" })).total).toBe(1);
    expect(await code(updateAsset(db, admin, a.id, baseAsset(f, { customFields: { airflow_ls: 1 } })))).toBe("conflict");
    await restoreAsset(db, admin, a.id);
    await expect(db.delete(assets).where(eq(assets.id, a.id))).rejects.toThrow();
  });
});

describe("A6 lifecycle timeline", () => {
  it("records creation, moves, ownership and status changes without overwriting history", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "Timeline", customFields: { airflow_ls: 1 } }));
    await updateAsset(db, admin, a.id, baseAsset(f, { name: "Timeline", locationId: f.roomA2.id, ownership: "client", operationalStatus: "under_repair", customFields: { airflow_ls: 1 } }));
    // Since Phase 4 an asset becomes disposed only through an approved disposal, never by editing it.
    expect(await code(updateAsset(db, admin, a.id, baseAsset(f, { name: "Timeline", locationId: f.roomA2.id, ownership: "client", operationalStatus: "disposed", disposalDate: "2026-12-01", customFields: { airflow_ls: 1 } })))).toBe("validation_error");
    const ev = await db.select().from(lifecycleEvents).where(eq(lifecycleEvents.assetId, a.id));
    const types = ev.map((e) => e.eventType).sort();
    expect(types).toEqual(["created", "location_changed", "ownership_changed", "status_changed"].sort());
    expect(ev.find((e) => e.eventType === "location_changed")!.description).toContain("Room A1");
  });
  it("events cannot be edited or deleted, even directly in SQL", async () => {
    const [e] = await db.select().from(lifecycleEvents).limit(1);
    await expect(db.update(lifecycleEvents).set({ description: "tampered" }).where(eq(lifecycleEvents.id, e.id))).rejects.toThrow();
    await expect(db.delete(lifecycleEvents).where(eq(lifecycleEvents.id, e.id))).rejects.toThrow();
  });
  it("decommissioning events need approval by someone other than the recorder", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "Approve me", customFields: { airflow_ls: 1 } }));
    const fm = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteA.id] })).id);
    // "disposed" can no longer be recorded by hand (Phase 4: it comes from a completed disposal).
    expect(await code(addLifecycleEvent(db, fm, a.id, { eventType: "disposed", eventDate: "2026-12-10", description: "Sold for scrap" }))).toBe("validation_error");
    const ev = await addLifecycleEvent(db, fm, a.id, { eventType: "permanently_decommissioned", eventDate: "2026-12-10", description: "Taken out for good" });
    expect(ev.approvalRequired).toBe(true);
    expect(await code(approveLifecycleEvent(db, fm, ev.id))).toBe("forbidden");
    const ok = await approveLifecycleEvent(db, admin, ev.id);
    expect(ok.approvedBy).toBe(admin.userId);
    await expect(db.update(lifecycleEvents).set({ approvedAt: null }).where(eq(lifecycleEvents.id, ev.id))).rejects.toThrow();
    expect(await code(addLifecycleEvent(db, fm, a.id, { eventType: "note", eventDate: "2099-01-01", description: "future" }))).toBe("validation_error");
  });
});

describe("A6b events can set the operational status", () => {
  it("a breakdown takes the asset out of service and the repair puts it back, with audit", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "Lift with breakdown", customFields: { airflow_ls: 1 } }));
    const tech = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteA.id] })).id);
    const ev = await addLifecycleEvent(db, tech, a.id, { eventType: "breakdown_reported", eventDate: "2026-12-10", description: "Stuck at L7", setStatus: "out_of_service" });
    expect(ev.details).toEqual({ field: "operationalStatus", from: "in_service", to: "out_of_service" });
    let [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.operationalStatus).toBe("out_of_service");
    expect(row.version).toBe(2);
    await addLifecycleEvent(db, tech, a.id, { eventType: "repair_completed", eventDate: "2026-12-11", description: "Board replaced", setStatus: "in_service" });
    [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.operationalStatus).toBe("in_service");
    const logs = await db.select().from(auditLogs).where(eq(auditLogs.entityId, a.id));
    expect(logs.filter((l) => l.action === "asset.update").map((l) => l.changes)).toContainEqual({ operationalStatus: { from: "out_of_service", to: "in_service" } });
    // Disposal and decommissioning can't be set this way; they need the approved flow.
    expect(await code(addLifecycleEvent(db, tech, a.id, { eventType: "note", eventDate: "2026-12-11", description: "try", setStatus: "disposed" }))).toBe("validation_error");
    // A blank choice leaves the status alone.
    await addLifecycleEvent(db, tech, a.id, { eventType: "note", eventDate: "2026-12-11", description: "just a note", setStatus: "" });
    [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.version).toBe(3);
  });
});

describe("A7 audit log", () => {
  it("records who changed what, field by field, and is immutable", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "Audited", serialNumber: "AUD-1", customFields: { airflow_ls: 1 } }));
    await updateAsset(db, admin, a.id, baseAsset(f, { name: "Audited", serialNumber: "AUD-2", customFields: { airflow_ls: 1 } }));
    const logs = await db.select().from(auditLogs).where(eq(auditLogs.entityId, a.id));
    const upd = logs.find((l) => l.action === "asset.update")!;
    expect(upd.actorId).toBe(admin.userId);
    expect(upd.changes).toEqual({ serialNumber: { from: "AUD-1", to: "AUD-2" } });
    await expect(db.update(auditLogs).set({ summary: "x" }).where(eq(auditLogs.id, upd.id))).rejects.toThrow();
    await expect(db.delete(auditLogs).where(eq(auditLogs.id, upd.id))).rejects.toThrow();
  });
});

describe("A8 import with preview, errors, duplicates and re-import", () => {
  const header = "Asset Name,Category Code,Subcategory Code,Location Path,Maintenance Class,Maintenance Strategy,PPM Required,Maintenance Frequency,Manufacturer,Serial Number,Commissioning Date,Condition,cf:airflow_ls\n";
  it("previews without writing, reports row errors, commits only valid rows", async () => {
    const before = (await db.select({ n: sql<number>`count(*)::int` }).from(assets))[0].n;
    const csv =
      header +
      "Imported AHU 1,HVAC,HVAC-AHU,CL1/PRJ1/SITEA/RA1,Maintainable,PPM,Yes,Monthly,ImpCo,IMP-1,01/03/2015,Good,3000\n" +
      "Imported AHU 2,HVAC,HVAC-AHU,CL1/PRJ1/SITEA/RA1,Maintainable,PPM,Yes,Monthly,ImpCo,IMP-1,2015-03-01,Good,3000\n" + // duplicate within file
      "Bad row,NOPE,,CL1/PRJ1/NOWHERE,Sometimes,,,,,,31/02/2020,Shiny,\n" +
      "Desk,FF,,CL1/PRJ1/SITEA/RA1,Non-maintainable,PPM,Yes,Monthly,,,,,\n";
    const batch = await previewImport(db, admin, "assets.csv", Buffer.from(csv));
    expect((await db.select({ n: sql<number>`count(*)::int` }).from(assets))[0].n).toBe(before);
    expect(batch.totalRows).toBe(4);
    expect(batch.validRows).toBe(1);
    const bad = batch.rows.find((r) => r.row === 4)!;
    expect(bad.errors.join(" ")).toMatch(/Category Code "NOPE"/);
    expect(bad.errors.join(" ")).toMatch(/Location Path/);
    expect(bad.errors.join(" ")).toMatch(/Maintenance Class/);
    expect(bad.errors.join(" ")).toMatch(/not a date/);
    expect(batch.rows.find((r) => r.row === 3)!.errors.join(" ")).toMatch(/Same manufacturer and serial number as row 2/);
    expect(batch.rows.find((r) => r.row === 5)!.errors.join(" ")).toMatch(/Non-maintainable/);
    const report = errorReportCsv(batch);
    expect(report.split("\n")).toHaveLength(4);
    const done = await commitImport(db, admin, batch.id);
    expect(done.committedRows).toBe(1);
    const created = done.rows.find((r) => r.row === 2)!;
    const a = (await db.select().from(assets).where(eq(assets.id, created.assetId!)))[0];
    expect(a.commissioningDate).toBe("2015-03-01");
    expect(a.customFields).toEqual({ airflow_ls: 3000 });
    expect(await code(commitImport(db, admin, batch.id))).toBe("conflict");
    // Re-importing the same file now flags the duplicate against the register.
    const again = await previewImport(db, admin, "assets.csv", Buffer.from(header + "Imported AHU 1,HVAC,HVAC-AHU,CL1/PRJ1/SITEA/RA1,Maintainable,PPM,Yes,Monthly,ImpCo,IMP-1,01/03/2015,Good,3000\n"));
    expect(again.rows[0].errors.join(" ")).toMatch(/Possible duplicate of TST-/);
  });
  it("reports every problem in a row in one pass and suggests the right location code", async () => {
    const batch = await previewImport(
      db,
      admin,
      "one-pass.csv",
      Buffer.from(header + "No airflow,HVAC,HVAC-AHU,CL1/PRJ1/SITEA/RA9,Maintainable,PPM,Yes,Monthly,X,ONE-1,31/02/2020,Good,\n"),
    );
    const msg = batch.rows[0].errors.join(" | ");
    expect(msg).toMatch(/not a date/);
    expect(msg).toMatch(/cf:airflow_ls: .*required/);
    expect(msg).toMatch(/"CL1\/PRJ1\/SITEA" exists; the codes under it are: .*RA1/);
  });
  it("exported files round-trip: edit a cell and re-import to correct data", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "Round trip", serialNumber: "RT-1", customFields: { airflow_ls: 10 } }));
    const csv = (await exportAssets(db, admin, { q: "Round trip" }, "csv")).body.toString("utf8").replace(/^\uFEFF/, "");
    const corrected = csv.replace(",Good,", ",Fair,").replace("Not assessed", "Fair");
    const batch = await previewImport(db, admin, "fix.csv", Buffer.from(corrected));
    expect(batch.rows[0].errors).toEqual([]);
    await commitImport(db, admin, batch.id);
    const [after] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(after.condition).toBe("fair");
    expect(after.version).toBe(2);
    expect(after.assetCode).toBe(a.assetCode);
  });
  it("reads Excel files", async () => {
    const xlsx = (await exportAssets(db, admin, { q: "Round trip" }, "xlsx")).body;
    const batch = await previewImport(db, admin, "export.xlsx", xlsx);
    expect(batch.totalRows).toBe(1);
    expect(batch.rows[0].errors).toEqual([]);
  });
  it("export needs export permission", async () => {
    const eng = await actorFor((await makeUser(orgId, "engineer")).id);
    expect(await code(exportAssets(db, eng, {}, "csv"))).toBe("forbidden");
  });
});

describe("A9 dashboard figures come from real data", () => {
  it("counts match the register and respect scope", async () => {
    const s = await registerSummary(db, admin);
    const all = await listAssets(db, admin, { pageSize: 1 });
    expect(s.totals.total).toBe(all.total);
    expect((s.byClass.maintainable ?? 0) + (s.byClass.non_maintainable ?? 0)).toBe(all.total);
    const fm = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteB.id] })).id);
    const sb = await registerSummary(db, fm);
    expect(sb.totals.total).toBe((await listAssets(db, fm)).total);
    expect(sb.totals.total).toBeLessThan(s.totals.total);
  });
  it("every dashboard figure drills down to the same number of register rows", async () => {
    const s = await registerSummary(db, admin);
    const n = async (q: Record<string, string>) => (await listAssets(db, admin, q)).total;
    expect(await n({ missing: "dates" })).toBe(s.totals.noDates);
    expect(await n({ missing: "life" })).toBe(s.totals.noLife);
    expect(await n({ missing: "serial" })).toBe(s.totals.noSerial);
    expect(await n({ warranty: "expired" })).toBe(s.totals.warrantyExpired);
    expect(await n({ criticalEquipment: "yes" })).toBe(s.totals.criticalEquip);
    expect(await n({ operationalStatus: "in_service" })).toBe(s.byStatus.in_service ?? 0);
    for (const c of s.bySite) expect(await n({ locationId: c.locationId })).toBe(c.n);
  });
});

describe("misc integrity", () => {
  it("organisations table holds the next asset sequence", async () => {
    const [o] = await db.select().from(organizations).where(eq(organizations.id, orgId));
    expect(o.nextAssetSeq).toBeGreaterThan(10);
  });
  it("inactive users cannot be loaded as actors", async () => {
    const u = await makeUser(orgId, "engineer", { status: "inactive" });
    expect(await loadActor(db, u.id)).toBeNull();
    await db.update(users).set({ status: "active" }).where(eq(users.id, u.id));
    expect(await loadActor(db, u.id)).not.toBeNull();
  });
});
