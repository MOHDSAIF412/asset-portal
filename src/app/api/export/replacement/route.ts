import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { exportReplacementXlsx } from "@/server/services/replacement";

export const GET = api(async (req, actor) => {
  const body = await exportReplacementXlsx(db, actor, ipOf(req));
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="capex-forecast-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});
