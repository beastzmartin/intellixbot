import * as crypto from 'crypto';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { Writable } from 'stream';
import {
  BackupEncryptStream,
  CompletionMarkerStream,
  DUMP_COMPLETE_MARKER,
  backupKeyId,
  decryptBackupBuffer,
  parseBackupKey,
} from '../../src/modules/backups/backup-crypto';
import {
  backupR2ConfigFromEnv,
  isBackupConfigured,
  planBackupKeys,
} from '../../src/modules/backups/backup-plan';
import {
  assessBackupHealth,
  BACKUP_STATUS_KEY,
  LAST_BACKUP_AT_KEY,
  readBackupStatus,
  recordBackupRun,
  recordRestoreDrill,
  SettingsStore,
} from '../../src/modules/backups/backup-status';

const KEY = crypto.randomBytes(32);

async function run(chunks: Buffer[], ...transforms: NodeJS.ReadWriteStream[]): Promise<Buffer> {
  const out: Buffer[] = [];
  await pipeline(
    Readable.from(chunks),
    ...(transforms as unknown as [NodeJS.ReadWriteStream]),
    new Writable({
      write(chunk: Buffer, _e, cb) {
        out.push(chunk);
        cb();
      },
    }),
  );
  return Buffer.concat(out);
}

describe('backup encryption', () => {
  it('round-trips data streamed in many chunks', async () => {
    const plain = crypto.randomBytes(300_000);
    const chunks = Array.from({ length: 30 }, (_, i) =>
      plain.subarray(i * 10_000, (i + 1) * 10_000),
    );
    const enc = new BackupEncryptStream(KEY);
    const encrypted = await run(chunks, enc);
    expect(enc.plainBytes).toBe(plain.length);
    expect(encrypted.subarray(0, 4).toString()).toBe('IXBK');
    expect(encrypted.includes(plain.subarray(0, 64))).toBe(false);
    expect(decryptBackupBuffer(KEY, encrypted).equals(plain)).toBe(true);
  });

  it('refuses a changed file and a wrong key', async () => {
    const encrypted = await run(
      [Buffer.from('pg_dump data '.repeat(200))],
      new BackupEncryptStream(KEY),
    );
    const tampered = Buffer.from(encrypted);
    tampered[40] ^= 0xff;
    expect(() => decryptBackupBuffer(KEY, tampered)).toThrow();
    expect(() => decryptBackupBuffer(crypto.randomBytes(32), encrypted)).toThrow();
    expect(() => decryptBackupBuffer(KEY, encrypted.subarray(0, encrypted.length - 3))).toThrow();
  });

  it('encrypts an empty input to a valid (empty) backup', async () => {
    const encrypted = await run([], new BackupEncryptStream(KEY));
    expect(decryptBackupBuffer(KEY, encrypted).length).toBe(0);
  });

  it('parses keys in base64 or hex and rejects bad ones', () => {
    expect(parseBackupKey(KEY.toString('base64')).equals(KEY)).toBe(true);
    expect(parseBackupKey(KEY.toString('hex')).equals(KEY)).toBe(true);
    expect(() => parseBackupKey('')).toThrow(/not set/);
    expect(() => parseBackupKey('c2hvcnQ=')).toThrow(/32 bytes/);
    expect(backupKeyId(KEY)).toHaveLength(12);
  });
});

describe('completion marker', () => {
  it('passes the data through and strips the marker, even when it is split across chunks', async () => {
    const data = Buffer.from('dump-bytes-'.repeat(50));
    const all = Buffer.concat([data, DUMP_COMPLETE_MARKER]);
    const chunks = [
      all.subarray(0, 7),
      all.subarray(7, all.length - 5),
      all.subarray(all.length - 5),
    ];
    const out = await run(chunks, new CompletionMarkerStream());
    expect(out.equals(data)).toBe(true);
  });

  it('fails when the producer stopped before writing the marker', async () => {
    await expect(run([Buffer.from('half a dump')], new CompletionMarkerStream())).rejects.toThrow(
      /completion marker/,
    );
    await expect(run([], new CompletionMarkerStream())).rejects.toThrow(/completion marker/);
  });
});

