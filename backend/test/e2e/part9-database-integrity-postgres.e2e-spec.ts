/**
 * Part 9 PostgreSQL Verification Suite (runs against isolated PostgreSQL test DB):
 * - Clean migration deploy (0 -> 95) & representative pre-cutoff DB upgrade
 * - Referential integrity: blocks accidental cascade deletion of billing, payroll, approval, time-entry & audit history
 * - Intended deletion & retention: unactivated draft employees, settled attendance, trashed tasks without time/material holds
 * - SetNull history preservation on task purge / request deletion
 * - Bounded connection pooling under concurrent load
 * - Encrypted backup creation + decrypt + isolated PG table restore integrity check
 * - Super Admin health telemetry & recoverStaleClaims on live PostgreSQL
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { Readable, Writable } from 'stream';
import { pipeline } from 'stream/promises';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/core/database/prisma.service';
import {
  BackupEncryptStream,
  CompletionMarkerStream,
  DUMP_COMPLETE_MARKER,
  decryptBackupBuffer,
} from '../../src/modules/backups/backup-crypto';
import { recordBackupRun, recordRestoreDrill, SettingsStore } from '../../src/modules/backups/backup-status';
import { OperationsService } from '../../src/modules/saas/platform/operations.service';
import { DataRetentionService } from '../../src/modules/data-retention/data-retention.service';

function envBaseUrl(): string {
  if (process.env.PART9_TEST_DATABASE_URL) return process.env.PART9_TEST_DATABASE_URL;
  const raw = fs.readFileSync(path.join(__dirname, '../../.env'), 'utf8');
  const m = /^DATABASE_URL="?([^"\n]+)/m.exec(raw);
  if (!m?.[1]) throw new Error('DATABASE_URL missing in backend/.env');
  return m[1];
}

function dbUrlFor(dbName: string): string {
  return envBaseUrl().replace(/\/[^/?]+(\?|$)/, `/${dbName}$1`);
}

const TEST_DB = 'task_management_part9_integrity_test';
const TEST_URL = dbUrlFor(TEST_DB);

describe('Part 9 Database Integrity, Migration, Pooling & DR Recovery (PostgreSQL)', () => {
  const { Client } = require(path.join(process.env.HOME || '', '.atmp-postgres/pkg/node_modules/pg'));
  let prisma: PrismaClient;

  beforeAll(async () => {
    const admin = new Client({ connectionString: dbUrlFor('postgres') });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${TEST_DB}"`);
    await admin.end();

    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: path.join(__dirname, '../..'),
      env: { ...process.env, DATABASE_URL: TEST_URL },
      stdio: 'pipe',
    });

    prisma = new PrismaClient({ datasources: { db: { url: TEST_URL } } });
    await prisma.$connect();
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect().catch(() => undefined);
    const admin = new Client({ connectionString: dbUrlFor('postgres') });
    await admin.connect().catch(() => undefined);
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}" WITH (FORCE)`).catch(() => undefined);
    await admin.end().catch(() => undefined);
  });

  it('deploys cleanly from scratch and matches schema without unexpected drift', () => {
    const out = execFileSync(
      'npm',
      ['run', 'db:check-migrations', '--', '--verify-db', '--url', TEST_URL],
      {
        cwd: path.join(__dirname, '../..'),
        env: { ...process.env, DATABASE_URL: TEST_URL },
        encoding: 'utf8',
      },
    );
    expect(out).toContain('"status": "OK"');
    expect(out).toContain('"unexpectedDriftLines": 0');
  });

  it('upgrades a representative pre-cutoff database cleanly without data loss', async () => {
    const upgDb = 'task_management_part9_upgrade_test';
    const upgUrl = dbUrlFor(upgDb);
    const admin = new Client({ connectionString: dbUrlFor('postgres') });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${upgDb}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${upgDb}"`);
    await admin.end();

    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'part9-upgrade-'));
    try {
      const migDest = path.join(stagingDir, 'prisma', 'migrations');
      fs.mkdirSync(migDest, { recursive: true });
      fs.copyFileSync(
        path.join(__dirname, '../../prisma/schema.prisma'),
        path.join(stagingDir, 'prisma', 'schema.prisma'),
      );
      fs.copyFileSync(
        path.join(__dirname, '../../prisma/migrations/migration_lock.toml'),
        path.join(migDest, 'migration_lock.toml'),
      );
      const srcMig = path.join(__dirname, '../../prisma/migrations');
      for (const dir of fs.readdirSync(srcMig).sort()) {
        if (!/^\d{14}_/.test(dir)) continue;
        if (dir >= '20270201000000_') continue;
        fs.cpSync(path.join(srcMig, dir), path.join(migDest, dir), { recursive: true });
      }
      execFileSync(
        'npx',
        ['prisma', 'migrate', 'deploy', '--schema', path.join(stagingDir, 'prisma', 'schema.prisma')],
        { cwd: path.join(__dirname, '../..'), env: { ...process.env, DATABASE_URL: upgUrl }, stdio: 'pipe' },
      );

      // Seed existing customer rows prior to upgrade
      const upgPrisma = new PrismaClient({ datasources: { db: { url: upgUrl } } });
      await upgPrisma.$connect();
      const user = await upgPrisma.user.create({
        data: { phoneNumber: '+919999000111', displayName: 'Legacy Owner' },
      });
      const ws = await upgPrisma.workspace.create({
        data: { name: 'Legacy Co', slug: 'legacy-upg', ownerId: user.id, createdBy: user.id, type: 'BUSINESS' },
      });
      await upgPrisma.workspaceSubscription.create({ data: { workspaceId: ws.id } });
      await upgPrisma.$disconnect();

      // Now upgrade through HEAD (95 migrations including Part 9 FK hardening & indexes)
      execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
        cwd: path.join(__dirname, '../..'),
        env: { ...process.env, DATABASE_URL: upgUrl },
        stdio: 'pipe',
      });

      const postPrisma = new PrismaClient({ datasources: { db: { url: upgUrl } } });
      await postPrisma.$connect();
      const keptWs = await postPrisma.workspace.findUnique({ where: { id: ws.id } });
      expect(keptWs?.name).toBe('Legacy Co');
      const keptSub = await postPrisma.workspaceSubscription.findUnique({ where: { workspaceId: ws.id } });
      expect(keptSub?.workspaceId).toBe(ws.id);
      await postPrisma.$disconnect();
    } finally {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      const adm2 = new Client({ connectionString: dbUrlFor('postgres') });
      await adm2.connect().catch(() => undefined);
      await adm2.query(`DROP DATABASE IF EXISTS "${upgDb}" WITH (FORCE)`).catch(() => undefined);
      await adm2.end().catch(() => undefined);
    }
  }, 120_000);

  it('protects billing, payroll, approvals, audit logs, and time entries from parent deletion while preserving valid cleanups', async () => {
    const owner = await prisma.user.create({
      data: { phoneNumber: '+919999000222', displayName: 'Protected Owner' },
    });
    const ws = await prisma.workspace.create({
      data: { name: 'Protected WS', slug: 'protected-ws', ownerId: owner.id, createdBy: owner.id, type: 'BUSINESS' },
    });
    const role = await prisma.role.create({
      data: { workspaceId: ws.id, name: 'Member', key: 'MEMBER_P9', scope: 'WORKSPACE' },
    });
    const status = await prisma.taskStatus.create({
      data: { workspaceId: ws.id, name: 'Todo', category: 'NOT_STARTED' },
    });

    // 1. Billing protection: subscription & invoice prevent accidental workspace deletion
    const sub = await prisma.workspaceSubscription.create({ data: { workspaceId: ws.id } });
    const inv = await prisma.workspaceInvoice.create({
      data: {
        workspaceId: ws.id,
        subscriptionId: sub.id,
        invoiceNumber: 'INV-P9-001',
        periodStart: new Date('2026-12-01'),
        periodEnd: new Date('2026-12-31'),
      },
    });
    await expect(prisma.workspace.delete({ where: { id: ws.id } })).rejects.toThrow();
    await expect(prisma.workspaceSubscription.delete({ where: { id: sub.id } })).rejects.toThrow();

    // 2. Payroll & employee protection: payslip & payroll run block deleting employee or workspace
    const empPaid = await prisma.employee.create({
      data: { workspaceId: ws.id, employeeCode: 'EMP-PAID', fullName: 'Paid Emp' },
    });
    const empDraft = await prisma.employee.create({
      data: { workspaceId: ws.id, employeeCode: 'EMP-DRAFT', fullName: 'Invited Draft' },
    });
    const membershipDraft = await prisma.workspaceMembership.create({
      data: {
        workspaceId: ws.id,
        userId: (
          await prisma.user.create({ data: { phoneNumber: '+919999000223', displayName: 'Draft User' } })
        ).id,
        roleId: role.id,
        status: 'INVITED',
      },
    });

    const run = await prisma.hrmsPayrollRun.create({
      data: {
        workspaceId: ws.id,
        runNumber: 'PR-P9-001',
        periodKey: '2026-11',
        periodStart: new Date('2026-11-01'),
        periodEnd: new Date('2026-11-30'),
        preparedById: owner.id,
        status: 'PAID',
      },
    });
    const runItem = await prisma.hrmsPayrollRunItem.create({
      data: {
        workspaceId: ws.id,
        payrollRunId: run.id,
        employeeId: empPaid.id,
        breakdownEncrypted: 'sealed-v1',
      },
    });
    await prisma.hrmsPayslip.create({
      data: {
        workspaceId: ws.id,
        payrollRunId: run.id,
        runItemId: runItem.id,
        employeeId: empPaid.id,
        payslipNumber: 'PS-P9-001',
        periodKey: '2026-11',
        periodStart: new Date('2026-11-01'),
        periodEnd: new Date('2026-11-30'),
        grossPay: 50000,
        totalDeductions: 5000,
        netPay: 45000,
        snapshotEncrypted: 'sealed',
        snapshotHash: 'hash-1',
      },
    });

    await expect(prisma.employee.delete({ where: { id: empPaid.id } })).rejects.toThrow();
    await expect(prisma.hrmsPayrollRun.delete({ where: { id: run.id } })).rejects.toThrow();

    // Legitimate cleanup of unactivated draft employee/membership still succeeds cleanly!
    await expect(prisma.employee.delete({ where: { id: empDraft.id } })).resolves.toBeTruthy();
    await expect(prisma.workspaceMembership.delete({ where: { id: membershipDraft.id } })).resolves.toBeTruthy();

    // 3. Approval & Audit history + SetNull behavior + TimeEntry protection
    const taskWithApproval = await prisma.task.create({
      data: {
        workspaceId: ws.id,
        title: 'Task With Approval',
        taskNumber: 1,
        taskKey: 'P9-1',
        statusId: status.id,
        createdBy: owner.id,
        ownerId: owner.id,
      },
    });
    const appReq = await prisma.approvalRequest.create({
      data: { workspaceId: ws.id, taskId: taskWithApproval.id, requestedById: owner.id },
    });
    const appDecision = await prisma.approvalDecision.create({
      data: { requestId: appReq.id, stageIndex: 0, approverId: owner.id, decision: 'APPROVE' },
    });
    const auditEntry = await prisma.approvalAuditLog.create({
      data: { workspaceId: ws.id, actorId: owner.id, requestId: appReq.id, action: 'APPROVED' },
    });
    // Deleting task sets ApprovalRequest.taskId -> null instead of cascading away approval history!
    await prisma.task.delete({ where: { id: taskWithApproval.id } });
    const reqAfterTaskDel = await prisma.approvalRequest.findUnique({ where: { id: appReq.id } });
    expect(reqAfterTaskDel).toBeTruthy();
    expect(reqAfterTaskDel?.taskId).toBeNull();
    // Deleting actor user OR parent approval request blocked by immutable ApprovalAuditLog / ApprovalDecision Restrict!
    await expect(prisma.user.delete({ where: { id: owner.id } })).rejects.toThrow();
    await expect(prisma.approvalRequest.delete({ where: { id: appReq.id } })).rejects.toThrow();
    expect(await prisma.approvalDecision.findUnique({ where: { id: appDecision.id } })).toBeTruthy();
    expect(await prisma.approvalAuditLog.findUnique({ where: { id: auditEntry.id } })).toBeTruthy();

    // 4. TimeEntry blocks accidental deletion of task or logger user; DataRetention blockedTaskRoots skips it
    const taskTimed = await prisma.task.create({
      data: {
        workspaceId: ws.id,
        title: 'Old Trashed Timed Task',
        taskNumber: 2,
        taskKey: 'P9-2',
        statusId: status.id,
        createdBy: owner.id,
        ownerId: owner.id,
        deletedAt: new Date('2024-01-01'),
      },
    });
    await prisma.timeEntry.create({
      data: { workspaceId: ws.id, taskId: taskTimed.id, userId: owner.id, startedAt: new Date('2024-01-01') },
    });
    await expect(prisma.task.delete({ where: { id: taskTimed.id } })).rejects.toThrow();

    const retention = new DataRetentionService(prisma as any, {} as any);
    const blockedSet = await (retention as any).blockedTaskRoots([taskTimed.id], new Date('2025-01-01'));
    expect(blockedSet.has(taskTimed.id)).toBe(true);
    expect(inv.invoiceNumber).toBe('INV-P9-001');
  });

  it('bounds Prisma pool concurrency cleanly and restores encrypted backup into an isolated DB', async () => {
    const prevDbUrl = process.env.DATABASE_URL;
    const sep = TEST_URL.includes('?') ? '&' : '?';
    const modRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useFactory({
        factory: () => {
          process.env.DATABASE_URL = `${TEST_URL}${sep}connection_limit=5&pool_timeout=10`;
          return new PrismaService();
        },
      })
      .compile();

    const app: INestApplication = modRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();

    const prismaSvc = app.get(PrismaService);
    try {
      expect(prismaSvc.getPoolConfig().connectionLimit).toBe(5);

      // Run 20 concurrent queries sharing pool limit=5
      await Promise.all(
        Array.from(
          { length: 20 },
          () => prismaSvc.$queryRaw`SELECT 1 AS ok FROM (SELECT pg_sleep(0.01)) AS _sleep`,
        ),
      );

      // Encrypt logical backup snapshot, decrypt & restore into an isolated scratch PostgreSQL DB
      const store = prisma as unknown as SettingsStore;
      const key = crypto.randomBytes(32);
      const userCount = await prisma.user.count();
      const wsCount = await prisma.workspace.count();
      const samplePayload = [
        'CREATE TABLE restored_snapshot (entity TEXT PRIMARY KEY, row_count INT NOT NULL);',
        `INSERT INTO restored_snapshot (entity, row_count) VALUES ('users', ${userCount}), ('workspaces', ${wsCount});`,
      ].join('\n');
      const encryptedChunks: Buffer[] = [];
      await pipeline(
        Readable.from([Buffer.concat([Buffer.from(samplePayload), DUMP_COMPLETE_MARKER])]),
        new CompletionMarkerStream(),
        new BackupEncryptStream(key),
        new Writable({
          write(c: Buffer, _e, cb) {
            encryptedChunks.push(c);
            cb();
          },
        }),
      );
      const encryptedBuf = Buffer.concat(encryptedChunks);
      const decrypted = decryptBackupBuffer(key, encryptedBuf);
      expect(decrypted.toString('utf8')).toBe(samplePayload);

      const probeDb = 'task_management_part9_restore_probe';
      const admin = new Client({ connectionString: dbUrlFor('postgres') });
      await admin.connect();
      await admin.query(`DROP DATABASE IF EXISTS "${probeDb}" WITH (FORCE)`);
      await admin.query(`CREATE DATABASE "${probeDb}"`);
      await admin.end();
      const probeClient = new Client({ connectionString: dbUrlFor(probeDb) });
      try {
        await probeClient.connect();
        await probeClient.query(decrypted.toString('utf8'));
        const restored = await probeClient.query(
          'SELECT entity, row_count FROM restored_snapshot ORDER BY entity ASC',
        );
        expect(restored.rows).toEqual([
          { entity: 'users', row_count: userCount },
          { entity: 'workspaces', row_count: wsCount },
        ]);
      } finally {
        await probeClient.end().catch(() => undefined);
        const dropAdmin = new Client({ connectionString: dbUrlFor('postgres') });
        await dropAdmin.connect().catch(() => undefined);
        await dropAdmin.query(`DROP DATABASE IF EXISTS "${probeDb}" WITH (FORCE)`).catch(() => undefined);
        await dropAdmin.end().catch(() => undefined);
      }

      const now = new Date();
      await recordBackupRun(store, {
        kind: 'db',
        status: 'SUCCESS',
        startedAt: now.toISOString(),
        finishedAt: now.toISOString(),
        objectKeys: ['db/daily/p9-test.dump.enc'],
        sizeBytes: encryptedBuf.length,
        sha256: crypto.createHash('sha256').update(encryptedBuf).digest('hex'),
      });
      await recordRestoreDrill(store, {
        status: 'PASSED',
        at: now.toISOString(),
        objectKey: 'db/daily/p9-test.dump.enc',
        detail: 'Isolated table/data restoration verified',
      });

      const ops = app.get(OperationsService);
      process.env.BACKUP_R2_BUCKET = 'part9-test-bucket';
      process.env.BACKUP_R2_ACCOUNT_ID = 'part9-test-acct';
      const health = await ops.health();
      expect(health.database.status).toBe('up');
      expect(health.database.maxConnections).toBeGreaterThan(0);
      expect(health.database.poolConfig.connectionLimit).toBe(5);
      expect(health.backup.verifiedRecoverable).toBe(true);
      expect(health.backup.rpoTargetHours).toBe(24);
      expect(health.backup.rtoTargetMinutes).toBe(45);
      expect(JSON.stringify(health)).not.toContain('task_secret_pass');

      // Seed expired outbox PROCESSING claim and verify live PG recovery
      const staleTime = new Date(Date.now() - 5 * 60_000);
      const ws = await prisma.workspace.findFirstOrThrow();
      const staleEv = await prisma.outboxEvent.create({
        data: {
          workspaceId: ws.id,
          eventType: 'p9.test',
          aggregateType: 'TASK',
          aggregateId: 'p9-1',
          payload: '{}',
          status: 'PROCESSING',
          updatedAt: staleTime,
        },
      });
      const rec = await ops.recoverStaleClaims(
        { userId: null, label: 'Part9Test' } as any,
        'Part 9 recovery test',
      );
      expect(rec.recovered.outbox).toBeGreaterThanOrEqual(1);
      const recoveredEv = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: staleEv.id } });
      expect(recoveredEv.status).toBe('PENDING');
    } finally {
      delete process.env.BACKUP_R2_BUCKET;
      delete process.env.BACKUP_R2_ACCOUNT_ID;
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      await prismaSvc.$disconnect().catch(() => undefined);
      await app.close();
    }
  }, 60_000);
});
