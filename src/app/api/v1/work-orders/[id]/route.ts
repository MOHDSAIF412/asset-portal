import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { getWorkOrder } from "@/server/services/work-orders";

/** GET /api/v1/work-orders/:id  — the work order with its update log, documents and the actions open to the caller. */
export const GET = api<{ id: string }>(async (_req, actor, { id }) => getWorkOrder(db, actor, id));
