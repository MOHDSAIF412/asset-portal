import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { codePaths, listLevels, listNodes } from "@/server/services/locations";

export const GET = api(async (_req, actor) => {
  const [levels, nodes, codes] = await Promise.all([listLevels(db, actor), listNodes(db, actor), codePaths(db, actor.orgId)]);
  return { levels, nodes: nodes.map((n) => ({ ...n, codePath: codes.get(n.id)?.codePath })) };
});
