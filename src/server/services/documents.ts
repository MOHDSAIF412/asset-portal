import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { assetDisposals, documents, inspections, users, warranties, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound } from "@/server/errors";
import { storage } from "@/server/storage";
import { DOCUMENT_KIND, keys } from "@/lib/domain";
import { getAssetRow } from "./assets";

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/**
 * The file type is decided from the file's own bytes, never from the browser's claim or the name alone,
 * so a renamed executable or HTML page can't be stored as a "PDF" and served back.
 */
export function sniff(buf: Buffer, fileName: string): { contentType: string; ext: string } | null {
  const ext = (fileName.split(".").pop() ?? "").toLowerCase();
  const head = buf.subarray(0, 16);
  const starts = (...b: number[]) => b.every((x, i) => head[i] === x);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return { contentType: "application/pdf", ext: "pdf" };
  if (starts(0xff, 0xd8, 0xff)) return { contentType: "image/jpeg", ext: "jpg" };
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { contentType: "image/png", ext: "png" };
  if (head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return { contentType: "image/webp", ext: "webp" };
  if (head.subarray(4, 8).toString("latin1") === "ftyp" && /^(heic|heix|mif1|msf1|hevc)$/.test(head.subarray(8, 12).toString("latin1")))
    return { contentType: "image/heic", ext: "heic" };
  if (starts(0x50, 0x4b, 0x03, 0x04)) {
    const office: Record<string, string> = {
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    };
    if (office[ext]) return { contentType: office[ext], ext };
    return null;
  }
  if (head.subarray(0, 4).toString("latin1") === "AC10" && ext === "dwg") return { contentType: "application/acad", ext: "dwg" };
  return null;
}

export const ACCEPTED_FILES = "PDF, JPG, PNG, WEBP, HEIC photos, Word, Excel, PowerPoint, DWG";
export const ACCEPT_ATTR = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.docx,.xlsx,.pptx,.dwg,image/*,application/pdf";

const metaSchema = z.object({
  kind: z.enum(keys(DOCUMENT_KIND), { error: "Choose a document type" }),
  title: z
    .string()
    .trim()
    .max(200)
    .nullish()
    .transform((v) => v || null),
  inspectionId: z.uuid().nullish().or(z.literal("").transform(() => null)),
  warrantyId: z.uuid().nullish().or(z.literal("").transform(() => null)),
  workOrderId: z.uuid().nullish().or(z.literal("").transform(() => null)),
  disposalId: z.uuid().nullish().or(z.literal("").transform(() => null)),
});

export async function uploadDocument(
  db: DbOrTx,
  actor: Actor,
  assetId: string,
  meta: unknown,
  file: { name: string; bytes: Buffer },
  ip?: string | null,
) {
  assertCan(actor, "documents:create");
  const m = metaSchema.safeParse(meta);
  if (!m.success) throw invalid("Please correct the document details", Object.fromEntries(m.error.issues.map((i) => [String(i.path[0]), [i.message]])));
  if (!file.bytes.length) throw invalid("Choose a file", { file: ["Choose a file"] });
  if (file.bytes.length > MAX_UPLOAD_BYTES) throw invalid("Files can be up to 25 MB", { file: ["Files can be up to 25 MB"] });
  const type = sniff(file.bytes, file.name);
  if (!type) throw invalid(`That file type isn't accepted. Use ${ACCEPTED_FILES}.`, { file: [`Accepted: ${ACCEPTED_FILES}`] });
  const asset = await getAssetRow(db, actor, assetId);
  if (asset.archivedAt) throw conflict("Cannot add documents to an archived asset");
  if (m.data.inspectionId) {
    const [i] = await db.select({ assetId: inspections.assetId }).from(inspections).where(eq(inspections.id, m.data.inspectionId));
    if (i?.assetId !== assetId) throw invalid("That inspection belongs to another asset");
  }
  if (m.data.warrantyId) {
    const [w] = await db.select({ assetId: warranties.assetId }).from(warranties).where(eq(warranties.id, m.data.warrantyId));
    if (w?.assetId !== assetId) throw invalid("That warranty belongs to another asset");
  }
  if (m.data.workOrderId) {
    const [w] = await db.select({ assetId: workOrders.assetId, contractorId: workOrders.contractorId, assigneeId: workOrders.assigneeId }).from(workOrders).where(eq(workOrders.id, m.data.workOrderId));
    if (w?.assetId !== assetId) throw invalid("That work order belongs to another asset");
    if (actor.contractorId && w.contractorId !== actor.contractorId && w.assigneeId !== actor.userId) throw notFound("Work order not found");
  }
  if (m.data.disposalId) {
    const [d] = await db.select({ assetId: assetDisposals.assetId }).from(assetDisposals).where(eq(assetDisposals.id, m.data.disposalId));
    if (d?.assetId !== assetId) throw invalid("That disposal belongs to another asset");
  }
  const safeName = file.name.replace(/[^\w.\- ()]+/g, "_").slice(-150) || `file.${type.ext}`;
  const storageKey = `${actor.orgId}/${assetId}/${randomUUID()}.${type.ext}`;
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  // Store the bytes first: if the database write then fails, an orphan object is harmless; the reverse is not.
  await storage().put(storageKey, file.bytes, type.contentType);
  const [row] = await db
    .insert(documents)
    .values({
      orgId: actor.orgId,
      assetId,
      kind: m.data.kind,
      title: m.data.title ?? safeName.replace(/\.[^.]+$/, ""),
      fileName: safeName,
      contentType: type.contentType,
      sizeBytes: file.bytes.length,
      sha256,
      storageKey,
      inspectionId: m.data.inspectionId ?? null,
      warrantyId: m.data.warrantyId ?? null,
      workOrderId: m.data.workOrderId ?? null,
      disposalId: m.data.disposalId ?? null,
      uploadedBy: actor.userId,
    })
    .returning();
  await audit(db, actor, { action: "document.upload", entityType: "asset", entityId: assetId, summary: `Uploaded ${DOCUMENT_KIND[m.data.kind]} "${row.title}" to ${asset.assetCode}`, meta: { documentId: row.id, sha256, sizeBytes: row.sizeBytes }, ip });
  return row;
}

export async function listDocuments(db: DbOrTx, actor: Actor, assetId: string, opts: { includeArchived?: boolean } = {}) {
  assertCan(actor, "documents:view");
  await getAssetRow(db, actor, assetId);
  return db
    .select({ d: documents, by: users.fullName })
    .from(documents)
    .leftJoin(users, eq(users.id, documents.uploadedBy))
    .where(and(eq(documents.assetId, assetId), opts.includeArchived ? undefined : isNull(documents.archivedAt)))
    .orderBy(desc(documents.createdAt));
}

/** Permission and location scope are checked here, on every download. */
export async function openDocument(db: DbOrTx, actor: Actor, id: string) {
  assertCan(actor, "documents:view");
  if (!z.uuid().safeParse(id).success) throw notFound("Document not found");
  const [d] = await db.select().from(documents).where(and(eq(documents.id, id), eq(documents.orgId, actor.orgId)));
  if (!d) throw notFound("Document not found");
  await getAssetRow(db, actor, d.assetId);
  const bytes = await storage().get(d.storageKey);
  return { doc: d, bytes };
}

export async function archiveDocument(db: DbOrTx, actor: Actor, id: string, ip?: string | null) {
  assertCan(actor, "documents:delete");
  if (!z.uuid().safeParse(id).success) throw notFound("Document not found");
  const [d] = await db.select().from(documents).where(and(eq(documents.id, id), eq(documents.orgId, actor.orgId)));
  if (!d) throw notFound("Document not found");
  const asset = await getAssetRow(db, actor, d.assetId);
  if (d.archivedAt) throw conflict("Already archived");
  await db.update(documents).set({ archivedAt: new Date(), archivedBy: actor.userId }).where(eq(documents.id, id));
  await audit(db, actor, { action: "document.archive", entityType: "asset", entityId: asset.id, summary: `Archived "${d.title}" on ${asset.assetCode}`, meta: { documentId: id }, ip });
}
