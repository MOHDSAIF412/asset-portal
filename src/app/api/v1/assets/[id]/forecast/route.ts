import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { assetForecast } from "@/server/services/insights";

/** Chance of a breakdown, expected date of poor condition, and health for ten years if kept, overhauled or replaced. */
export const GET = api<{ id: string }>(async (_req, actor, { id }) => assetForecast(db, actor, id));