describe('backup plan', () => {
  it('keeps one daily copy on an ordinary day', () => {
    // Tuesday 2026-12-08 21:00 UTC = Wednesday 02:30 IST
    expect(planBackupKeys('db', new Date('2026-12-08T21:00:00Z'), 'prod')).toEqual([
      'prod/db/daily/2026/12/intellix-20261208T210000Z.dump.enc',
    ]);
  });

  it('adds a weekly copy on Sunday and a monthly copy on the 1st, in IST', () => {
    // Saturday 21:00 UTC is Sunday 02:30 IST
    const sunday = planBackupKeys('db', new Date('2026-12-12T21:00:00Z'));
    expect(sunday.some((k) => k.startsWith('db/weekly/2026/'))).toBe(true);
    // 2026-11-30 21:00 UTC is 1 Dec 02:30 IST (a Tuesday)
    const first = planBackupKeys('db', new Date('2026-11-30T21:00:00Z'));
    expect(first).toHaveLength(2);
    expect(first[0]).toContain('db/daily/2026/12/');
    expect(first[1]).toContain('db/monthly/2026/');
  });

  it('puts other kinds under their own prefixes', () => {
    const at = new Date('2026-12-10T10:00:00Z');
    expect(planBackupKeys('pre-deploy', at)[0]).toMatch(/^db\/pre-deploy\/2026\/12\/.*\.sql\.enc$/);
    expect(planBackupKeys('uploads', at)[0]).toMatch(/^files\//);
    expect(planBackupKeys('config', at)[0]).toMatch(/^config\//);
  });

  it('reads the backup bucket from its own environment variables', () => {
    expect(isBackupConfigured({})).toBe(false);
    expect(() => backupR2ConfigFromEnv({})).toThrow(/BACKUP_R2_BUCKET/);
    const cfg = backupR2ConfigFromEnv({
      BACKUP_R2_ACCOUNT_ID: 'acc123',
      BACKUP_R2_BUCKET: 'intellix-backups',
      BACKUP_R2_ACCESS_KEY_ID: 'id',
      BACKUP_R2_SECRET_ACCESS_KEY: 'secret',
    });
    expect(cfg).toMatchObject({ bucket: 'intellix-backups', region: 'auto', prefix: '' });
    expect(cfg.endpoint).toContain('acc123');
  });
});

function memorySettings(): SettingsStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    systemSetting: {
      findUnique: async ({ where }) =>
        data.has(where.key) ? { value: data.get(where.key)! } : null,
      upsert: async ({ where, create, update }) => {
        data.set(where.key, data.has(where.key) ? update.value : create.value);
        return {};
      },
    },
  };
}

describe('backup status and health', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const run = (status: 'SUCCESS' | 'FAILED', finishedAt: string, kind = 'db') => ({
    kind,
    status,
    startedAt: finishedAt,
    finishedAt,
  });

  it('records runs, keeps the last success and moves ops.lastBackupAt only for database successes', async () => {
    const store = memorySettings();
    await recordBackupRun(store, run('SUCCESS', '2026-12-09T21:05:00Z'));
    await recordBackupRun(store, run('SUCCESS', '2026-12-09T21:06:00Z', 'uploads'));
    await recordBackupRun(store, run('FAILED', '2026-12-10T10:00:00Z'));
    const status = await readBackupStatus(store);
    expect(store.data.get(LAST_BACKUP_AT_KEY)).toBe('2026-12-09T21:05:00Z');
    expect(status.lastSuccess?.finishedAt).toBe('2026-12-09T21:05:00Z');
    expect(status.lastRun?.status).toBe('FAILED');
    expect(status.recentRuns).toHaveLength(3);
    expect(JSON.parse(store.data.get(BACKUP_STATUS_KEY)!).recentRuns).toHaveLength(3);
  });

  it('is OK with a fresh success, STALE after 26 hours, NEVER without one, and reports failures', () => {
    expect(
      assessBackupHealth(
        { recentRuns: [], lastSuccess: run('SUCCESS', '2026-12-09T21:05:00Z') },
        now,
      ).state,
    ).toBe('OK');
    expect(
      assessBackupHealth(
        { recentRuns: [], lastSuccess: run('SUCCESS', '2026-12-09T09:00:00Z') },
        now,
      ).state,
    ).toBe('STALE');
    expect(assessBackupHealth({ recentRuns: [] }, now).state).toBe('NEVER');
    const failed = assessBackupHealth(
      {
        recentRuns: [],
        lastSuccess: run('SUCCESS', '2026-12-09T21:05:00Z'),
        lastRun: { ...run('FAILED', '2026-12-10T10:00:00Z'), error: 'R2 403' },
      },
      now,
    );
    expect(failed.state).toBe('FAILED');
    expect(failed.problems.join(' ')).toContain('R2 403');
  });

  it('flags a failed restore drill', async () => {
    const store = memorySettings();
    await recordBackupRun(store, run('SUCCESS', '2026-12-10T09:00:00Z'));
    await recordRestoreDrill(store, {
      status: 'FAILED',
      at: '2026-12-08T22:30:00Z',
      detail: 'tasks: restored 0, manifest 8058',
    });
    const health = assessBackupHealth(await readBackupStatus(store), now);
    expect(health.state).toBe('OK');
    expect(health.problems[0]).toContain('restore drill failed');
  });
});

