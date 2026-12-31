/**
 * End-to-end smoke test through a real browser against a running server.
 *   BASE_URL=http://localhost:3100 ADMIN_PASSWORD=... CHROME_PATH=/usr/bin/google-chrome npm run test:smoke
 * Expects a freshly seeded database (SEED_DEMO_DATA=true) whose admin still has to change password.
 */
import { chromium, type Page } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import { SMTPServer } from "smtp-server";
import { stepAt, totpAt } from "../../src/lib/totp";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const ADMIN = process.env.ADMIN_USER ?? "admin";
const PW = process.env.ADMIN_PASSWORD ?? "";
const NEW_PW = "Smoke-test-pass-2026";
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/smoke-shots";
mkdirSync(SHOTS, { recursive: true });

let failures = 0;
const watched: Page[] = [];
const step = async (name: string, fn: () => Promise<void>) => {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    await Promise.all(watched.map((p, i) => p.screenshot({ path: `${SHOTS}/FAIL-${failures}-${i}.png`, fullPage: true }).catch(() => undefined)));
    console.log(`  ✗ ${name}\n      ${(e as Error).message.split("\n")[0]}`);
  }
};
const expectText = async (page: Page, text: string | RegExp) => {
  await page.getByText(text).filter({ visible: true }).first().waitFor({ timeout: 8000 });
};
// Phase 5 sinks: the server under test must run with SMTP_HOST=127.0.0.1 SMTP_PORT=$SMTP_SINK_PORT,
// WEBHOOK_ALLOW_HTTP=true, WEBHOOK_ALLOW_PRIVATE=true and an APP_SECRET.
const SMTP_SINK_PORT = Number(process.env.SMTP_SINK_PORT ?? 2525);
const HOOK_PORT = Number(process.env.HOOK_SINK_PORT ?? 3199);
const mails: string[] = [];
const hooks: { headers: Record<string, string | string[] | undefined>; body: string }[] = [];
const waitFor = async <T>(fn: () => T | undefined | null | false, ms = 40000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 500));
  }
};
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

