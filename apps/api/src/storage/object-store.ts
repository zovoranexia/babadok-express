import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Injectable, Logger } from "@nestjs/common";

/**
 * Private S3-compatible object storage for passport images.
 *  • the bucket is never public — staff view images through short-lived presigned URLs;
 *  • keys are opaque (see passportObjectKey) and never contain the uploader's file name.
 * Production: real S3 with SSE-KMS and a bucket policy that denies non-TLS access; dev: Adobe S3Mock (docker-compose).
 */
@Injectable()
export class ObjectStore {
  private readonly log = new Logger(ObjectStore.name);
  readonly bucket = process.env.S3_BUCKET ?? "babadok-passports";
  private readonly client: S3Client;
  private ready: Promise<void> | null = null;

  constructor() {
    const dev = process.env.NODE_ENV !== "production";
    const accessKeyId = process.env.S3_ACCESS_KEY ?? (dev ? "babadok" : "");
    const secretAccessKey = process.env.S3_SECRET_KEY ?? (dev ? "babadok_dev_secret" : "");
    if (!accessKeyId || !secretAccessKey) throw new Error("S3_ACCESS_KEY / S3_SECRET_KEY are required in production");
    this.client = new S3Client({
      region: process.env.S3_REGION ?? "us-east-1",
      endpoint: process.env.S3_ENDPOINT ?? (dev ? "http://localhost:9001" : undefined),
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  private ensureBucket(): Promise<void> {
    return (this.ready ??= (async () => {
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      } catch {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
        this.log.log(`created bucket ${this.bucket}`);
      }
    })().catch((e) => {
      this.ready = null; // retry next time
      throw e;
    }));
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.ensureBucket();
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: process.env.S3_SSE === "true" ? "AES256" : undefined }));
  }

  async remove(key: string): Promise<void> {
    await this.ensureBucket();
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /** Time-boxed read access (default 5 minutes). */
  async presignGet(key: string, ttlSeconds = Number(process.env.S3_PRESIGN_TTL_SECONDS ?? 300)): Promise<{ url: string; expiresAt: string }> {
    await this.ensureBucket();
    const url = await getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: ttlSeconds });
    return { url, expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString() };
  }
}

export type DocType = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";

/** Identify the file from its first bytes. The browser-declared Content-Type is attacker-controlled; this is not. */
export function sniffDocType(buf: Buffer): DocType | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  return null;
}

export const MAX_DOC_BYTES = 10 * 1024 * 1024;
