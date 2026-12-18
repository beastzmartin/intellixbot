import * as crypto from 'crypto';
import * as fs from 'fs';
import { Readable } from 'stream';
import {
  buildSignedS3Request,
  generateS3PresignedUrl,
  sanitizeIntegrationError,
  withRetry,
} from './integration-crypto.util';
import {
  StorageDriver,
  StorageFileInput,
  StorageHeadResult,
  StorageUploadInput,
  StorageUploadResult,
} from './storage-driver.interface';

export interface CloudflareR2Config {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  signedUrlExpirationSeconds: number;
  pathPrefix?: string;
  publicUrl?: string;
}

export class CloudflareR2Driver implements StorageDriver {
  readonly providerKey = 'CLOUDFLARE_R2';

  constructor(private readonly config: CloudflareR2Config) { }

  private buildError(status: number, bodyText: string, method: string): Error {
    const clean = sanitizeIntegrationError(bodyText || `HTTP ${status}`, [
      this.config.accessKeyId,
      this.config.secretAccessKey,
    ]);
    const err: any = new Error(`Cloudflare R2 ${method} failed (HTTP ${status}): ${clean}`);
    err.status = status;
    err.retryable = status === 429 || status >= 500;
    return err;
  }

  async putObject(input: StorageUploadInput): Promise<StorageUploadResult> {
    return withRetry(async () => {
      const signed = buildSignedS3Request({
        method: 'PUT',
        endpoint: this.config.endpoint,
        bucket: this.config.bucket,
        key: input.key,
        region: this.config.region,
        accessKeyId: this.config.accessKeyId,
        secretAccessKey: this.config.secretAccessKey,
        payload: input.buffer,
        contentType: input.contentType || 'application/octet-stream',
      });
      const res = await fetch(signed.url, {
        method: 'PUT',
        headers: signed.headers,
        body: new Uint8Array(input.buffer),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw this.buildError(res.status, text, 'PUT');
      }
      return {
        providerKey: this.providerKey,
        bucketName: this.config.bucket,
        storageKey: input.key,
        sizeBytes: input.buffer.byteLength,
        checksumSha256: crypto.createHash('sha256').update(input.buffer).digest('hex'),
      };
    });
  }

  private async hashFileStream(filePath: string): Promise<{ sizeBytes: number; checksumSha256: string }> {
    const stat = await fs.promises.stat(filePath);
    const hash = crypto.createHash('sha256');
    await new Promise<void>((resolve, reject) => {
      const rs = fs.createReadStream(filePath);
      rs.on('data', (chunk) => hash.update(chunk));
      rs.on('error', reject);
      rs.on('end', resolve);
    });
    return { sizeBytes: stat.size, checksumSha256: hash.digest('hex') };
  }

  /** Streams file directly from disk to R2 with UNSIGNED-PAYLOAD SigV4 to keep heap flat on large exports. */
  async putFile(input: StorageFileInput): Promise<StorageUploadResult> {
    const { sizeBytes, checksumSha256 } = await this.hashFileStream(input.filePath);
    return withRetry(async () => {
      const signed = buildSignedS3Request({
        method: 'PUT',
        endpoint: this.config.endpoint,
        bucket: this.config.bucket,
        key: input.key,
        region: this.config.region,
        accessKeyId: this.config.accessKeyId,
        secretAccessKey: this.config.secretAccessKey,
        unsignedPayload: true,
        contentType: input.contentType || 'application/octet-stream',
      });
      const webBody = Readable.toWeb(fs.createReadStream(input.filePath)) as unknown as BodyInit;
      const res = await fetch(signed.url, {
        method: 'PUT',
        headers: {
          ...signed.headers,
          'Content-Length': String(sizeBytes),
        },
        body: webBody,
        duplex: 'half',
        signal: AbortSignal.timeout(60_000),
      } as RequestInit & { duplex: 'half' });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw this.buildError(res.status, text, 'PUT');
      }
      return {
        providerKey: this.providerKey,
        bucketName: this.config.bucket,
        storageKey: input.key,
        sizeBytes,
        checksumSha256,
      };
    });
  }

  async getStream(key: string, bucketName?: string | null): Promise<NodeJS.ReadableStream> {
    const bucket = bucketName || this.config.bucket;
    const signed = buildSignedS3Request({
      method: 'GET',
      endpoint: this.config.endpoint,
      bucket,
      key,
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
    });
    const res = await fetch(signed.url, {
      method: 'GET',
      headers: signed.headers,
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw this.buildError(res.status, text, 'GET');
    }
    if (res.body) {
      return Readable.fromWeb(res.body as any);
    }
    return Readable.from(Buffer.from(await res.arrayBuffer()));
  }

  async getObject(key: string, bucketName?: string | null): Promise<Buffer> {
    return withRetry(async () => {
      const bucket = bucketName || this.config.bucket;
      const signed = buildSignedS3Request({
        method: 'GET',
        endpoint: this.config.endpoint,
        bucket,
        key,
        region: this.config.region,
        accessKeyId: this.config.accessKeyId,
        secretAccessKey: this.config.secretAccessKey,
      });
      const res = await fetch(signed.url, {
        method: 'GET',
        headers: signed.headers,
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw this.buildError(res.status, text, 'GET');
      }
      const arr = await res.arrayBuffer();
      return Buffer.from(arr);
    });
  }

  async headObject(key: string, bucketName?: string | null): Promise<StorageHeadResult> {
    const bucket = bucketName || this.config.bucket;
    const signed = buildSignedS3Request({
      method: 'HEAD',
      endpoint: this.config.endpoint,
      bucket,
      key,
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
    });
    const res = await fetch(signed.url, {
      method: 'HEAD',
      headers: signed.headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return { exists: false };
    if (!res.ok) {
      throw this.buildError(res.status, '', 'HEAD');
    }
    const len = Number(res.headers.get('content-length') || 0);
    return {
      exists: true,
      sizeBytes: Number.isFinite(len) ? len : undefined,
      contentType: res.headers.get('content-type') || undefined,
    };
  }

  async deleteObject(key: string, bucketName?: string | null): Promise<void> {
    await withRetry(async () => {
      const bucket = bucketName || this.config.bucket;
      const signed = buildSignedS3Request({
        method: 'DELETE',
        endpoint: this.config.endpoint,
        bucket,
        key,
        region: this.config.region,
        accessKeyId: this.config.accessKeyId,
        secretAccessKey: this.config.secretAccessKey,
      });
      const res = await fetch(signed.url, {
        method: 'DELETE',
        headers: signed.headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok && res.status !== 204 && res.status !== 404) {
        const text = await res.text().catch(() => '');
        throw this.buildError(res.status, text, 'DELETE');
      }
    });
  }

  async getPresignedUrl(
    key: string,
    opts?: {
      expiresSeconds?: number;
      bucketName?: string | null;
      responseContentDisposition?: string;
      responseContentType?: string;
    },
  ): Promise<string> {
    const bucket = opts?.bucketName || this.config.bucket;
    const rawExpires = opts?.expiresSeconds ?? this.config.signedUrlExpirationSeconds ?? 300;
    const expiresSeconds = Math.max(30, Math.min(900, Math.round(Number(rawExpires) || 300)));
    return generateS3PresignedUrl({
      method: 'GET',
      endpoint: this.config.endpoint,
      bucket,
      key,
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      expiresSeconds,
      responseContentDisposition: opts?.responseContentDisposition,
      responseContentType: opts?.responseContentType,
    });
  }
}
