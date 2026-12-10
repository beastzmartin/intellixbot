import { CloudflareR2Config } from '../integrations/cloudflare-r2.driver';
import { normalizeR2Endpoint } from '../integrations/integration-crypto.util';

export type BackupKind = 'db' | 'pre-deploy' | 'uploads' | 'config';
export const BACKUP_KINDS: BackupKind[] = ['db', 'pre-deploy', 'uploads', 'config'];

/** Backups are planned in India time: the daily run is at 02:30 IST, weekly copies on Sunday, monthly on the 1st. */
const IST_OFFSET_MS = 330 * 60 * 1000;

function istParts(at: Date) {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: String(ist.getUTCMonth() + 1).padStart(2, '0'),
    day: ist.getUTCDate(),
    weekday: ist.getUTCDay(), // 0 = Sunday
  };
}

function stamp(at: Date): string {
  return at
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Object keys for one backup run. The first key is the primary copy; the others are extra copies kept longer.
 * Retention per prefix is enforced by R2 lifecycle rules (see docs/operations/BACKUP_AND_RESTORE.md):
 * db/daily 8 days, db/weekly 35 days, db/monthly 370 days, db/pre-deploy 30 days, files/ and config/ 35 days.
 */
export function planBackupKeys(kind: BackupKind, at: Date, prefix = ''): string[] {
  const p = prefix.replace(/^\/+|\/+$/g, '');
  const join = (k: string) => (p ? `${p}/${k}` : k);
  const { year, month, day, weekday } = istParts(at);
  const ts = stamp(at);
  switch (kind) {
    case 'db': {
      const name = `intellix-${ts}.dump.enc`;
      const keys = [join(`db/daily/${year}/${month}/${name}`)];
      if (weekday === 0) keys.push(join(`db/weekly/${year}/${name}`));
      if (day === 1) keys.push(join(`db/monthly/${year}/${name}`));
      return keys;
    }
    case 'pre-deploy':
      return [join(`db/pre-deploy/${year}/${month}/intellix-${ts}.sql.enc`)];
    case 'uploads':
      return [join(`files/${year}/${month}/uploads-${ts}.tar.enc`)];
    case 'config':
      return [join(`config/${year}/${month}/server-config-${ts}.tar.enc`)];
  }
}

/** Separate bucket and token for backups, from the server environment (never the app's file-storage token). */
export function backupR2ConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): CloudflareR2Config & { prefix: string } {
  const bucket = String(env.BACKUP_R2_BUCKET || '').trim();
  const accessKeyId = String(env.BACKUP_R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(env.BACKUP_R2_SECRET_ACCESS_KEY || '').trim();
  const missing = [
    ['BACKUP_R2_BUCKET', bucket],
    ['BACKUP_R2_ACCESS_KEY_ID', accessKeyId],
    ['BACKUP_R2_SECRET_ACCESS_KEY', secretAccessKey],
  ]
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (!env.BACKUP_R2_ENDPOINT && !env.BACKUP_R2_ACCOUNT_ID)
    missing.push('BACKUP_R2_ACCOUNT_ID or BACKUP_R2_ENDPOINT');
  if (missing.length)
    throw new Error(`Backup storage is not configured. Missing: ${missing.join(', ')}.`);
  return {
    endpoint: normalizeR2Endpoint(env.BACKUP_R2_ACCOUNT_ID, env.BACKUP_R2_ENDPOINT),
    bucket,
    region: 'auto',
    accessKeyId,
    secretAccessKey,
    signedUrlExpirationSeconds: 900,
    prefix: String(env.BACKUP_R2_PREFIX || '').trim(),
  };
}

export function isBackupConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.BACKUP_R2_BUCKET && (env.BACKUP_R2_ACCOUNT_ID || env.BACKUP_R2_ENDPOINT));
}