describe('BackupMonitorService', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { BackupMonitorService } = require('../../src/modules/backups/backup-monitor.service');
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  function setup() {
    const settings = memorySettings();
    const prisma = {
      ...settings,
      platformAdmin: {
        findMany: jest.fn(async () => [
          {
            isPrimaryOwner: true,
            role: { key: 'PLATFORM_OWNER', permissions: '[]' },
            user: { email: 'owner@example.test', deletedAt: null },
          },
          {
            isPrimaryOwner: false,
            role: { key: 'SUPPORT', permissions: '["health.read"]' },
            user: { email: 'ops@example.test', deletedAt: null },
          },
          {
            isPrimaryOwner: false,
            role: { key: 'SALES', permissions: '["customers.read"]' },
            user: { email: 'sales@example.test', deletedAt: null },
          },
        ]),
      },
    };
    const sendTransactionalEmail = jest.fn(async () => ({ ok: true }));
    const moduleRef = { get: () => ({ sendTransactionalEmail }) };
    return {
      settings,
      monitor: new BackupMonitorService(prisma, moduleRef),
      sendTransactionalEmail,
    };
  }

  it('stays quiet while backups are not configured', async () => {
    delete process.env.BACKUP_R2_BUCKET;
    const { monitor, sendTransactionalEmail } = setup();
    await expect(monitor.check(new Date('2026-12-10T12:00:00Z'))).resolves.toMatchObject({
      alerted: false,
    });
    expect(sendTransactionalEmail).not.toHaveBeenCalled();
  });

  it('e-mails health readers once a day while no backup has succeeded', async () => {
    process.env.BACKUP_R2_BUCKET = 'intellix-backups';
    process.env.BACKUP_R2_ACCOUNT_ID = 'acc';
    const { monitor, sendTransactionalEmail } = setup();
    const first = await monitor.check(new Date('2026-12-10T12:00:00Z'));
    expect(first).toMatchObject({ state: 'NEVER', alerted: true });
    expect(sendTransactionalEmail.mock.calls.map((c: any[]) => c[0].toEmail).sort()).toEqual([
      'ops@example.test',
      'owner@example.test',
    ]);
    await expect(monitor.check(new Date('2026-12-10T18:00:00Z'))).resolves.toMatchObject({
      alerted: false,
    });
    await expect(monitor.check(new Date('2026-12-11T13:00:00Z'))).resolves.toMatchObject({
      alerted: true,
    });
  });

  it('sends nothing when the latest backup is fresh', async () => {
    process.env.BACKUP_R2_BUCKET = 'intellix-backups';
    process.env.BACKUP_R2_ACCOUNT_ID = 'acc';
    const { settings, monitor, sendTransactionalEmail } = setup();
    await recordBackupRun(settings, {
      kind: 'db',
      status: 'SUCCESS',
      startedAt: '2026-12-09T21:00:00Z',
      finishedAt: '2026-12-09T21:02:00Z',
    });
    await expect(monitor.check(new Date('2026-12-10T12:00:00Z'))).resolves.toMatchObject({
      state: 'OK',
      alerted: false,
    });
    expect(sendTransactionalEmail).not.toHaveBeenCalled();
  });
});
