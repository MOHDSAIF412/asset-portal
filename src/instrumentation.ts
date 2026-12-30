/*
 * Starts the in-process sender for webhooks and emails, and the CAFM reader, when the Node server boots. It runs every
 * JOBS_INTERVAL_SECONDS (default 15). Set JOBS_INLINE=false to switch it off, for example when you run
 * `npm run jobs:dispatch` from cron or a separate container instead. Running both is safe: rows are
 * claimed with SKIP LOCKED, so nothing is sent twice.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.JOBS_INLINE === "false") return;
  const g = globalThis as unknown as { __portalJobs?: NodeJS.Timeout };
  if (g.__portalJobs) return;
  const every = Math.max(5, Number(process.env.JOBS_INTERVAL_SECONDS) || 15) * 1000;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const { runJobsOnce, readCafmIfDue } = await import("@/server/jobs");
      void readCafmIfDue().catch((e) => console.error("[cafm]", e instanceof Error ? e.message : e));
      await runJobsOnce();
    } catch (e) {
      console.error("[jobs]", e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  };
  g.__portalJobs = setInterval(tick, every);
  g.__portalJobs.unref();
}
