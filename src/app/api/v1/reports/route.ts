import { api } from "@/server/http/api";
import { visibleReports } from "@/server/services/reports";

/** GET /api/v1/reports  the reports this caller can run, with their columns and filters. */
export const GET = api(async (_req, actor) => visibleReports(actor).map(({ key, title, group, description, filters, columns, range }) => ({ key, title, group, description, filters, columns, range })));
