import { api } from "@/server/http/api";
import { db } from "@/server/db";
import { listDocuments } from "@/server/services/documents";

/** Document metadata. Files are fetched one by one from /api/documents/{id}. The storage key is never exposed. */
export const GET = api<{ id: string }>(async (_req, actor, { id }) =>
  (await listDocuments(db, actor, id)).map(({ d, by }) => ({
    id: d.id,
    kind: d.kind,
    title: d.title,
    fileName: d.fileName,
    contentType: d.contentType,
    sizeBytes: d.sizeBytes,
    sha256: d.sha256,
    inspectionId: d.inspectionId,
    warrantyId: d.warrantyId,
    uploadedBy: by,
    createdAt: d.createdAt,
    url: `/api/documents/${d.id}`,
  })),
);
