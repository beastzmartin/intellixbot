import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import {
  StorageDriver,
  StorageHeadResult,
  StorageUploadInput,
  StorageUploadResult,
} from './storage-driver.interface';

export class LocalStorageDriver implements StorageDriver {
  readonly providerKey = 'LOCAL_STORAGE';
  private readonly uploadsRoot: string;

  constructor(uploadsRoot?: string) {
    this.uploadsRoot = uploadsRoot || path.resolve(process.cwd(), 'uploads');
  }

  private resolveSafePath(storageKey: string): string {
    const cleaned = String(storageKey || '').replace(/^\/+/, '').replace(/^uploads\//, '');
    const candidates = [
      path.resolve(this.uploadsRoot, cleaned),
      path.resolve(this.uploadsRoot, 'projects', cleaned),
    ];
    for (const candidate of candidates) {
      if (candidate.startsWith(this.uploadsRoot + path.sep) && fs.existsSync(candidate)) {
        return candidate;
      }
    }
    const primary = path.resolve(this.uploadsRoot, cleaned);
    if (!primary.startsWith(this.uploadsRoot + path.sep)) {
      const err: any = new Error('Invalid local storage path.');
      err.retryable = false;
      throw err;
    }
    return primary;
  }

  async putObject(input: StorageUploadInput): Promise<StorageUploadResult> {
    const cleaned = String(input.key || '').replace(/^\/+/, '').replace(/^uploads\//, '');
    const targetPath = path.resolve(this.uploadsRoot, cleaned);
    if (!targetPath.startsWith(this.uploadsRoot + path.sep)) {
      const err: any = new Error('Invalid local storage path.');
      err.retryable = false;
      throw err;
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
