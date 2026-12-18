import { api, ipOf } from "@/server/http/api";
import { db } from "@/server/db";
import { addFinancialEntry, assetFinancials } from "@/server/services/financials";

/** GET /api/v1/assets/:id/financials  capital cost, maintenance and other costs, total cost of ownership, book value, ledger entries */
export const GET = api<{ id: string }>(async (_req, actor, { id }) => assetFinancials(db, actor, id));

/** POST /api/v1/assets/:id/financials  body: { entryType: capital_improvement|external_repair|maintenance_contract|insurance|energy|other_cost, amount, entryDate (YYYY-MM-DD), description, reference?, supplier? } */
export const POST = api<{ id: string }>(async (req, actor, { id }) => {
  const body = await req.json().catch(() => null);
  return db.transaction((tx) => addFinancialEntry(tx, actor, id, body, ipOf(req)));
});
