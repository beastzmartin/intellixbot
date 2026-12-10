/**
 * Encrypts a backup read from stdin and uploads it to the separate backup bucket on Cloudflare R2.
 * Runs inside the backend container; the host pipes the data in (see infrastructure/backup/backup-db.sh):
 *
 *   { docker exec intellix-postgres pg_dump -Fc -U intellix -d intellix && printf '\n#INTELLIX-DUMP-COMPLETE#\n'; } \
 *     | docker exec -i intellix-backend node dist/scripts/backup-to-r2.js --kind db --pg-version 16.4
 *
 * The marker proves the producer finished; without it (pg_dump failed half way) nothing is stored.
 *
 * Kinds: db (daily; extra weekly copy on Sunday, monthly on the 1st, IST), pre-deploy, uploads, config.
 * Only the encrypted bytes touch disk (a temp file, removed at the end). After the upload the object is found
 * again with the same size, then a manifest (.manifest.json) is written next to it and the run is recorded in
 * system_settings (ops.lastBackupAt / ops.backup.status). Exit code 1 on any failure.
 *
 * Environment: BACKUP_ENCRYPTION_KEY, BACKUP_R2_ACCOUNT_ID (or BACKUP_R2_ENDPOINT), BACKUP_R2_BUCKET,
 * BACKUP_R2_ACCESS_KEY_ID, BACKUP_R2_SECRET_ACCESS_KEY, optional BACKUP_R2_PREFIX, DATABASE_URL.
 */
import 'dotenv/config';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { PrismaClient } from '@prisma/client';
import { CloudflareR2Driver } from '../modules/integrations/cloudflare-r2.driver';
import {
  BackupEncryptStream,
  BACKUP_FORMAT_VERSION,
  backupKeyId,
  CompletionMarkerStream,
  parseBackupKey,
} from '../modules/backups/backup-crypto';
import {
  BACKUP_KINDS,
  BackupKind,
  backupR2ConfigFromEnv,
  planBackupKeys,
} from '../modules/backups/backup-plan';
import { recordBackupRun, SettingsStore } from '../modules/backups/backup-status';

const MIN_DB_DUMP_BYTES = 1000;
const COUNTED_TABLES = [
  'users',
  'workspaces',
  'workspace_memberships',
  'tasks',
  'attendance_records',
  'stored_file_assets',
];

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function databaseFacts(prisma: PrismaClient) {
  const counts: Record<string, number> = {};
  for (const table of COUNTED_TABLES) {
    const rows = await prisma
      .$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM "${table}"`)
      .catch(() => null);
    if (rows) counts[table] = Number(rows[0]?.n ?? 0);
  }
  const head = await prisma
    .$queryRawUnsafe<Array<{ migration_name: string }>>(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1',
    )
    .catch(() => []);
  return { rowCounts: counts, migrationHead: head[0]?.migration_name ?? null };
}

async function main(): Promise<void> {
  const kind = (argValue('--kind') || 'db') as BackupKind;
  if (!BACKUP_KINDS.includes(kind))
    throw new Error(`--kind must be one of ${BACKUP_KINDS.join(', ')}.`);
  if (process.stdin.isTTY)
    throw new Error('Pipe the backup data into this script (stdin is a terminal).');

  const startedAt = new Date();
  const prisma = new PrismaClient();
  const store = prisma as unknown as SettingsStore;
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'intellix-backup-'));
  const encryptedPath = path.join(tmpDir, 'backup.enc');
  try {
    const key = parseBackupKey(process.env.BACKUP_ENCRYPTION_KEY);
    const r2 = backupR2ConfigFromEnv();
    const driver = new CloudflareR2Driver(r2);
    const keys = planBackupKeys(kind, startedAt, r2.prefix);

    const encrypt = new BackupEncryptStream(key);
    const cipherHash = crypto.createHash('sha256');
    let cipherBytes = 0;
    const tap = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        cipherHash.update(chunk);
        cipherBytes += chunk.length;
        cb(null, chunk);
      },
    });
    await pipeline(
      process.stdin,
      new CompletionMarkerStream(),
      encrypt,
      tap,
      fs.createWriteStream(encryptedPath, { mode: 0o600 }),
    );
    const sha256 = cipherHash.digest('hex');
    const isDatabase = kind === 'db' || kind === 'pre-deploy';
    if (isDatabase && encrypt.plainBytes < MIN_DB_DUMP_BYTES) {
      throw new Error(
        `The database dump is only ${encrypt.plainBytes} bytes; pg_dump probably failed. Nothing was uploaded.`,
      );
    }

    for (const objectKey of keys) {
      const put = await driver.putFile({
        key: objectKey,
        filePath: encryptedPath,
        contentType: 'application/octet-stream',
      });
      const head = await driver.headObject(put.storageKey);
      if (!head.exists || (head.sizeBytes !== undefined && head.sizeBytes !== cipherBytes)) {
        throw new Error(
          `Uploaded backup ${objectKey} could not be verified on R2 (size mismatch or missing).`,
        );
      }
    }

    const facts = isDatabase ? await databaseFacts(prisma) : {};
    const manifest = {
      formatVersion: BACKUP_FORMAT_VERSION,
      encryption: 'AES-256-GCM',
      keyId: backupKeyId(key),
      kind,
      createdAt: startedAt.toISOString(),
      objects: keys,
      encryptedBytes: cipherBytes,
      plainBytes: encrypt.plainBytes,
      sha256OfEncrypted: sha256,
      postgresVersion: argValue('--pg-version') || null,
      ...facts,
    };
    for (const objectKey of keys) {
      await driver.putObject({
        key: `${objectKey}.manifest.json`,
        buffer: Buffer.from(JSON.stringify(manifest, null, 2)),
        contentType: 'application/json',
      });
    }

    await recordBackupRun(store, {
      kind,
      status: 'SUCCESS',
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      objectKeys: keys,
      sizeBytes: cipherBytes,
      sha256,
    });
    console.log(
      `Backup OK: ${keys.join(', ')} (${cipherBytes} bytes encrypted, sha256 ${sha256.slice(0, 16)}…)`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await recordBackupRun(store, {
      kind,
      status: 'FAILED',
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      error: message.slice(0, 500),
    }).catch(() => undefined);
    throw err;
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error(`Backup FAILED: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
