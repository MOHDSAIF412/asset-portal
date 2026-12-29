import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { askRegister, getInsights } from "@/server/services/insights";

/** Likely breakdowns and unusual patterns. With ?q= it answers a plain-English question about the register instead. */
export const GET = api(async (req, actor) => {
  const q = new URL(req.url).searchParams.get("q")?.trim();
  return q ? askRegister(db, actor, q) : getInsights(db, actor);
});
