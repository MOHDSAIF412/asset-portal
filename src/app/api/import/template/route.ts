import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { importTemplate } from "@/server/services/import-export";

export const GET = api(async (_req, actor) => {
  const buf = await importTemplate(db, actor);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="asset-import-template.xlsx"',
    },
  });
});