async function login(page: Page, id: string, pw: string) {
  await page.goto(`${BASE}/login`);
  await page.fill("#identifier", id);
  await page.fill("#password", pw);
  await page.click("button[type=submit]");
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  watched.push(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  console.log("Authentication");
  await step("unauthenticated users are sent to sign-in", async () => {
    await page.goto(`${BASE}/assets`);
    await page.waitForURL(/\/login/);
    await shot(page, "01-login");
  });
  await step("wrong password is refused with a generic message", async () => {
    await login(page, ADMIN, "wrong-password-1");
    await expectText(page, "User ID or password is incorrect");
  });
  await step("a sign-in page left open during an update reloads itself", async () => {
    // An action id from another build, as an old page would send.
    await page.goto(`${BASE}/login`);
    await page.route("**/login", (r) => (r.request().method() === "POST" ? r.continue({ headers: { ...r.request().headers(), "next-action": `60${"0".repeat(40)}` } }) : r.continue()));
    await page.fill("#identifier", ADMIN);
    await page.fill("#password", PW);
    await page.click("button[type=submit]");
    await expectText(page, "The portal was updated");
    await page.unroute("**/login");
    await page.locator("#identifier").waitFor({ timeout: 8000 });
  });
  await step("seeded admin must change password at first sign-in", async () => {
    await login(page, ADMIN, PW);
    await page.waitForURL(/\/account\/password/);
    await expectText(page, "You must set a new password");
    await page.goto(`${BASE}/assets`);
    await page.waitForURL(/\/account\/password/);
    await page.fill("#current", PW);
    await page.fill("#password", NEW_PW);
    await page.fill("#confirm", NEW_PW);
    await page.click("button[type=submit]");
    await page.waitForURL(`${BASE}/?pw=1`);
  });

  console.log("Dashboard and register");
  await step("dashboard shows real counts from the demo register", async () => {
    await page.goto(BASE);
    await expectText(page, "Total assets");
    await expectText(page, "Operational status");
    await shot(page, "02-dashboard");
  });
  await step("register lists, searches and filters", async () => {
    await page.goto(`${BASE}/assets`);
    await expectText(page, "Chiller 1");
    await shot(page, "03-register");
    await page.goto(`${BASE}/assets?maintenanceClass=non_maintainable`);
    await expectText(page, "Reception desk");
    if (await page.getByText("Chiller 1").filter({ visible: true }).count()) throw new Error("filter did not apply");
    await page.goto(`${BASE}/assets?q=DEMO-GEN`);
    await expectText(page, "Standby generator");
  });
  await step("asset profile shows separate statuses, age and timeline", async () => {
    await page.goto(`${BASE}/assets?q=Chiller%201`);
    await page.getByRole("link", { name: "Chiller 1" }).first().click();
    await page.waitForURL(/\/assets\/[0-9a-f-]{36}$/);
    await expectText(page, "Maintenance class");
    await expectText(page, /\d+\.\d years/);
    await shot(page, "04-profile");
    await page.getByRole("link", { name: "Timeline", exact: true }).click();
    await expectText(page, "Asset created");
    await page.getByRole("link", { name: "Details" }).click();
    await expectText(page, "Cooling capacity");
  });

  await step("3D parts: draws the chiller, records a not usable part, and shows it as checked", async () => {
    await page.goto(`${BASE}/assets?q=Chiller%201`);
    await page.getByRole("link", { name: "Chiller 1" }).first().click();
    await page.waitForURL(/\/assets\/[0-9a-f-]{36}$/);
    await page.getByRole("link", { name: "See them in 3D" }).click();
    await page.waitForURL(/tab=parts/);
    await page.locator("section[aria-label^='3D drawing'] canvas").waitFor();
    const list = page.getByRole("complementary", { name: "Parts" });
    await list.getByRole("button", { name: /Expansion valves.*Past standard life/ }).waitFor();
    await list.getByRole("button", { name: /Compressors/ }).click();
    await list.getByRole("button", { name: "Record a check" }).click();
    await page.locator("dialog[open]").getByText("Not usable").click();
    await page.locator("dialog[open]").getByRole("button", { name: "Save" }).click();
    await expectText(page, "Say why it is not usable");
    await page.fill("#partNotes", "Seized on circuit B");
    await page.locator("dialog[open]").getByRole("button", { name: "Save" }).click();
    await expectText(page, "Checked by a person");
    await expectText(page, /not usable\. Seized on circuit B/);
    await page.getByRole("button", { name: "Play the tour" }).click();
    await expectText(page, "Compressors: not usable");
    await page.getByRole("button", { name: "Next part" }).click();
    await expectText(page, "Expansion valves: past standard life");
    await page.getByRole("button", { name: "Stop" }).click();
    await page.getByRole("button", { name: "Blueprint" }).click();
    await expectText(page, "Front, not to scale");
    await shot(page, "04b-parts");
  });

  await step("3D parts: opens a part, shows the spare for a piece inside it, and starts a job for that piece", async () => {
    const list = page.getByRole("complementary", { name: "Parts" });
    await list.getByRole("button", { name: /Compressors/ }).click();
    await list.getByRole("button", { name: /Oil charge/ }).click();
    await list.getByRole("link", { name: "Compressor oil (sample)" }).waitFor();
    await shot(page, "04b-parts-inside");
    await list.getByRole("link", { name: "Raise a job" }).click();
    await page.waitForURL(/\/work-orders\/new\?asset=.*part=compressor\.oil/);
    const title = await page.locator("#title").inputValue();
    if (!/^Compressors, oil charge/.test(title)) throw new Error(`job title "${title}"`);
  });

  let assetUrl = "";
  console.log("QR labels");
  await step("QR label: scanned signed out on a phone, signs in, lands on the asset and reports a fault", async () => {
    await page.goto(`${BASE}/assets?q=extinguisher`);
    await page.getByRole("link", { name: "QR labels" }).click();
    await page.getByRole("button", { name: "Print 1 label" }).waitFor();
    const code = (await page.getByRole("img", { name: /^QR code for/ }).getAttribute("aria-label"))!.replace("QR code for ", "");
    await shot(page, "04c-labels");
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const p = await phone.newPage();
    watched.push(p);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(`${BASE}/q/${code}`);
    await p.waitForURL(/\/login\?next=/);
    await p.fill("#identifier", ADMIN);
    await p.fill("#password", NEW_PW);
    await p.click("button[type=submit]");
    await p.waitForURL(`${BASE}/scan/${code}`);
    await p.getByRole("heading", { name: /^Fire extinguisher/ }).waitFor();
    await p.getByRole("button", { name: "Report fault" }).click();
    await expectText(p, "Say whether it still works");
    await p.fill("#title", "Pressure gauge in the red");
    await p.getByText("Yes, with a fault").click();
    await p.setInputFiles("#faultPhotos", { name: "gauge.png", mimeType: "image/png", buffer: await page.screenshot() });
    await p.getByRole("button", { name: "Report fault" }).click();
    await expectText(p, /Fault reported as WO-/);
    await expectText(p, "1 open job on this asset");
    await shot(p, "04d-scan-phone");
    await p.goto(`${BASE}/q/NO-SUCH-CODE`);
    await expectText(p, "This label doesn't open an asset for you");
    watched.splice(watched.indexOf(p), 1);
    await phone.close();
  });

  console.log("Create, edit, archive");
  await step("form blocks invalid input with field errors and keeps what was typed", async () => {
    await page.goto(`${BASE}/assets/new`);
    await page.fill("#serialNumber", "KEEP-ME-01");
    await page.click("button[type=submit]");
    await expectText(page, "Asset name is required");
    if ((await page.inputValue("#serialNumber")) !== "KEEP-ME-01") throw new Error("asset form lost what was typed");
  });
  await step("create a non-maintainable asset; PPM is disabled for it", async () => {
    await page.goto(`${BASE}/assets/new`);
    await page.fill("#name", "Smoke test sofa");
    const cat = page.locator("#categoryId");
    await cat.selectOption({ label: "Furniture & fittings (FF)" });
    await page.selectOption("#maintenanceClass", "non_maintainable");
    if (!(await page.locator("#ppmRequired").isDisabled())) throw new Error("PPM checkbox still enabled");
    await page.locator("#locationId").selectOption({ label: /GF-LOB/ as unknown as string }).catch(async () => {
      const v = await page.locator("#locationId option", { hasText: "GF-LOB" }).first().getAttribute("value");
      await page.selectOption("#locationId", v!);
    });
    await page.fill("#installationDate", "2020-01-15");
    await shot(page, "05-new-asset");
    await page.click("button[type=submit]");
    await page.waitForURL(/\/assets\/[0-9a-f-]{36}\?saved=1/);
    assetUrl = page.url().split("?")[0];
    await expectText(page, "Smoke test sofa");
    await expectText(page, "Non-maintainable");
  });
  await step("edit records a status change on the timeline and in the audit history", async () => {
    await page.goto(`${assetUrl}/edit`);
    await page.selectOption("#operationalStatus", "standby");
    await page.click("button[type=submit]");
    await page.waitForURL(/saved=1/);
    await page.goto(`${assetUrl}?tab=lifecycle`);
    await expectText(page, "Operational status changed from In service to Standby");
    await page.goto(`${assetUrl}?tab=history`);
    await expectText(page, "operationalStatus");
    await shot(page, "06-audit-history");
  });
  await step("duplicate serial is flagged and needs confirmation", async () => {
    await page.goto(`${BASE}/assets/new`);
    await page.fill("#name", "Copy of chiller");
    await page.locator("#categoryId").selectOption({ label: "HVAC (HVAC)" });
    const v = await page.locator("#locationId option", { hasText: "RF" }).first().getAttribute("value");
    await page.selectOption("#locationId", v!);
    await page.fill("#manufacturer", "Demo Chillers Co");
    await page.fill("#serialNumber", "DEMO-CH-0001");
    await page.selectOption("#maintenanceFrequency", "Monthly");
    await page.click("button[type=submit]");
    await expectText(page, /Possible duplicate of DEMO|Possible duplicate of AST/);
    await shot(page, "07-duplicate");
  });
  await step("archive needs a reason and keeps the record", async () => {
    await page.goto(assetUrl);
    await page.getByRole("button", { name: "Archive" }).click();
    await page.fill("#reason", "Entered for smoke test");
    await page.getByRole("button", { name: "Archive asset" }).click();
    await expectText(page, /Archived on/);
  });

  console.log("Import");
  await step("CSV import previews errors and imports valid rows", async () => {
    const csv = [
      "Asset Name,Category Code,Location Path,Maintenance Class,Maintenance Strategy,PPM Required,Maintenance Frequency,Serial Number,Commissioning Date",
      "Imported pump,FIRE,DEMO-CL/DEMO-FM/DEMO-TWR/B1/GF/GF-PR,Maintainable,PPM,Yes,Monthly,SMK-001,15/01/2019",
      "Broken row,NOPE,DEMO-CL/NOWHERE,Sometimes,,,,,",
    ].join("\n");
    const file = `${SHOTS}/import.csv`;
    writeFileSync(file, csv);
    await page.goto(`${BASE}/assets/import`);
    await page.setInputFiles("input[type=file]", file);
    await page.getByRole("button", { name: "Upload and preview" }).click();
    await page.waitForURL(/\/assets\/import\/[0-9a-f-]{36}/);
    await expectText(page, '2 rows · 1 valid · 1 with errors');
    await expectText(page, 'Category Code "NOPE" does not exist');
    await shot(page, "08-import-preview");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download error report" }).click()]);
    if (!(await dl.suggestedFilename()).endsWith(".csv")) throw new Error("no csv error report");
    await page.getByRole("button", { name: /Import 1 valid row/ }).click();
    await page.getByRole("button", { name: "Import now" }).click();
    await page.waitForURL(/done=1/);
    await expectText(page, "Imported 1 row(s)");
  });
  await step("export downloads an Excel file", async () => {
    await page.goto(`${BASE}/assets`);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export Excel" }).click()]);
    if (!(await dl.suggestedFilename()).endsWith(".xlsx")) throw new Error("not xlsx");
  });

  console.log("Users, roles, scope");
  let inviteLink = "";
  await step("invite a contractor limited to one site and get a one-time link", async () => {
    await page.goto(`${BASE}/admin/users/new`);
    await page.fill("#fullName", "Smoke Contractor");
    await page.fill("#userCode", "smoke.contractor");
    await page.fill("#employeeId", "CTR-77");
    await page.getByLabel(/^Contractor/).check();
    await page.selectOption("#contractorId", { label: "Demo Cooling Services (sample)" });
    const villa = page.locator("label", { hasText: "DEMO-VIL" }).locator("input");
    await villa.check();
    await shot(page, "09-invite");
    await page.getByRole("button", { name: /Create and get invitation link/ }).click();
    const input = page.locator("input[readonly]").first();
    await input.waitFor();
    inviteLink = await input.inputValue();
    if (!inviteLink.includes("/invite/")) throw new Error("no invite link");
  });
  await step("roles matrix renders", async () => {
    await page.goto(`${BASE}/admin/roles`);
    await expectText(page, "Always has every permission");
    await shot(page, "10-roles");
  });
  await step("users and roles are reached from the menu, and the list filters", async () => {
    await page.goto(`${BASE}/`);
    await page.getByRole("link", { name: "Users and roles" }).first().click();
    await page.getByRole("heading", { name: "Users", exact: true }).waitFor();
    await page.locator("main input[name=q]").fill("ctr-77");
    await page.selectOption("select[name=status]", "invited");
    await page.locator("main").getByRole("button", { name: "Apply" }).click();
    await expectText(page, /^1 of \d+ accounts$/);
    await expectText(page, "Smoke Contractor");
    await shot(page, "10-users");
    await page.locator("main").getByRole("link", { name: "Contractor", exact: true }).click();
    await page.getByRole("link", { name: "Copy role" }).waitFor();
    await expectText(page, "Smoke Contractor");
  });
  await step("copy a role, change it, then delete it", async () => {
    await page.getByRole("link", { name: "Copy role" }).click();
    await expectText(page, "New role, copied from Contractor");
    await page.fill("#name", "Smoke role");
    await page.getByLabel("Reports and Analytics: View").check();
    await page.getByRole("button", { name: "Create role" }).click();
    await expectText(page, "Role created");
    if (!(await page.getByLabel("Reports and Analytics: View").isChecked()) || !(await page.getByLabel("Asset Register: View").isChecked())) throw new Error("role not saved as ticked");
    await shot(page, "10-role-created");
    await page.getByRole("button", { name: "Delete role" }).click();
    await page.locator("dialog[open]").getByRole("button", { name: "Delete role" }).click();
    await expectText(page, "Role deleted");
    if (await page.getByText("Smoke role").count()) throw new Error("role still listed");
  });
  await step("audit log shows sign-ins and changes", async () => {
    await page.goto(`${BASE}/admin/audit`);
    await expectText(page, "auth.login");
    await expectText(page, "asset.update");
    await shot(page, "11-audit");
  });

  console.log("Phase 2: lifecycle, condition, inspections, documents, warranty");
  let chillerUrl = "";
  await step("every asset has a health score and recommendation", async () => {
    await page.goto(`${BASE}/assets?q=Chiller%201`);
    await page.getByRole("link", { name: "Chiller 1" }).first().click();
    await page.waitForURL(/\/assets\/[0-9a-f-]{36}$/);
    chillerUrl = page.url();
    await expectText(page, "Lifecycle assessment");
    await expectText(page, /Replace by|Keep in service|Plan replacement|Refurbish|Repair and monitor|Replace now/);
  });
  await step("condition assessment updates the asset", async () => {
    await page.goto(`${chillerUrl}?tab=condition`);
    await page.locator("label", { hasText: "4Poor" }).click();
    await page.fill("#notes", "Smoke: compressor noise and oil staining");
    await page.getByRole("button", { name: "Record assessment" }).click();
    await expectText(page, "Assessment recorded");
    await page.goto(chillerUrl);
    await expectText(page, "Grade 4 (Poor)");
    await shot(page, "13-health-after-condition");
  });
  await step("inspection with a next due date", async () => {
    await page.goto(`${chillerUrl}?tab=inspections`);
    await page.selectOption("#inspectionType", "statutory");
    await page.selectOption("#result", "pass_with_observations");
    await page.fill("#company", "Smoke Inspections LLC");
    await page.fill("#findings", "Minor oil weep");
    await page.fill("#intervalMonths", "1");
    await page.getByRole("button", { name: "Record inspection" }).click();
    await expectText(page, "Inspection recorded");
  });
  await step("documents: a disguised file is refused, a real PDF uploads and downloads", async () => {
    const dir = `${SHOTS}/files`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/evil.pdf`, "<html><script>alert(1)</script></html>");
    writeFileSync(`${dir}/cert.pdf`, "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
    await page.goto(`${chillerUrl}?tab=documents`);
    await page.locator("#file").setInputFiles(`${dir}/evil.pdf`);
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expectText(page, "That file type isn't accepted");
    await page.locator("#file").setInputFiles(`${dir}/cert.pdf`);
    await page.fill("#title", "Smoke certificate");
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expectText(page, "Uploaded");
    await page.reload();
    const href = await page.getByRole("link", { name: "Smoke certificate" }).getAttribute("href");
    const r = await page.request.get(`${BASE}${href}`);
    if (r.status() !== 200 || !(r.headers()["content-type"] ?? "").startsWith("application/pdf")) throw new Error(`download ${r.status()} ${r.headers()["content-type"]}`);
    if (r.headers()["x-content-type-options"] !== "nosniff") throw new Error("missing nosniff");
    await shot(page, "14-documents");
  });
  await step("warranty record sets the asset's warranty dates", async () => {
    await page.goto(`${chillerUrl}?tab=warranty`);
    await page.getByRole("button", { name: "Add warranty" }).click();
    const d = page.locator("dialog[open]");
    await d.locator("#provider").fill("Smoke Chillers Co");
    await d.locator("#startDate").fill("2026-01-01");
    const end = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
    await d.locator("#endDate").fill(end);
    await d.getByRole("button", { name: "Save" }).click();
    await d.waitFor({ state: "detached" }).catch(() => {});
    await expectText(page, "Smoke Chillers Co");
    await page.goto(chillerUrl);
    await expectText(page, "Expires within 90 days");
  });
  await step("lifecycle, inspections and warranties pages render from real data", async () => {
    await page.goto(`${BASE}/lifecycle`);
    await page.getByRole("heading", { name: "Lifecycle", exact: true }).waitFor();
    await expectText(page, "Assets by decision");
    await expectText(page, "Highest risk first");
    await expectText(page, "Chiller 1");
    if (/AED/.test(await page.locator("main").innerText())) throw new Error("a cost is shown on the lifecycle page");
    await shot(page, "15-lifecycle");
    await page.goto(`${BASE}/inspections`);
    await expectText(page, "Chiller 1");
    await page.goto(`${BASE}/warranties`);
    await expectText(page, "Smoke Chillers Co");
  });
  await step("insights answers a question; the forecast tab shows the three choices", async () => {
    await page.goto(`${BASE}/insights`);
    await expectText(page, "Most likely to break down next");
    await page.fill("#ask", "critcal chillers in demo tower");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await expectText(page, "Criticality: critical");
    await expectText(page, "Chiller 1");
    if (/AED/.test(await page.locator("main").innerText())) throw new Error("a cost is shown on the insights page");
    await shot(page, "15b-insights");
    await page.getByRole("link", { name: "Chiller 1", exact: true }).first().click();
    await page.getByRole("link", { name: "Forecast", exact: true }).click();
    await expectText(page, "Health if you keep, overhaul or replace it");
    await expectText(page, "Overhaul now");
    await shot(page, "15c-forecast");
  });
  await step("lifecycle settings save and re-score", async () => {
    await page.goto(`${BASE}/admin/lifecycle`);
    await page.getByRole("button", { name: /Save and re-score/ }).click();
    await expectText(page, /re-scored|Saved/i);
  });

  console.log("Phase 3: work orders, PPM, contractors, approvals");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  mkdirSync(`${SHOTS}/files`, { recursive: true });
  writeFileSync(`${SHOTS}/files/before.png`, png);
  let breakdownUrl = "";
  let ctrWoUrl = "";
  const chillerId = () => chillerUrl.split("/assets/")[1].split(/[?#]/)[0];
  await step("PPM page lists demo schedules and the work order raised ahead of the due date", async () => {
    await page.goto(`${BASE}/ppm?due=all`);
    await expectText(page, "Monthly AHU service");
    await expectText(page, "Quarterly split AC service");
    const wo = page.getByRole("link", { name: /WO-\d{6}/ }).first();
    await wo.waitFor({ timeout: 8000 });
    await shot(page, "16-ppm");
  });
  await step("yearly planner shows next year's visits, and a month opens its list", async () => {
    const next = new Date().getUTCFullYear() + 1;
    await page.goto(`${BASE}/`);
    await page.getByRole("link", { name: "Yearly planner" }).first().click();
    await page.getByRole("heading", { name: "Yearly planner" }).waitFor({ timeout: 8000 });
    await page.getByRole("link", { name: String(next), exact: true }).click();
    await page.getByRole("link", { name: new RegExp(`^June ${next}: \\d+ visit`) }).click();
    await page.getByRole("heading", { name: `June ${next}` }).waitFor({ timeout: 8000 });
    await expectText(page, "Monthly AHU service");
    if (/AED/.test(await page.locator("main").innerText())) throw new Error("a cost is shown on the planner");
    await shot(page, "16b-planner");
  });
  await step("dashboard shows the maintenance figures", async () => {
    await page.goto(`${BASE}/`);
    await expectText(page, "Open work orders");
    await expectText(page, "PPM compliance, 12 months");
  });
  await step("PPM cannot be added to a non-maintainable asset", async () => {
    await page.goto(`${BASE}/assets?q=Reception%20desk`);
    await page.getByRole("link", { name: "Reception desk" }).first().click();
    await page.waitForURL(/\/assets\/[0-9a-f-]{36}$/);
    await page.goto(`${page.url()}?tab=maintenance`);
    await expectText(page, "This asset is non-maintainable");
    if (await page.getByRole("button", { name: "Add PPM schedule" }).count()) throw new Error("PPM button shown on a non-maintainable asset");
  });
  await step("raise a breakdown on Chiller 1 and attach a before photo", async () => {
    await page.goto(`${BASE}/work-orders/new?asset=${chillerId()}`);
    await page.fill("#title", "Smoke: chiller tripped on high pressure");
    await page.selectOption("#workType", "breakdown");
    await page.selectOption("#priority", "high");
    await page.fill("#problem", "Tripped twice this morning");
    await page.selectOption("#setStatus", "out_of_service");
    await page.getByRole("button", { name: "Raise work order" }).click();
    await page.waitForURL(/\/work-orders\/[0-9a-f-]{36}\?raised=1/);
    breakdownUrl = page.url().split("?")[0];
    await expectText(page, /Work order WO-\d{6} raised/);
    await page.locator("#wofile").setInputFiles(`${SHOTS}/files/before.png`);
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expectText(page, /Uploaded/);
  });
  await step("spare parts: take one for the job, return some, and see the stock and its history change", async () => {
    await page.goto(breakdownUrl);
    await page.getByRole("button", { name: "Take a part" }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.locator("#sparePartId").selectOption({ index: 1 }); // the chiller's own part comes first
    await dialog.locator("#quantity").fill("500");
    await dialog.getByRole("button", { name: "Take from stock" }).click();
    await dialog.getByText("Only 40 litre in stock").first().waitFor();
    await dialog.locator("#quantity").fill("25");
    await dialog.getByRole("button", { name: "Take from stock" }).click();
    await expectText(page, "25 litre Compressor oil (sample) taken from stock");
    await page.getByRole("button", { name: "Return", exact: true }).click();
    await dialog.locator("#quantity").fill("1.5");
    await dialog.getByRole("button", { name: "Return to stock" }).click();
    await expectText(page, "23.5 litre");
    await shot(page, "16b-work-order-parts");
    await page.getByRole("link", { name: "Compressor oil (sample)" }).click();
    await page.waitForURL(/\/spare-parts\/[0-9a-f-]{36}$/);
    await expectText(page, "Below its minimum by 3.5 litre.");
    await page.getByRole("button", { name: "Receive stock" }).click();
    await dialog.locator("#quantity").fill("10");
    await dialog.locator("#reference").fill("DN-1001");
    await dialog.getByRole("button", { name: "Add to stock" }).click();
    await expectText(page, "DN-1001");
    await expectText(page, "26.5 litre");
    await shot(page, "16c-spare-part");
  });
  await step("spare parts list: add a part, find it, and reach short parts from the dashboard", async () => {
    await page.goto(BASE);
    await page.getByRole("link", { name: "Spare parts", exact: true }).click();
    await page.waitForURL(/\/spare-parts$/);
    await page.getByRole("button", { name: "Add spare part" }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.locator("#name").fill("Smoke contactor 32 A");
    await dialog.locator("#opening").fill("2");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await dialog.getByText("Enter a part number").waitFor();
    if ((await dialog.locator("#name").inputValue()) === "") throw new Error("form lost what was typed after a validation error");
    await dialog.locator("#code").fill("SMK-32A");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.goto(`${BASE}/spare-parts?q=smk-32`);
    await expectText(page, "Smoke contactor 32 A");
    await page.goto(BASE);
    await page.getByRole("link", { name: /Spare parts below minimum/ }).click();
    await expectText(page, "Panel filter G4 592 x 592 (sample)");
    await page.goto(`${BASE}/spare-parts`);
    await shot(page, "16d-spare-parts");
  });
  await step("breakdown work: start, complete with root cause and costs; no self-verification", async () => {
    await page.goto(breakdownUrl);
    await page.getByRole("button", { name: "Start work" }).click();
    await expectText(page, "In progress");
    await page.fill("#workPerformed", "Cleaned condenser coils, reset HP switch, tested under load");
    await page.fill("#labourCost", "500");
    await page.fill("#partsCost", "1200");
    await page.fill("#downtimeHours", "6");
    await page.getByRole("button", { name: "Mark completed" }).click();
    await expectText(page, "Required for breakdowns and emergencies");
    if ((await page.inputValue("#workPerformed")) === "") throw new Error("form lost what was typed after a validation error");
    await page.fill("#rootCause", "Fouled condenser coil");
    await page.getByRole("button", { name: "Mark completed" }).click();
    await expectText(page, "You completed this, so someone else verifies it");
    await shot(page, "17-work-order-awaiting");
  });
  await step("raise a job on the villa AC for the contractor company", async () => {
    await page.goto(`${BASE}/assets?q=Villa%2001`);
    await page.getByRole("link", { name: /Villa 01 split AC/ }).first().click();
    await page.waitForURL(/\/assets\/[0-9a-f-]{36}$/);
    const villaId = page.url().split("/assets/")[1];
    await page.goto(`${BASE}/work-orders/new?asset=${villaId}`);
    await page.fill("#title", "Smoke: villa AC not cooling");
    await page.selectOption("#contractorId", { label: "Demo Cooling Services (sample)" });
    await page.getByRole("button", { name: "Raise work order" }).click();
    await page.waitForURL(/\/work-orders\/[0-9a-f-]{36}\?raised=1/);
    ctrWoUrl = page.url().split("?")[0];
  });

  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await ctx2.newPage();
  p2.on("pageerror", (e) => errors.push(e.message));
  await step("invited contractor activates and signs in with employee ID (mobile)", async () => {
    await p2.goto(inviteLink.replace(/^https?:\/\/[^/]+/, BASE));
    await p2.fill("#password", "Contractor-pass-1");
    await p2.fill("#confirm", "Contractor-pass-1");
    await p2.click("button[type=submit]");
    await p2.waitForURL(/login\?set=1/);
    await login(p2, "ctr-77", "Contractor-pass-1");
    await p2.waitForURL(/\/assets$/);
    await expectText(p2, "Villa 01 split AC");
    await shot(p2, "12-mobile-contractor-register");
  });
  await step("contractor sees only the villa compound and has no admin menu", async () => {
    await expectText(p2, "Villa 01 split AC");
    if (await p2.getByText("Chiller 1").filter({ visible: true }).count()) throw new Error("contractor can see other sites");
    await p2.goto(`${BASE}/admin/users`);
    await p2.waitForURL(/forbidden/);
    await p2.goto(assetUrl);
    await expectText(p2, "Not found");
  });
  await step("contractor sees only their company's work orders and completes one on mobile", async () => {
    await p2.goto(`${BASE}/work-orders`);
    await expectText(p2, "Smoke: villa AC not cooling");
    if (await p2.getByText("Smoke: chiller tripped").filter({ visible: true }).count()) throw new Error("contractor sees an in-house job");
    await p2.goto(breakdownUrl);
    await expectText(p2, "Not found");
    await p2.goto(ctrWoUrl);
    await p2.getByRole("button", { name: "Start work" }).click();
    await expectText(p2, "In progress");
    await p2.fill("#workPerformed", "Cleaned filters and coil, topped up refrigerant");
    await p2.fill("#contractorCost", "350");
    await p2.getByRole("button", { name: "Mark completed" }).click();
    await expectText(p2, "Awaiting verification");
    await shot(p2, "18-mobile-contractor-work-order");
  });
  await step("contractor API: own jobs only, cannot raise work", async () => {
    const r = await p2.request.get(`${BASE}/api/v1/work-orders?status=all`);
    if (r.status() !== 200) throw new Error(`list ${r.status()}`);
    const j = ((await r.json()) as { data: { rows: { contractorName: string | null }[] } }).data;
    if (!j.rows.length || j.rows.some((x) => x.contractorName !== "Demo Cooling Services (sample)")) throw new Error("contractor API leaks other work");
    const w = await p2.request.post(`${BASE}/api/v1/work-orders`, { data: { title: "x" }, headers: { origin: BASE } });
    if (w.status() !== 403) throw new Error(`raise expected 403, got ${w.status()}`);
  });
  await step("approvals inbox lists the contractor's job; the manager verifies and closes it", async () => {
    await page.goto(`${BASE}/approvals`);
    await expectText(page, "Smoke: villa AC not cooling");
    await shot(page, "19-approvals");
    await page.goto(ctrWoUrl);
    await page.getByRole("button", { name: "Verify and close" }).click();
    await expectText(page, "Closed");
    await page.goto(`${BASE}/notifications`);
    await expectText(page, /awaiting verification/);
  });
  await step("work order API and PPM API answer for the manager", async () => {
    const r = await page.request.get(`${BASE}/api/v1/work-orders?status=all`);
    const j = ((await r.json()) as { data: { total: number } }).data;
    if (r.status() !== 200 || j.total < 3) throw new Error(`work orders ${r.status()} total ${j.total}`);
    const s2 = await page.request.get(`${BASE}/api/v1/ppm-schedules?due=all`);
    const k = ((await s2.json()) as { data: unknown[] }).data;
    if (s2.status() !== 200 || k.length < 2) throw new Error(`ppm ${s2.status()} ${k.length}`);
  });
  await step("contractor cannot write through the API either", async () => {
    const r = await p2.request.post(`${BASE}/api/v1/assets`, { data: { name: "x" }, headers: { origin: BASE } });
    if (r.status() !== 403) throw new Error(`expected 403, got ${r.status()}`);
    const cross = await p2.request.post(`${BASE}/api/v1/assets`, { data: { name: "x" }, headers: { origin: "https://evil.example" } });
    if (cross.status() !== 403) throw new Error(`cross-site expected 403, got ${cross.status()}`);
  });
  await step("deactivating the contractor signs them out immediately", async () => {
    await page.goto(`${BASE}/admin/users`);
    await page.getByRole("link", { name: "Smoke Contractor" }).click();
    await page.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("button", { name: "Deactivate" }).last().click();
    await expectText(page, "Inactive");
    await p2.goto(`${BASE}/assets`);
    await p2.waitForURL(/\/login/);
  });

  console.log("Financials, replacement, disposal (Phase 4)");
  const p3ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p3 = await p3ctx.newPage();
  watched.push(p3);
  p3.on("pageerror", (e) => errors.push(e.message));
  const assetIdByName = async (pg: Page, name: string) => {
    await pg.goto(`${BASE}/assets?q=${encodeURIComponent(name)}`);
    await pg.getByRole("link", { name }).first().click();
    await pg.waitForURL(/\/assets\/[0-9a-f-]{36}$/);
    return pg.url().split("/assets/")[1];
  };
  let genId = "";
  let deskId = "";
  let disposalUrl = "";
  await step("financial settings save with an audit trail", async () => {
    await page.goto(`${BASE}/admin/financials`);
    await page.fill("#costEscalationPct", "3");
    await page.getByRole("button", { name: "Save" }).click();
    await expectText(page, "Saved");
    if ((await page.inputValue("#costEscalationPct")) !== "3") throw new Error("setting not kept");
  });
  await step("Finance tab shows capital cost and book value; a cost can be recorded and voided", async () => {
    genId = await assetIdByName(page, "Standby generator");
    await page.goto(`${BASE}/assets/${genId}?tab=finance`);
    await expectText(page, "420,000");
    await expectText(page, "Book value");
    await page.getByRole("button", { name: "Record a cost" }).click();
    await page.fill("#amount", "abc");
    await page.fill("#description", "Smoke: alternator rewind by OEM");
    await page.getByRole("button", { name: "Save" }).click();
    await expectText(page, "Enter the amount");
    if ((await page.inputValue("#description")) === "") throw new Error("cost form lost what was typed");
    await page.fill("#amount", "18500");
    await page.selectOption("#entryType", "external_repair");
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden", timeout: 8000 }).catch(() => undefined);
    await page.goto(`${BASE}/assets/${genId}?tab=finance`);
    await expectText(page, "Smoke: alternator rewind by OEM");
    await expectText(page, "18,500");
    await shot(page, "20-finance-tab");
  });
  let fmInvite = "";
  await step("invite a facilities manager (to test four-eyes approvals)", async () => {
    await page.goto(`${BASE}/admin/users/new`);
    await page.fill("#fullName", "Smoke FM");
    await page.fill("#userCode", "smoke.fm");
    await page.getByLabel(/^Facilities Manager/).check();
    await page.locator("input[name=allLocations]").check();
    await page.getByRole("button", { name: /Create and get invitation link/ }).click();
    const input = page.locator("input[readonly]").first();
    await input.waitFor();
    fmInvite = await input.inputValue();
    await p3.goto(fmInvite.replace(/^https?:\/\/[^/]+/, BASE));
    await p3.fill("#password", "Fm-smoke-pass-1");
    await p3.fill("#confirm", "Fm-smoke-pass-1");
    await p3.click("button[type=submit]");
    await p3.waitForURL(/login\?set=1/);
    await login(p3, "smoke.fm", "Fm-smoke-pass-1");
    await p3.waitForURL((u) => !u.pathname.startsWith("/login"));
  });
  await step("FM proposes a replacement and cannot approve their own plan", async () => {
    await p3.goto(`${BASE}/assets/${genId}?tab=finance`);
    await p3.getByRole("button", { name: "Propose replacement" }).click();
    await p3.fill("#plannedYear", String(new Date().getFullYear() + 1));
    // 560,000 replacement cost escalated 3% for one year
    if ((await p3.inputValue("#estimatedCost")) !== "576800") throw new Error(`estimate did not follow the year: ${await p3.inputValue("#estimatedCost")}`);
    await p3.fill("#justification", "Smoke: 14 years old, alternator rewound, parts obsolete");
    await p3.getByRole("button", { name: "Save" }).click();
    await p3.getByRole("dialog").waitFor({ state: "hidden", timeout: 8000 }).catch(() => undefined);
    await p3.goto(`${BASE}/assets/${genId}?tab=finance`);
    await expectText(p3, "Proposed by Smoke FM");
    if (await p3.getByRole("button", { name: "Approve", exact: true }).count()) throw new Error("FM sees Approve");
  });
  await step("admin approves the plan from the approvals inbox", async () => {
    await page.goto(`${BASE}/approvals`);
    await expectText(page, "Smoke: 14 years old");
    await shot(page, "21-approvals-plan");
    await page.getByRole("button", { name: "Approve", exact: true }).first().click();
    await page.getByRole("button", { name: "Approve", exact: true }).last().click();
    await page.goto(`${BASE}/assets/${genId}?tab=finance`);
    await expectText(page, "Approved");
    await page.goto(`${BASE}/notifications`);
    await expectText(page, /replacement/i);
  });
  await step("replacement planning page shows the forecast and the plan, and exports", async () => {
    await page.goto(`${BASE}/replacement`);
    await expectText(page, "Standby generator");
    await expectText(page, /forecast/i);
    await shot(page, "22-replacement");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export to Excel" }).click()]);
    if (!(await dl.suggestedFilename()).endsWith(".xlsx")) throw new Error("not xlsx");
  });
  await step("a disposed status cannot be set by editing the asset", async () => {
    deskId = await assetIdByName(page, "Reception desk");
    await page.goto(`${BASE}/assets/${deskId}/edit`);
    const opts = await page.locator("#operationalStatus option").allTextContents();
    if (opts.some((o) => /disposed/i.test(o))) throw new Error("Disposed offered on the edit form");
  });
  await step("FM requests disposal; validation keeps the form", async () => {
    await p3.goto(`${BASE}/disposals/new?asset=${deskId}`);
    await p3.fill("#justification", "Smoke: veneer delaminated, replaced in lobby refit");
    await p3.getByRole("button", { name: "Send for approval" }).click();
    await expectText(p3, /Choose/);
    if ((await p3.inputValue("#justification")) === "") throw new Error("disposal form lost what was typed");
    await p3.selectOption("#reason", "damaged");
    await p3.selectOption("#method", "donation");
    await p3.getByRole("button", { name: "Send for approval" }).click();
    await p3.waitForURL(/\/disposals\/[0-9a-f-]{36}\?requested=1/);
    disposalUrl = p3.url().split("?")[0];
    await expectText(p3, "Disposal requested");
    if (await p3.getByRole("button", { name: "Approve disposal" }).count()) throw new Error("requester sees Approve");
  });
  await step("admin approves: asset decommissioned, then completes: asset disposed", async () => {
    await page.goto(disposalUrl);
    await page.getByRole("button", { name: "Approve disposal" }).click();
    await page.getByRole("button", { name: "Approve", exact: true }).last().click();
    await expectText(page, "Approved and decommissioned");
    await page.getByRole("button", { name: "Complete disposal" }).click();
    await expectText(page, "Record who received it");
    await page.fill("#disposedTo", "Smoke Community Charity");
    await page.fill("#certificateRef", "DON-2026-001");
    await page.getByRole("button", { name: "Complete disposal" }).click();
    await expectText(page, /Disposed on/);
    await page.locator("#dfile").setInputFiles(`${SHOTS}/files/before.png`);
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expectText(page, /Uploaded/);
    await page.goto(disposalUrl);
    await expectText(page, "before.png");
    await shot(page, "23-disposal-complete");
    await page.goto(`${BASE}/assets/${deskId}`);
    await expectText(page, "Disposed");
  });
  await step("a disposed asset cannot be edited back into service", async () => {
    await page.goto(`${BASE}/assets/${deskId}/edit`);
    await page.selectOption("#operationalStatus", "in_service");
    await page.click("button[type=submit]");
    await expectText(page, /can no longer change/);
  });
  await step("disposals list, dashboard task list and Phase 4 API", async () => {
    await page.goto(`${BASE}/disposals?status=all`);
    await expectText(page, "Smoke Community Charity");
    await page.goto(`${BASE}/`);
    await expectText(page, "Needs attention");
    await expectText(page, "Jobs awaiting verification");
    if (/AED/.test(await page.locator("main").innerText())) throw new Error("a cost is shown on the dashboard");
    await shot(page, "24-dashboard-phase4");
    const f = await page.request.get(`${BASE}/api/v1/assets/${genId}/financials`);
    const fj = ((await f.json()) as { data: { capital: { total: number } } }).data;
    if (f.status() !== 200 || fj.capital.total !== 420000) throw new Error(`financials ${f.status()} ${fj?.capital?.total}`);
    const r = await page.request.get(`${BASE}/api/v1/replacement-plans?status=all&forecast=1`);
    const rj = ((await r.json()) as { data: { plans: unknown[]; forecast: { years: unknown[] } } }).data;
    if (r.status() !== 200 || rj.plans.length < 1 || rj.forecast.years.length !== 10) throw new Error(`plans ${r.status()}`);
    const d = await page.request.get(`${BASE}/api/v1/disposals?status=completed`);
    const dj = ((await d.json()) as { data: unknown[] }).data;
    if (d.status() !== 200 || dj.length !== 1) throw new Error(`disposals ${d.status()} ${dj?.length}`);
    const w = await p3.request.post(`${BASE}/api/v1/assets/${genId}/financials`, { data: { entryType: "insurance", amount: 10, entryDate: "2026-01-01", description: "x" }, headers: { origin: BASE } });
    if (w.status() !== 403) throw new Error(`FM ledger write expected 403, got ${w.status()}`);
  });

  console.log("Phase 5: reports, API keys, webhooks, two-factor, email");
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS", "AUTH"],
    onData(stream, _s, cb) {
      let d = "";
      stream.on("data", (c) => (d += c));
      stream.on("end", () => (mails.push(d.replace(/=\r?\n/g, "").replace(/=3D/g, "=")), cb()));
    },
  });
  await new Promise<void>((r) => smtp.listen(SMTP_SINK_PORT, "127.0.0.1", r));
  const hookServer = createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      hooks.push({ headers: req.headers, body: b });
      res.writeHead(200).end("ok");
    });
  });
  await new Promise<void>((r) => hookServer.listen(HOOK_PORT, "127.0.0.1", r));

  await step("reports index, a filtered report with drill-down, and Excel export", async () => {
    await page.goto(`${BASE}/reports`);
    await expectText(page, "Maintenance cost");
    await page.getByRole("link", { name: "Asset condition" }).click();
    await page.waitForURL(/\/reports\/condition/);
    await page.getByRole("heading", { name: "Asset condition" }).waitFor();
    await page.locator("main input[name=q]").fill("generator"); // the header search box is also named q
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.waitForURL(/q=generator/);
    await shot(page, "25-report-condition");
    const link = page.locator("table a[href^='/assets/']").first();
    await link.waitFor({ timeout: 8000 });
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export Excel" }).click()]);
    if (!dl.suggestedFilename().endsWith(".xlsx")) throw new Error(`download ${dl.suggestedFilename()}`);
    await link.click();
    await page.waitForURL(/\/assets\/[0-9a-f-]{36}/);
  });

  let apiKey = "";
  await step("an administrator creates a read-only API key that reads but cannot write", async () => {
    await page.goto(`${BASE}/admin/integrations`);
    await page.fill("#name", "Smoke Power BI");
    await page.getByRole("button", { name: "Create key" }).click();
    apiKey = (await page.getByTestId("new-api-key").textContent({ timeout: 8000 }))!.trim();
    await shot(page, "26-integrations");
    const anon = await (await import("playwright-core")).request.newContext();
    const r = await anon.get(`${BASE}/api/v1/reports/condition`, { headers: { authorization: `Bearer ${apiKey}` } });
    if (r.status() !== 200) throw new Error(`key read ${r.status()}`);
    const w = await anon.post(`${BASE}/api/v1/assets`, { headers: { authorization: `Bearer ${apiKey}` }, data: {} });
    if (w.status() !== 403) throw new Error(`key write expected 403, got ${w.status()}`);
    const none = await anon.get(`${BASE}/api/v1/assets`);
    if (none.status() !== 401) throw new Error(`no key expected 401, got ${none.status()}`);
    await page.reload();
    await page.getByRole("button", { name: "Revoke" }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Revoke" }).click();
    await expectText(page, "Revoked");
    const after = await anon.get(`${BASE}/api/v1/assets`, { headers: { authorization: `Bearer ${apiKey}` } });
    if (after.status() !== 401) throw new Error(`revoked key expected 401, got ${after.status()}`);
    await anon.dispose();
  });

  await step("a webhook receives a signed test event and an asset change", async () => {
    await page.goto(`${BASE}/admin/integrations`);
    await page.getByText("Add a webhook").click();
    await page.locator("details #name").fill("Smoke CAFM");
    await page.locator("details #url").fill(`http://127.0.0.1:${HOOK_PORT}/hook`);
    await page.getByRole("button", { name: "Add webhook" }).click();
    const secret = (await page.getByTestId("webhook-secret").textContent({ timeout: 8000 }))!.trim();
    await page.reload();
    await page.getByRole("button", { name: "Send test" }).click();
    const ping = await waitFor(() => hooks.find((h) => h.headers["x-portal-event"] === "ping"));
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]+)$/.exec(String(ping.headers["x-portal-signature"]))!;
    if (createHmac("sha256", secret).update(`${t}.${ping.body}`).digest("hex") !== v1) throw new Error("bad signature");
    await page.goto(`${BASE}/assets/${genId}/edit`);
    await page.fill("#name", "Standby generator (smoke webhook)");
    await page.getByRole("button", { name: /Save/ }).first().click();
    await page.waitForURL(/saved=1/);
    await waitFor(() => hooks.find((h) => h.headers["x-portal-event"] === "asset.updated" && h.body.includes(genId)));
    await page.goto(`${BASE}/admin/integrations`);
    await page.getByRole("link", { name: "Smoke CAFM" }).click();
    await expectText(page, "Delivered");
    await shot(page, "27-webhook-deliveries");
  });

  let mfaSecret = "";
  await step("FM turns on two-factor sign-in and then needs a code to sign in", async () => {
    await p3.goto(`${BASE}/account/security`);
    await p3.getByRole("button", { name: "Set up two-factor sign-in" }).click();
    mfaSecret = (await p3.getByTestId("mfa-secret").textContent({ timeout: 8000 }))!.replace(/\s/g, "");
    await p3.fill("#code", totpAt(mfaSecret, stepAt(Date.now())));
    await p3.getByRole("button", { name: "Turn on" }).click();
    await p3.getByTestId("recovery-codes").waitFor({ timeout: 8000 });
    await shot(p3, "28-mfa-recovery");
    await p3ctx.clearCookies();
    // Starts from a scanned label, which both sign-in steps must remember.
    await p3.goto(`${BASE}/q/AST-000001`);
    await p3.fill("#identifier", "smoke.fm");
    await p3.fill("#password", "Fm-smoke-pass-1");
    await p3.click("button[type=submit]");
    await p3.waitForURL(/\/login\/mfa/);
    await p3.fill("#code", "000000");
    await p3.click("button[type=submit]");
    await expectText(p3, "didn't match");
    await p3.fill("#code", totpAt(mfaSecret, stepAt(Date.now()) + 1));
    await p3.click("button[type=submit]");
    await p3.waitForURL(`${BASE}/scan/AST-000001`);
  });

  await step("admin sees two-factor is on, switches it off, and adds the FM's email", async () => {
    await page.goto(`${BASE}/admin/users`);
    await page.getByRole("link", { name: "Smoke FM" }).first().click();
    await expectText(page, "Two-factor sign-in");
    await page.getByRole("button", { name: "Switch off two-factor" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Switch off" }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden", timeout: 8000 }).catch(() => undefined);
    await page.reload();
    if (await page.getByRole("button", { name: "Switch off two-factor" }).count()) throw new Error("still on");
    await page.fill("#email", "smoke.fm@example.test");
    await page.getByRole("button", { name: "Save user" }).click();
    await expectText(page, /Saved/);
  });

  await step("forgotten password: generic answer, emailed link, new password works", async () => {
    await p3ctx.clearCookies();
    await p3.goto(`${BASE}/login`);
    await p3.getByRole("link", { name: /Forgot your password/ }).click();
    await p3.getByRole("heading", { name: "Forgot your password?" }).waitFor(); // the login page has #identifier too
    await p3.fill("#identifier", "smoke.fm");
    await p3.getByRole("button", { name: "Send reset link" }).click();
    await expectText(p3, "If that account exists");
    const mail = await waitFor(() => mails.find((m) => m.includes("smoke.fm@example.test") && m.includes("/reset/")));
    const link = /https?:\/\/\S+\/reset\/[A-Za-z0-9_-]+/.exec(mail)![0];
    await p3.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
    await p3.fill("#password", "Fm-smoke-pass-2");
    await p3.fill("#confirm", "Fm-smoke-pass-2");
    await p3.click("button[type=submit]");
    await p3.waitForURL(/login/);
    await login(p3, "smoke.fm", "Fm-smoke-pass-2");
    await p3.waitForURL((u) => !u.pathname.startsWith("/login"));
  });
  await new Promise<void>((r) => smtp.close(() => r()));
  hookServer.close();

  if (errors.length) {
    failures++;
    console.log(`  ✗ browser errors: ${errors.join(" | ")}`);
  }
  await browser.close();
  console.log(failures ? `\n${failures} smoke step(s) failed` : "\nAll smoke steps passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
