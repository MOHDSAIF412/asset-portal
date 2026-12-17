import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { listWarranties } from "@/server/services/warranties";

export const GET = api<{ id: string }>(async (_req, actor, { id }) => listWarranties(db, actor, id));
