import { db } from "@/server/db";
import { dispatchWebhooks } from "@/server/services/webhooks";
import { dispatchEmails } from "@/server/services/email";
import { syncCafmIfDue } from "@/server/services/cafm-calls";

/** One pass of the background work: due webhook deliveries and emails. Safe to run from several processes. */
export async function runJobsOnce() {
  const [webhooks, emails] = await Promise.all([dispatchWebhooks(db), dispatchEmails(db)]);
  return { webhooks, emails };
}

/** Reads the CAFM when it is due. Kept apart because a long read must not hold up emails. */
export const readCafmIfDue = () => syncCafmIfDue(db);
