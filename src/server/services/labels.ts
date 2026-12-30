import QRCode from "qrcode";
import { and, eq } from "drizzle-orm";
import { assetEvaluations, assets } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, canSeePath } from "@/server/actor";
import { notFound } from "@/server/errors";
import { scanUrl } from "@/lib/labels";
import { getAssetRow, listConditions, listQuerySchema, type ListQuery } from "./assets";
import { pathLabels } from "./locations";

/** Whole sheets for every A4 stock (21, 14 and 8 a sheet), and small enough for the 1 GB server. */
export const LABEL_BATCH = 168;

/** The QR code as one SVG path. Level Q survives about a quarter of the code being dirty or scratched. */
export function qrPath(text: string) {
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: "Q" }).modules;
  let d = "";
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (!data[y * size + x]) continue;
      let n = 1;
      while (x + n < size && data[y * size + x + n]) n++;
      d += `M${x} ${y}h${n}v1h-${n}z`;
      x += n;
    }
  return { size, d };
}

/** Labels for one asset, or for every asset the register shows with these filters, in walking order: place by place. */
export async function assetLabels(db: DbOrTx, actor: Actor, base: string, sel: { id?: string; query?: ListQuery; batch?: number }) {
  assertCan(actor, "assets:view");
  const cols = { id: assets.id, code: assets.assetCode, name: assets.name, path: assets.locationPath };
  let rows: { id: string; code: string; name: string; path: string }[];
  if (sel.id) {
    const a = await getAssetRow(db, actor, sel.id);
    rows = a.archivedAt ? [] : [{ id: a.id, code: a.assetCode, name: a.name, path: a.locationPath }];
  } else {
    // An archived asset gets no label, whatever the register is showing.
    const q = listQuerySchema.parse({ ...sel.query, archived: "exclude" });
    rows = await db.select(cols).from(assets).leftJoin(assetEvaluations, eq(assetEvaluations.assetId, assets.id)).where(await listConditions(db, actor, q));
  }
  const places = await pathLabels(db, [...new Set(rows.map((r) => r.path))]);
  const by = new Intl.Collator("en", { numeric: true });
  const all = rows
    .map(({ path, ...r }) => ({ ...r, place: places.get(path) ?? "" }))
    .sort((a, b) => by.compare(a.place, b.place) || by.compare(a.code, b.code));
  const batches = Math.max(1, Math.ceil(all.length / LABEL_BATCH));
  const batch = Math.min(Math.max(1, sel.batch ?? 1), batches);
  return {
    total: all.length,
    batch,
    batches,
    labels: all.slice((batch - 1) * LABEL_BATCH, batch * LABEL_BATCH).map((l) => ({ ...l, qr: qrPath(scanUrl(base, l.code)) })),
  };
}
export type AssetLabel = Awaited<ReturnType<typeof assetLabels>>["labels"][number];

/** The asset behind a scanned label. Another site's asset is "not found", the same as everywhere else. */
export async function assetByCode(db: DbOrTx, actor: Actor, code: string) {
  assertCan(actor, "assets:view");
  const [a] = await db.select().from(assets).where(and(eq(assets.orgId, actor.orgId), eq(assets.assetCode, code)));
  if (!a || !canSeePath(actor, a.locationPath)) throw notFound("Asset not found");
  return a;
}
