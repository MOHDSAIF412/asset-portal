import "dotenv/config";
import { closeDb } from "@/server/db";
import { runJobsOnce } from "@/server/jobs";

/** Sends due webhook deliveries and emails once. For cron, or with JOBS_INLINE=false on the web server. */
runJobsOnce()
  .then(async (r) => {
    console.log(`webhooks sent ${r.webhooks.sent}, gave up ${r.webhooks.failed}; emails sent ${r.emails.sent}, gave up ${r.emails.failed}`);
    await closeDb();
  })
  .catch(async (e) => {
    await closeDb().catch(() => {});
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
