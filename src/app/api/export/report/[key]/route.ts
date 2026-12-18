import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { exportReport } from "@/server/services/reports";

/** GET /api/export/report/:key?format=xlsx|csv&<report filters> */
export const GET = api<{ key: string }>(async (req, actor, { key }) => {
  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const file = await exportReport(db, actor, key, params, params.format === "csv" ? "csv" : "xlsx", ipOf(req));
  return new Response(new Uint8Array(file.body), {
    headers: { "Content-Type": file.type, "Content-Disposition": `attachment; filename="${file.name}"`, "Cache-Control": "no-store" },
  });
});
