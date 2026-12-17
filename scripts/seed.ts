import "dotenv/config";
import { db, closeDb } from "@/server/db";
import { ensureOrganization, ensureSuperAdmin } from "@/server/bootstrap";
import { loadDemoData } from "@/server/demo-data";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { checkSeedEnv, explainDbError, fail } from "./preflight";

async function main() {
  checkSeedEnv();
  const code = process.env.SEED_ORG_CODE || "ORG";
  const name = process.env.SEED_ORG_NAME || "My FM Company";
  const org = await ensureOrganization(db, { code, name });
  console.log(`Organisation ready: ${org.name} (${org.code})`);
  const userCode = process.env.SEED_ADMIN_USER_ID || "admin";
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (password) {
    const u = await ensureSuperAdmin(db, org.id, { userCode, password, email: process.env.SEED_ADMIN_EMAIL });
    console.log(u ? `Created super administrator "${u.userCode}" (must change password at first login)` : "Users already exist; admin not created");
  } else {
    const anyUser = await db.select({ id: users.id }).from(users).where(eq(users.orgId, org.id)).limit(1);
    if (!anyUser.length)
      fail("SEED_ADMIN_PASSWORD is empty and there are no users yet", [
        "Without it nobody can sign in. Set SEED_ADMIN_PASSWORD in .env",
        "(at least 10 characters, a letter and a number), then: docker compose up -d --build",
      ]);
    console.log("SEED_ADMIN_PASSWORD not set; users already exist, nothing to do");
  }
  if (process.env.SEED_DEMO_DATA === "true") {
    const [admin] = await db.select().from(users).where(eq(users.userCode, userCode.toLowerCase()));
    if (admin) console.log((await loadDemoData(db, admin.id)) ? "Loaded demo data" : "Register not empty; demo data skipped");
  }
}

main()
  .then(closeDb)
  .catch(async (e) => {
    await closeDb().catch(() => {});
    explainDbError(e);
  });
