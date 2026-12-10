import * as crypto from 'crypto';
import { Transform, TransformCallback } from 'stream';

/**
 * Encrypted backup format (version 1), built only on Node's crypto (AES-256-GCM):
 *   "IXBK" | version byte 0x01 | 12-byte IV | ciphertext ... | 16-byte GCM auth tag
 * The tag is written last so a dump can be encrypted while it streams; any change to the file makes
 * decryption fail at the end instead of producing a silently corrupt restore.
 */
export const BACKUP_MAGIC = Buffer.from('IXBK', 'ascii');
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_HEADER_BYTES = BACKUP_MAGIC.length + 1 + 12;
export const BACKUP_TAG_BYTES = 16;

/** Accepts a 32-byte key as base64 (44 chars) or hex (64 chars). Throws on anything else. */
export function parseBackupKey(raw: string | undefined | null): Buffer {
  const value = String(raw || '').trim();
  if (!value) throw new Error('BACKUP_ENCRYPTION_KEY is not set.');
  const key = /^[0-9a-fA-F]{64}$/.test(value)
    ? Buffer.from(value, 'hex')
    : Buffer.from(value, 'base64');
  if (key.length !== 32) {
    throw new Error(
      'BACKUP_ENCRYPTION_KEY must be 32 bytes (base64 or 64 hex characters). Generate one with: openssl rand -base64 32',
    );
  }
  return key;
}

/** A short, non-secret identifier of the key, stored in manifests so the right key can be found later. */
export function backupKeyId(key: Buffer): string {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 12);
}

/** Transform: plaintext in, encrypted backup format out. Counts plaintext bytes in `plainBytes`. */
export class BackupEncryptStream extends Transform {
  plainBytes = 0;
  private readonly cipher: crypto.CipherGCM;
  private headerSent = false;

  constructor(key: Buffer) {
    super();
    const iv = crypto.randomBytes(12);
    this.cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    this.header = Buffer.concat([BACKUP_MAGIC, Buffer.from([BACKUP_FORMAT_VERSION]), iv]);
  }

  private readonly header: Buffer;

  private sendHeader() {
    if (!this.headerSent) {
      this.push(this.header);
      this.headerSent = true;
    }
  }

  _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback) {
    this.sendHeader();
    this.plainBytes += chunk.length;
    const out = this.cipher.update(chunk);
    if (out.length) this.push(out);
    cb();
  }

  _flush(cb: TransformCallback) {
    this.sendHeader();
    const last = this.cipher.final();
    if (last.length) this.push(last);
    this.push(this.cipher.getAuthTag());
    cb();
  }
}

/** Reads the header of an encrypted backup and returns the IV. Throws if it is not this format. */
export function parseBackupHeader(header: Buffer): Buffer {
  if (header.length < BACKUP_HEADER_BYTES || !header.subarray(0, 4).equals(BACKUP_MAGIC)) {
    throw new Error('Not an Intellix encrypted backup (bad header).');
  }
  const version = header[4];
  if (version !== BACKUP_FORMAT_VERSION)
    throw new Error(`Unsupported backup format version ${version}.`);
  return header.subarray(5, BACKUP_HEADER_BYTES);
}

/**
 * Decipher for the body of a backup (bytes between header and tag). The tag must be known up front;
 * `final()` throws if the file was changed or the key is wrong.
 */
export function createBackupDecipher(key: Buffer, header: Buffer, tag: Buffer): crypto.DecipherGCM {
  const iv = parseBackupHeader(header);
  if (tag.length !== BACKUP_TAG_BYTES)
    throw new Error('Backup file is truncated (missing auth tag).');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return decipher;
}

/** Decrypts a whole backup held in memory (tests, small files). */
export function decryptBackupBuffer(key: Buffer, data: Buffer): Buffer {
  if (data.length < BACKUP_HEADER_BYTES + BACKUP_TAG_BYTES)
    throw new Error('Backup file is truncated.');
  const header = data.subarray(0, BACKUP_HEADER_BYTES);
  const tag = data.subarray(data.length - BACKUP_TAG_BYTES);
  const decipher = createBackupDecipher(key, header, tag);
  return Buffer.concat([
    decipher.update(data.subarray(BACKUP_HEADER_BYTES, data.length - BACKUP_TAG_BYTES)),
    decipher.final(),
  ]);
}

/**
 * Written by the host scripts after the producer (pg_dump, tar) exits successfully: `pg_dump ... && printf '%s' MARKER`.
 * A stream that does not end with it was cut short, so it must not be stored as a good backup.
 */
export const DUMP_COMPLETE_MARKER = Buffer.from('\n#INTELLIX-DUMP-COMPLETE#\n', 'ascii');

/** Passes data through, holding back the last bytes; on end checks they are the marker and drops them. */
export class CompletionMarkerStream extends Transform {
  private tail = Buffer.alloc(0);
  markerSeen = false;

  constructor(private readonly marker: Buffer = DUMP_COMPLETE_MARKER) {
    super();
  }

  _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback) {
    const all = Buffer.concat([this.tail, chunk]);
    const keep = Math.min(all.length, this.marker.length);
    const out = all.subarray(0, all.length - keep);
    this.tail = Buffer.from(all.subarray(all.length - keep));
    if (out.length) this.push(out);
    cb();
  }

  _flush(cb: TransformCallback) {
    if (!this.tail.equals(this.marker)) {
      cb(
        new Error(
          'The backup data ended without the completion marker: the dump or archive did not finish. Nothing was stored.',
        ),
      );
      return;
    }
    this.markerSeen = true;
    cb();
  }
}
