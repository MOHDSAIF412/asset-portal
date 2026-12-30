"use server";
import { redirect } from "next/navigation";
import { clientIp, requireActor, runTx, type ActionState } from "@/server/request";
import { reportFault } from "@/server/services/faults";
import { scanPath } from "@/lib/labels";
import { invalid } from "@/server/errors";

export async function reportFaultAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("maintenance:create");
  let woNumber = "";
  const res = await runTx(async (tx) => {
    const files = f.getAll("file").filter((x): x is File => typeof x === "object" && x !== null && "arrayBuffer" in x && x.size > 0);
    if (files.length > 10) throw invalid("Add up to 10 photos at a time", { file: ["Up to 10 photos at a time"] });
    if (files.reduce((n, x) => n + x.size, 0) > 50 * 1024 * 1024) throw invalid("Add up to 50 MB at a time", { file: ["Up to 50 MB at a time"] });
    const photos = await Promise.all(files.map(async (x) => ({ name: x.name, bytes: Buffer.from(await x.arrayBuffer()) })));
    const text = Object.fromEntries(["assetId", "title", "problem", "priority", "running"].map((k) => [k, f.get(k) ?? undefined]));
    woNumber = (await reportFault(tx, actor, text, photos, await clientIp())).woNumber;
  });
  if (res.ok) redirect(`${scanPath(String(f.get("assetCode") ?? ""))}?raised=${encodeURIComponent(woNumber)}`);
  return res;
}
