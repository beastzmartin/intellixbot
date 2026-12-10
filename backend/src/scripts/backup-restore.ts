/**
 * Reads backups back from the backup bucket. It never connects to a database to restore: it only decrypts to
 * stdout, and the host pipes that into a throwaway Postgres (infrastructure/backup/restore-drill.sh), so the
 * production database can not be overwritten by this tool.
 *
 *   node dist/scripts/backup-restore.js --latest > /dev/null                 decrypt the newest db backup (check only)
 *   node dist/scripts/backup-restore.js --object <key> | pg_restore ...       decrypt a given object to stdout
 *   node dist/scripts/backup-restore.js --latest --manifest                   print the manifest JSON of that backup
 *   node dist/scripts/backup-restore.js --latest --print-key                  print the object key of that backup
 *   node dist/scripts/backup-restore.js --record-drill PASSED|FAILED --object <key> --detail "..."
 *
 * Environment: same as backup-to-r2 (BACKUP_ENCRYPTION_KEY, BACKUP_R2_*, DATABASE_URL for --latest / --record-drill).
 */
import 'dotenv/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pipeline } from 'stream/promises';
import { PrismaClient } from '@prisma/client';
import { CloudflareR2Driver } from '../modules/integrations/cloudflare-r2.driver';
import {
  BACKUP_HEADER_BYTES,
  BACKUP_TAG_BYTES,
  createBackupDecipher,
  parseBackupKey,
} from '../modules/backups/backup-crypto';
import { backupR2ConfigFromEnv } from '../modules/backups/backup-plan';
import {
  readBackupStatus,
  recordRestoreDrill,
  SettingsStore,
} from '../modules/backups/backup-status';

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const has = (name: string) => process.argv.includes(name);

async function readExact(
  fd: fs.promises.FileHandle,
  length: number,
  position: number,
): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  const { bytesRead } = await fd.read(buf, 0, length, position);
  if (bytesRead !== length) throw new Error('Backup file is truncated.');
  return buf;
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  const store = prisma as unknown as SettingsStore;
  try {
    const drill = argValue('--record-drill');
    if (drill) {
      if (drill !== 'PASSED' && drill !== 'FAILED')
        throw new Error('--record-drill takes PASSED or FAILED.');
      await recordRestoreDrill(store, {
        status: drill,
        at: new Date().toISOString(),
        objectKey: argValue('--object'),
        detail: argValue('--detail')?.slice(0, 500),
      });
      console.error(`Restore drill recorded: ${drill}`);
      return;
    }

    let objectKey = argValue('--object');
    if (!objectKey && has('--latest')) {
      const status = await readBackupStatus(store);
      objectKey = status.lastSuccess?.objectKeys?.[0];
      if (!objectKey) throw new Error('No successful backup is recorded yet.');
    }
    if (!objectKey) throw new Error('Give --object <key> or --latest.');

    if (has('--print-key')) {
      process.stdout.write(`${objectKey}\n`);
      return;
    }
    const r2 = backupR2ConfigFromEnv();
    const driver = new CloudflareR2Driver(r2);
    if (has('--manifest')) {
      const manifest = await driver.getObject(`${objectKey}.manifest.json`);
      process.stdout.write(manifest);
      return;
    }
    if (process.stdout.isTTY)
      throw new Error(
        'Refusing to write backup data to a terminal. Pipe it into pg_restore or a file.',
      );

    const key = parseBackupKey(process.env.BACKUP_ENCRYPTION_KEY);
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'intellix-restore-'));
    const encryptedPath = path.join(tmpDir, 'backup.enc');
    try {
      await pipeline(
        await driver.getStream(objectKey),
        fs.createWriteStream(encryptedPath, { mode: 0o600 }),
      );
      const fd = await fs.promises.open(encryptedPath, 'r');
      let header: Buffer;
      let tag: Buffer;
      let size: number;
      try {
        size = (await fd.stat()).size;
        if (size < BACKUP_HEADER_BYTES + BACKUP_TAG_BYTES)
          throw new Error('Backup file is truncated.');
        header = await readExact(fd, BACKUP_HEADER_BYTES, 0);
        tag = await readExact(fd, BACKUP_TAG_BYTES, size - BACKUP_TAG_BYTES);
      } finally {
        await fd.close();
      }
      const decipher = createBackupDecipher(key, header, tag);
      await pipeline(
        fs.createReadStream(encryptedPath, {
          start: BACKUP_HEADER_BYTES,
          end: size - BACKUP_TAG_BYTES - 1,
        }),
        decipher,
        process.stdout,
      );
      console.error(`Decrypted ${objectKey} (authenticated).`);
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error(`Restore FAILED: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
