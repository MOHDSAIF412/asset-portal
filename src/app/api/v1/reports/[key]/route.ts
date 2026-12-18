import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { runReport } from "@/server/services/reports";

/** GET /api/v1/reports/:key?from=&to=&locationId=&categoryId=&q=&... rows exactly as the report page shows them (for Power BI and similar). */
export const GET = api<{ key: string }>(async (req, actor, { key }) => {
  const r = await runReport(db, actor, key, Object.fromEntries(req.nextUrl.searchParams.entries()));
  return { report: { key: r.def.key, title: r.def.title, columns: r.def.columns }, filters: r.filters, rows: r.rows, totals: r.totals, truncated: r.truncated };
});
