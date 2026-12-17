import "dotenv/config";
import { db, closeDb } from "@/server/db";
import { ensureOrganization, ensureSuperAdmin } from "@/server/bootstrap";
import { loadDemoData } from "@/server/demo-data";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

async function main() {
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
    console.log("SEED_ADMIN_PASSWORD not set; no admin created");
  }
  if (process.env.SEED_DEMO_DATA === "true") {
    const [admin] = await db.select().from(users).where(eq(users.userCode, userCode.toLowerCase()));
    if (admin) console.log((await loadDemoData(db, admin.id)) ? "Loaded demo data" : "Register not empty; demo data skipped");
  }
}

main()
  .then(closeDb)
  .catch(async (e) => {
    console.error(e);
    await closeDb();
    process.exit(1);
  });
