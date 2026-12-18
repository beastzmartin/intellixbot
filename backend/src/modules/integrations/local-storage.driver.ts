import * as fs from 'fs';
import * as path from 'path';
import {
  normalizeAndValidateStorageKey,
  resolveContainedStoragePath,
} from './file-security.util';
import * as crypto from 'crypto';
import { pipeline } from 'stream/promises';
import {
  StorageDriver,
  StorageFileInput,
  StorageHeadResult,
  StorageUploadInput,
  StorageUploadResult,
} from './storage-driver.interface';

export class LocalStorageDriver implements StorageDriver {
  readonly providerKey = 'LOCAL_STORAGE';
  private readonly uploadsRoot: string;

  constructor(uploadsRoot?: string) {
    this.uploadsRoot =
      uploadsRoot ||
      (process.env.LOCAL_STORAGE_PATH
        ? path.resolve(process.env.LOCAL_STORAGE_PATH)
        : path.resolve(process.cwd(), 'uploads'));
  }

  private toLocalError(message: string): Error {
    const err: any = new Error(message);
    err.retryable = false;
    return err;
  }

  private cleanLocalKey(storageKey: string): string {
    try {
      const normalized = normalizeAndValidateStorageKey(storageKey);
      return normalized.startsWith('uploads/') ? normalized.slice('uploads/'.length) : normalized;
    } catch {
      throw this.toLocalError('Invalid local storage path.');
    }
  }

  private resolveSafePath(storageKey: string): string {
    const cleaned = this.cleanLocalKey(storageKey);
    const candidates = [cleaned, `projects/${cleaned}`];
    for (const rel of candidates) {
      try {
        const candidate = resolveContainedStoragePath(this.uploadsRoot, rel);
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      } catch {
        throw this.toLocalError('Invalid local storage path.');
      }
    }
    try {
      return resolveContainedStoragePath(this.uploadsRoot, cleaned);
    } catch {
      throw this.toLocalError('Invalid local storage path.');
    }
  }

  async putObject(input: StorageUploadInput): Promise<StorageUploadResult> {
    const cleaned = this.cleanLocalKey(input.key);
    let targetPath: string;
    try {
      targetPath = resolveContainedStoragePath(this.uploadsRoot, cleaned);
    } catch {
      throw this.toLocalError('Invalid local storage path.');
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, input.buffer);
    const checksumSha256 = crypto.createHash('sha256').update(input.buffer).digest('hex');
    return {
      providerKey: this.providerKey,
      bucketName: null,
      storageKey: cleaned,
      sizeBytes: input.buffer.byteLength,
      checksumSha256,
    };
  }

  async putFile(input: StorageFileInput): Promise<StorageUploadResult> {
    const cleaned = this.cleanLocalKey(input.key);
    let targetPath: string;
    try {
      targetPath = resolveContainedStoragePath(this.uploadsRoot, cleaned);
    } catch {
      throw this.toLocalError('Invalid local storage path.');
    }
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    const hash = crypto.createHash('sha256');
    let sizeBytes = 0;
    await pipeline(
      fs.createReadStream(input.filePath),
      async function* (source: AsyncIterable<Buffer>) {
        for await (const chunk of source) {
          hash.update(chunk);
          sizeBytes += chunk.length;
          yield chunk;
        }
      },
      fs.createWriteStream(targetPath, { mode: 0o600 }),
    );
    return {
      providerKey: this.providerKey,
      bucketName: null,
      storageKey: cleaned,
      sizeBytes,
      checksumSha256: hash.digest('hex'),
    };
  }

  async getStream(key: string): Promise<NodeJS.ReadableStream> {
    const targetPath = this.resolveSafePath(key);
    if (!fs.existsSync(targetPath)) {
      throw Object.assign(new Error('Stored file bytes not found on local disk.'), { status: 404, retryable: false });
    }
    return fs.createReadStream(targetPath);
  }

  async getObject(key: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(key);
    if (!fs.existsSync(targetPath)) {
      const err: any = new Error('Stored file bytes not found on local disk.');
      err.status = 404;
      err.retryable = false;
      throw err;
    }
    return fs.readFileSync(targetPath);
  }

  async headObject(key: string): Promise<StorageHeadResult> {
    const targetPath = this.resolveSafePath(key);
    if (!fs.existsSync(targetPath)) return { exists: false };
    const stat = fs.statSync(targetPath);
    return { exists: true, sizeBytes: stat.size };
  }

  async deleteObject(key: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
  }

  async getPresignedUrl(): Promise<string | null> {
    // Local disk files are served exclusively via authorized backend API routes.
    return null;
  }
}
