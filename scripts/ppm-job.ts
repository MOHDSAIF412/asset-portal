import "dotenv/config";
import { db, closeDb } from "@/server/db";
import { organizations } from "@/db/schema";
import { ensurePpmGenerated } from "@/server/services/ppm";

/**
 * Raises due PPM work orders for every organisation. Safe to run as often as you like:
 * it does nothing for an organisation already processed today, and never raises the same visit twice.
 * The app also does this the first time anyone opens a maintenance page each day; this is for cron.
 */
async function main() {
  const orgs = await db.select({ id: organizations.id, code: organizations.code }).from(organizations);
  for (const o of orgs) {
    const n = await db.transaction((tx) => ensurePpmGenerated(tx, o.id));
    console.log(`${o.code}: ${n} PPM work order(s) raised`);
  }
}

main()
  .then(closeDb)
  .catch(async (e) => {
    await closeDb().catch(() => {});
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
