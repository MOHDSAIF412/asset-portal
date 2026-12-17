import "server-only";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { GetObjectCommand, PutObjectCommand, HeadBucketCommand, CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";

/**
 * Object storage for documents and photos.
 * - STORAGE_DRIVER=s3: any S3-compatible store (MinIO in Docker Compose, AWS S3, Cloudflare R2 ...).
 * - STORAGE_DRIVER=local (default for development): files under STORAGE_DIR.
 * Objects are never public: every download goes through the app, which checks permission and scope.
 * Nothing is ever deleted from storage; archiving a document only hides it.
 */
export interface Storage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  check(): Promise<void>;
}

class LocalStorage implements Storage {
  constructor(private root: string) {}
  private file(key: string) {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Invalid storage key");
    return p;
  }
  async put(key: string, body: Buffer) {
    const f = this.file(key);
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, body, { flag: "wx" });
  }
  async get(key: string) {
    return readFile(this.file(key));
  }
  async check() {
    await mkdir(this.root, { recursive: true });
    await stat(this.root);
  }
}

export class S3Storage implements Storage {
  private client: S3Client;
  private ready: Promise<void> | null = null;
  constructor(private bucket: string) {
    this.client = new S3Client({
      endpoint: process.env.S3_ENDPOINT || undefined,
      region: process.env.S3_REGION || "us-east-1",
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
      credentials:
        process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
          ? { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY }
          : undefined,
    });
  }
  /** Creates the bucket on first use (MinIO starts empty). */
  private ensureBucket() {
    this.ready ??= (async () => {
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      } catch {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      }
    })().catch((e) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }
  async put(key: string, body: Buffer, contentType: string) {
    await this.ensureBucket();
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, IfNoneMatch: "*" }));
  }
  async get(key: string) {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }
  async check() {
    await this.ensureBucket();
  }
}

let instance: Storage | null = null;
export function storage(): Storage {
  if (instance) return instance;
  const driver = process.env.STORAGE_DRIVER || "local";
  if (driver === "s3") {
    if (!process.env.S3_BUCKET) throw new Error("STORAGE_DRIVER=s3 needs S3_BUCKET");
    instance = new S3Storage(process.env.S3_BUCKET);
  } else if (driver === "local") {
    instance = new LocalStorage(process.env.STORAGE_DIR || path.join(process.cwd(), "data", "uploads"));
  } else throw new Error(`Unknown STORAGE_DRIVER "${driver}" (use local or s3)`);
  return instance;
}

/** For tests: swap in an in-memory store. */
export function setStorageForTests(s: Storage | null) {
  instance = s;
}
