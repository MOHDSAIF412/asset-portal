import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { exportAssets } from "@/server/services/import-export";
import { parseListQuery } from "@/server/services/assets";

export const GET = api(async (req, actor) => {
  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const format = params.format === "csv" ? "csv" : "xlsx";
  const { body } = await exportAssets(db, actor, parseListQuery(params), format, ipOf(req));
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="asset-register-${stamp}.${format}"`,
      "Cache-Control": "no-store",
    },
  });
});
