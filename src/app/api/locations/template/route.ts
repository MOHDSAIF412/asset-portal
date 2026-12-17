import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { locationTemplate } from "@/server/services/location-import";

export const GET = api(async (_req, actor) => {
  const body = await locationTemplate(db, actor);
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="location-import-template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
});
