import { db } from "@/server/db";
import { dispatchWebhooks } from "@/server/services/webhooks";
import { dispatchEmails } from "@/server/services/email";

/** One pass of the background work: due webhook deliveries and emails. Safe to run from several processes. */
export async function runJobsOnce() {
  const [webhooks, emails] = await Promise.all([dispatchWebhooks(db), dispatchEmails(db)]);
  return { webhooks, emails };
}
