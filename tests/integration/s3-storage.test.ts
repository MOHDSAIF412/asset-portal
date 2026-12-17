import { describe, expect, it } from "vitest";
import { S3Storage } from "@/server/storage";

/**
 * Runs only when an S3-compatible endpoint is given, e.g.
 * S3_TEST_ENDPOINT=http://127.0.0.1:5055 npx vitest run tests/integration/s3-storage.test.ts
 */
const endpoint = process.env.S3_TEST_ENDPOINT;

describe.skipIf(!endpoint)("S3 storage driver", () => {
  it("creates the bucket, stores, reads back and refuses to overwrite a key", async () => {
    process.env.S3_ENDPOINT = endpoint;
    process.env.S3_ACCESS_KEY_ID ||= "test";
    process.env.S3_SECRET_ACCESS_KEY ||= "test";
    const s = new S3Storage(`portal-test-${Date.now()}`);
    await s.check();
    const body = Buffer.from("%PDF-1.4 s3 round trip");
    await s.put("org/a/doc.pdf", body, "application/pdf");
    const got = await s.get("org/a/doc.pdf");
    expect(Buffer.from(got).equals(body)).toBe(true);
    await expect(s.put("org/a/doc.pdf", Buffer.from("other"), "application/pdf")).rejects.toThrow();
  });
});
