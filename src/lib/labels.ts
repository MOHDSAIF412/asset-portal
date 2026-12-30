/**
 * QR labels: what a label says, where it leads, and the label stock it is printed on.
 * A label carries the asset code, which never changes, not the editable QR / barcode reference.
 */
export const scanUrl = (base: string, assetCode: string) => `${base.replace(/\/+$/, "")}/q/${encodeURIComponent(assetCode)}`;
/** The page a label opens. Apart from /q/, so the page can move while printed labels stay valid. */
export const scanPath = (assetCode: string) => `/scan/${encodeURIComponent(assetCode)}`;

/** Where sign-in may send someone afterwards: a scanned asset, nothing else, so a link can't bounce people to another site. */
export function scanReturn(v: unknown): string | null {
  return typeof v === "string" && /^\/scan\/[A-Za-z0-9._~%-]{1,120}$/.test(v) ? v : null;
}

/** Printed labels can't be changed, so say so when the address on them won't work or won't last. */
export function addressProblem(base: string): "local" | "temporary" | null {
  let host: string;
  try {
    host = new URL(base).hostname;
  } catch {
    return "local";
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.startsWith("127.") || host === "[::1]") return "local";
  if (/^\d+(\.\d+){3}$/.test(host) || host.startsWith("[") || /(^|\.)(sslip|nip)\.io$/.test(host)) return "temporary";
  return null;
}

/** All measurements in millimetres. `a4` stock is die-cut sheets; `roll` prints one label per page. */
export type LabelStock = { key: string; name: string; kind: "a4" | "roll"; w: number; h: number; cols: number; rows: number; top: number; left: number; gapX: number; qr: number; code: number; text: number; hint: boolean };
export const LABEL_STOCK: LabelStock[] = [
  { key: "a4-21", name: "A4 sheet, 21 labels (63.5 × 38.1 mm, L7160)", kind: "a4", w: 63.5, h: 38.1, cols: 3, rows: 7, top: 15.15, left: 7.21, gapX: 2.54, qr: 29, code: 3.6, text: 2.7, hint: true },
  { key: "a4-14", name: "A4 sheet, 14 labels (99.1 × 38.1 mm, L7163)", kind: "a4", w: 99.1, h: 38.1, cols: 2, rows: 7, top: 15.15, left: 4.63, gapX: 2.54, qr: 33, code: 5, text: 3.4, hint: true },
  { key: "a4-8", name: "A4 sheet, 8 labels (99.1 × 67.7 mm, L7165)", kind: "a4", w: 99.1, h: 67.7, cols: 2, rows: 4, top: 13.1, left: 4.63, gapX: 2.54, qr: 48, code: 5.4, text: 3.8, hint: true },
  { key: "roll-50", name: "Label printer, 50 × 30 mm", kind: "roll", w: 50, h: 30, cols: 1, rows: 1, top: 0, left: 0, gapX: 0, qr: 25, code: 3, text: 2.3, hint: false },
  { key: "roll-100", name: "Label printer, 100 × 50 mm", kind: "roll", w: 100, h: 50, cols: 1, rows: 1, top: 0, left: 0, gapX: 0, qr: 43, code: 5.4, text: 3.8, hint: true },
];

/** Labels laid out on sheets; `skip` leaves already used positions on the first sheet empty (null). */
export function layoutSheets<T>(items: T[], perSheet: number, skip = 0): (T | null)[][] {
  if (!items.length) return [];
  const cells: (T | null)[] = [...Array<null>(Math.min(Math.max(0, skip), perSheet - 1)).fill(null), ...items];
  return Array.from({ length: Math.ceil(cells.length / perSheet) }, (_, i) => cells.slice(i * perSheet, (i + 1) * perSheet));
}
