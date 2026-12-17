import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { openDocument } from "@/server/services/documents";

const INLINE = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

/** Streams a stored document after checking permission and location scope. Never a public URL. */
export const GET = api<{ id: string }>(async (req, actor, { id }) => {
  const { doc, bytes } = await openDocument(db, actor, id);
  const inline = INLINE.has(doc.contentType) && req.nextUrl.searchParams.get("download") !== "1";
  const name = encodeURIComponent(doc.fileName);
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": doc.contentType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${name}`,
      // The type was sniffed on upload; still forbid the browser from second-guessing it or running scripts.
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      "Cache-Control": "private, no-store",
    },
  });
});
