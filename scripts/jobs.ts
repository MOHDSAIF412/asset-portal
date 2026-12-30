import "dotenv/config";
import { closeDb } from "@/server/db";
import { readCafmIfDue, runJobsOnce } from "@/server/jobs";

/** Sends due webhook deliveries and emails once, and reads the CAFM if it is due. For cron, or with JOBS_INLINE=false on the web server. */
Promise.all([runJobsOnce(), readCafmIfDue()])
  .then(async ([r, cafm]) => {
    console.log(`webhooks sent ${r.webhooks.sent}, gave up ${r.webhooks.failed}; emails sent ${r.emails.sent}, gave up ${r.emails.failed}`);
    if (cafm) console.log(`CAFM calls read ${cafm.reactive}`);
    await closeDb();
  })
  .catch(async (e) => {
    await closeDb().catch(() => {});
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
