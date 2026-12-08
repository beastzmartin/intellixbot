import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import * as crypto from 'crypto';

/**
 * AES-256-GCM sealing for database passwords. Keys live only in the environment
 * (DB_REGISTRY_ENCRYPTION_KEYS="k2:<base64 32 bytes>,k1:<base64 32 bytes>"; the first is active),
 * separate from the database that stores the sealed values. Older keys stay listed until every
 * secret has been re-sealed (POST /platform/databases/reseal).
 * The additional authenticated data binds each ciphertext to its server and secret version, so a
 * sealed value copied onto another row does not decrypt.
 */
@Injectable()
export class DatabaseSecretVault {
  private readonly keys: Map<string, Buffer>;
  readonly activeKeyId: string | null;

  readonly configError: string | null = null;

  constructor() {
    // A malformed key must not take the whole API down: the registry reports it and refuses to seal or open
    try {
      const { keys, active } = DatabaseSecretVault.parseKeys(process.env.DB_REGISTRY_ENCRYPTION_KEYS || '');
      this.keys = keys;
      this.activeKeyId = active;
    } catch (err) {
      this.keys = new Map();
      this.activeKeyId = null;
      this.configError = (err as Error).message;
      new Logger(DatabaseSecretVault.name).error(`Database registry encryption disabled: ${this.configError}`);
    }
  }

  static parseKeys(raw: string): { keys: Map<string, Buffer>; active: string | null } {
    const keys = new Map<string, Buffer>();
    let active: string | null = null;
    for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
      const i = part.indexOf(':');
      if (i < 1) throw new Error('DB_REGISTRY_ENCRYPTION_KEYS entries must look like id:base64key');
      const id = part.slice(0, i);
      const key = Buffer.from(part.slice(i + 1), 'base64');
      if (key.length !== 32) throw new Error(`DB_REGISTRY_ENCRYPTION_KEYS key "${id}" must be 32 bytes (base64)`);
      if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id)) throw new Error(`DB_REGISTRY_ENCRYPTION_KEYS key id "${id}" is not valid`);
      keys.set(id, key);
      active ??= id;
    }
    return { keys, active };
  }

  get configured(): boolean {
    return this.activeKeyId !== null;
  }

  hasKey(id: string): boolean {
    return this.keys.has(id);
  }

  assertConfigured(): void {
    this.requireActive();
  }

  private requireActive(): { id: string; key: Buffer } {
    if (!this.activeKeyId) {
      throw new ServiceUnavailableException({
        code: 'DB_REGISTRY_KEY_MISSING',
        message: this.configError
          ? `Database credential encryption is misconfigured: ${this.configError}`
          : 'Database credential encryption is not configured on the server (DB_REGISTRY_ENCRYPTION_KEYS).',
      });
    }
    return { id: this.activeKeyId, key: this.keys.get(this.activeKeyId)! };
  }

  static aad(serverId: string, version: number): Buffer {
    return Buffer.from(`db-registry:${serverId}:v${version}`);
  }

  seal(plain: string, serverId: string, version: number): { sealed: string; keyId: string } {
    const { id, key } = this.requireActive();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(DatabaseSecretVault.aad(serverId, version));
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const sealed = ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
    return { sealed, keyId: id };
  }

  open(sealed: string, keyId: string, serverId: string, version: number): string {
    const key = this.keys.get(keyId);
    if (!key) {
      throw new ServiceUnavailableException({
        code: 'DB_REGISTRY_KEY_UNKNOWN',
        message: `The encryption key "${keyId}" for this database's credentials is not loaded on the server.`,
      });
    }
    const [v, iv, tag, body] = sealed.split('.');
    if (v !== 'v1' || !iv || !tag || !body) throw new Error('Sealed secret has an unknown format');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(DatabaseSecretVault.aad(serverId, version));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  }
}
