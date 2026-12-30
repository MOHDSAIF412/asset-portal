import { redirect } from "next/navigation";
import { getActor } from "@/server/request";
import { scanPath } from "@/lib/labels";

/** The address on every printed label. Never change it: labels already on equipment depend on it. */
export async function GET(_: Request, { params }: { params: Promise<{ code: string }> }) {
  const to = scanPath((await params).code);
  redirect((await getActor()) ? to : `/login?next=${encodeURIComponent(to)}`);
}
