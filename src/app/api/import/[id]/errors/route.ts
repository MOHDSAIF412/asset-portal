import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { errorReportCsv, getImport } from "@/server/services/import-export";

export const GET = api<{ id: string }>(async (_req, actor, { id }) => {
  const b = await getImport(db, actor, id);
  return new Response("\uFEFF" + errorReportCsv(b), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="import-errors-${b.fileName.replace(/[^\w.-]+/g, "_")}.csv"` },
  });
});
