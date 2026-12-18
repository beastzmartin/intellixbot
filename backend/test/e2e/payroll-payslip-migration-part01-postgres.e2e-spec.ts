import { Prisma, PrismaClient } from '@prisma/client';
import { execFileSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { SecretBoxService } from '../../src/modules/auth/services/secret-box.service';
import { HrmsAuditService } from '../../src/modules/hrms/services/hrms-audit.service';
import { HrmsStatutoryService } from '../../src/modules/hrms/services/hrms-statutory.service';
import { HrmsCompensationService } from '../../src/modules/hrms/services/hrms-compensation.service';
import { HrmsPayrollRunsService } from '../../src/modules/hrms/services/hrms-payroll-runs.service';
import { HrmsPayrollPdfService } from '../../src/modules/hrms/services/hrms-payroll-pdf.service';
import { computeSnapshotHash } from '../../src/modules/hrms/domain/payroll-calculator';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';

jest.setTimeout(180000);

const MIGRATIONS_DIR = path.resolve(__dirname, '../../prisma/migrations');
const ROLLBACK_SQL_PATH = path.resolve(
  __dirname,
  '../../prisma/rollbacks/20270129000000_phx024_payslip_issuance_identity.down.sql',
);
const TARGET_MIGRATION = '20270129000000_phx024_payslip_issuance_identity';

function resolveBaseDbUrl(): string {
  const envFile = path.resolve(__dirname, '../../.env');
  const raw =
    process.env.TEST_DATABASE_URL ||
    (fs.existsSync(envFile)
      ? fs.readFileSync(envFile, 'utf8').match(/^DATABASE_URL=["']?([^"'\s]+)/m)?.[1] || ''
      : '');
  if (!raw) throw new Error('DATABASE_URL / TEST_DATABASE_URL not found');
  return raw;
}

describe('Project Phoenix Phase 06 Part 1 — Disposable PostgreSQL 16 Migration Rehearsal (MIG-01..MIG-10)', () => {
  const dbName = `phoenix_p06_part01_mig_${crypto.randomBytes(3).toString('hex')}_test`;
  let adminPrisma: PrismaClient;
  let dbPrisma: PrismaClient;
  let dbUrl: string;

  const execSingleStmtFile = async (client: PrismaClient, filePath: string) => {
    const sql = fs.readFileSync(filePath, 'utf8');
    await client.$executeRawUnsafe(sql);
  };

  beforeAll(async () => {
    const baseUrl = resolveBaseDbUrl();
    const adminUrl = baseUrl.replace(/\/[^/?]+(\?.*)?$/, '/postgres$1');
    dbUrl = baseUrl.replace(/\/[^/?]+(\?.*)?$/, `/${dbName}$1`);

    adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
    await adminPrisma.$connect();
    await adminPrisma.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);

    // Apply ALL migrations strictly BEFORE 20270129000000_phx024_payslip_issuance_identity
    const dirs = fs
      .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    const preMigrations = dirs.filter((d) => d < TARGET_MIGRATION);
    expect(preMigrations.length).toBeGreaterThanOrEqual(85);

    const combinedPreSql = preMigrations
      .map((dir) => {
        const sqlFile = path.join(MIGRATIONS_DIR, dir, 'migration.sql');
        return fs.existsSync(sqlFile) ? `-- ${dir}\n${fs.readFileSync(sqlFile, 'utf8')}\n` : '';
      })
      .join('\n');

    execFileSync(
      path.resolve(__dirname, '../../node_modules/.bin/prisma'),
      ['db', 'execute', '--stdin', '--url', dbUrl],
      {
        cwd: path.resolve(__dirname, '../..'),
        input: combinedPreSql,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );

    dbPrisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await dbPrisma.$connect();
  });

  afterAll(async () => {
    await dbPrisma?.$disconnect().catch(() => undefined);
    if (adminPrisma) {
      await adminPrisma
        .$executeRawUnsafe(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`,
        )
        .catch(() => undefined);
      await adminPrisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}"`).catch(() => undefined);
      await adminPrisma.$disconnect().catch(() => undefined);
    }
  });

  it('MIG-01..MIG-10: preserves historical published payslips, detects legacy duplicates without deletion, enforces uniqueness, allows post-migration off-cycle runs, and rehearses rollback DDL', async () => {
    const configMock: any = { get: () => 'phx024-mig-rehearsal-secret-key-32b!' };
    const secretBox = new SecretBoxService(configMock);
    const accessMock: any = {
      assertPayrollAccess: async () => ({
        state: { features: { attendanceModuleSubscribed: false } },
        scope: PermissionScope.ALL,
        roleKey: 'OWNER',
        isOwner: true,
        matchedPermission: PermissionKey.HRMS_PAYROLL_VIEW,
      }),
      getSubscriptionState: async () => ({ features: { attendanceModuleSubscribed: false } }),
      resolveVisibleEmployeeIds: async () => null,
      assertEmployeeInScope: async () => undefined,
    };
    const audit = new HrmsAuditService(dbPrisma as any);
    const statutory = new HrmsStatutoryService(dbPrisma as any, accessMock, audit);
    const compSvc = new HrmsCompensationService(dbPrisma as any, accessMock, audit, secretBox, statutory);
    const runsSvc = new HrmsPayrollRunsService(dbPrisma as any, accessMock, audit, secretBox, statutory, compSvc);
    const pdfSvc = new HrmsPayrollPdfService(dbPrisma as any, accessMock, audit, runsSvc, compSvc);

    // Seed pre-migration workspace, owner, employee, compensation, and historical published regular payslip (`PS-202610-EMP-001`)
    const owner = await dbPrisma.user.create({
      data: {
        phoneNumber: '+919800112233',
        displayName: 'Mig Owner',
        email: 'mig.owner@phx024.test',
        status: 'ACTIVE',
      },
    });
    const empUser = await dbPrisma.user.create({
      data: {
        phoneNumber: '+919800112244',
        displayName: 'Mig Employee',
        email: 'mig.emp@phx024.test',
        status: 'ACTIVE',
      },
    });
    const ws = await dbPrisma.workspace.create({
      data: {
        name: 'Migration Workspace',
        slug: 'mig-ws-phx024',
        type: 'ORGANIZATION',
        ownerId: owner.id,
        createdBy: owner.id,
        timezone: 'Asia/Kolkata',
      },
    });
    const emp = await dbPrisma.employee.create({
      data: {
        workspaceId: ws.id,
        userId: empUser.id,
        employeeCode: 'EMP-001',
        fullName: 'Historical Employee',
        email: 'mig.emp@phx024.test',
        status: 'ACTIVE',
        employmentType: 'FULL_TIME',
        joiningDate: new Date('2026-01-01T00:00:00Z'),
      },
    });
    await dbPrisma.hrmsPayrollSettings.create({
      data: {
        workspaceId: ws.id,
        currency: 'INR',
        lopDayBasis: 'CALENDAR_DAYS',
        roundingMode: 'TWO_DECIMALS',
        statutoryEnabled: false,
        requireStatutoryVerification: false,
        requireSeparateApprover: false,
        autoPublishPayslipsOnFinalize: false,
      },
    });
    await compSvc.assignOrReviseCompensation(owner.id, ws.id, {
      employeeId: emp.id,
      wageType: 'MONTHLY',
      currency: 'INR',
      annualCtc: 300000,
      monthlyGross: 25000,
      effectiveFrom: '2026-01-01',
      revisionType: 'INITIAL',
      revisionReason: 'Historical migration fixture',
      components: [
        {
          code: 'BASIC',
          name: 'Basic Salary',
          componentType: 'EARNING',
          subCategory: 'BASIC',
          calcMethod: 'FLAT_AMOUNT',
          value: 25000,
        },
      ],
    });

    // Historical pre-migration run + legacy format payslip (`PS-202610-EMP-001`)
    const legacyRun = await dbPrisma.hrmsPayrollRun.create({
      data: {
        workspaceId: ws.id,
        runNumber: 'PR-202610-01',
        runType: 'REGULAR',
        periodKey: '2026-10',
        periodStart: new Date('2026-10-01T00:00:00Z'),
        periodEnd: new Date('2026-10-31T23:59:59.999Z'),
        currency: 'INR',
        status: 'FINALIZED',
        employeeCount: 1,
        totalGross: new Prisma.Decimal('25000.00'),
        totalEarnings: new Prisma.Decimal('25000.00'),
        totalNetPay: new Prisma.Decimal('25000.00'),
        totalCtcCost: new Prisma.Decimal('25000.00'),
        preparedById: owner.id,
        approvedById: owner.id,
        finalizedById: owner.id,
        finalizedAt: new Date('2026-10-31T12:00:00Z'),
        snapshotHash: 'legacy-run-hash',
      },
    });
    const legacyItem = await dbPrisma.hrmsPayrollRunItem.create({
      data: {
        workspaceId: ws.id,
        payrollRunId: legacyRun.id,
        employeeId: emp.id,
        calendarDays: new Prisma.Decimal('31.00'),
        payableDays: new Prisma.Decimal('31.00'),
        lopDays: new Prisma.Decimal('0.00'),
        basicPay: new Prisma.Decimal('25000.00'),
        grossPay: new Prisma.Decimal('25000.00'),
        totalEarnings: new Prisma.Decimal('25000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('25000.00'),
        ctcForPeriod: new Prisma.Decimal('25000.00'),
        breakdownEncrypted: secretBox.seal(
          JSON.stringify({ earnings: [{ name: 'Basic Salary', amount: '25000.00' }], deductions: [] }),
          `hrms:${ws.id}:payroll:run_item:legacy`,
        ),
        isImmutable: true,
      },
    });
    const legacyPayslipId = crypto.randomUUID();
    const legacyPublishedAt = new Date('2026-10-31T15:00:00Z');
    const legacySnap = {
      payslipNumber: 'PS-202610-EMP-001',
      runNumber: 'PR-202610-01',
      runType: 'REGULAR',
      periodKey: '2026-10',
      currency: 'INR',
      branding: { workspaceName: 'Migration Workspace', legalEntityName: 'Migration Workspace' },
      employee: { id: emp.id, employeeCode: 'EMP-001', fullName: 'Historical Employee' },
      attendance: { payableDays: '31.00', lopDays: '0.00' },
      totals: { totalEarnings: '25000.00', totalDeductions: '0.00', netPay: '25000.00', reimbursements: '0.00' },
      earnings: [{ name: 'Basic Salary', amount: '25000.00' }],
      deductions: [],
      employerContributions: [],
      reimbursements: [],
    };
    const legacyHash = computeSnapshotHash(legacySnap);
    await dbPrisma.hrmsPayslip.create({
      data: {
        id: legacyPayslipId,
        workspaceId: ws.id,
        payrollRunId: legacyRun.id,
        runItemId: legacyItem.id,
        employeeId: emp.id,
        payslipNumber: 'PS-202610-EMP-001',
        periodKey: '2026-10',
        periodStart: new Date('2026-10-01T00:00:00Z'),
        periodEnd: new Date('2026-10-31T23:59:59.999Z'),
        currency: 'INR',
        grossPay: new Prisma.Decimal('25000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('25000.00'),
        snapshotEncrypted: secretBox.seal(
          JSON.stringify(legacySnap),
          `hrms:${ws.id}:payroll:payslip:${legacyPayslipId}`,
        ),
        snapshotHash: legacyHash,
        isPublished: true,
        publishedAt: legacyPublishedAt,
        publishedById: owner.id,
      },
    });

    // Capture pre-migration PDF retrieval baseline
    const pdfPre = await pdfSvc.generatePayslipPdf(owner.id, ws.id, legacyPayslipId);
    expect(pdfPre.filename).toBe('PS-202610-EMP-001.pdf');
    expect(pdfPre.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // --- MIG-07: Verify unresolved historical duplicates are identified & fail migration WITHOUT silently deleting records ---
    // Temporarily seed a second synthetic employee & bad duplicate row sharing (workspace_id, payroll_run_id, employee_id)
    // via a second run item on another run? Even simpler: pre-migration has no (workspace_id, payroll_run_id, employee_id) unique constraint,
    // so create a second run item on a scratch run and point a bad payslip's payroll_run_id to legacyRun.id to simulate legacy corruption!
    const scratchRun = await dbPrisma.hrmsPayrollRun.create({
      data: {
        workspaceId: ws.id,
        runNumber: 'SCRATCH-202610-99',
        runType: 'CORRECTION',
        periodKey: '2026-10',
        periodStart: new Date('2026-10-01T00:00:00Z'),
        periodEnd: new Date('2026-10-31T23:59:59.999Z'),
        status: 'FINALIZED',
        preparedById: owner.id,
      },
    });
    const scratchItem = await dbPrisma.hrmsPayrollRunItem.create({
      data: {
        workspaceId: ws.id,
        payrollRunId: scratchRun.id,
        employeeId: emp.id,
        grossPay: new Prisma.Decimal('100.00'),
        totalEarnings: new Prisma.Decimal('100.00'),
        netPay: new Prisma.Decimal('100.00'),
        ctcForPeriod: new Prisma.Decimal('100.00'),
        breakdownEncrypted: 'scratch',
        isImmutable: true,
      },
    });
    const corruptDup = await dbPrisma.hrmsPayslip.create({
      data: {
        workspaceId: ws.id,
        payrollRunId: legacyRun.id, // Corrupt duplicate (workspaceId, payrollRunId, employeeId)
        runItemId: scratchItem.id,
        employeeId: emp.id,
        payslipNumber: 'PS-CORRUPT-DUP',
        periodKey: '2026-10',
        periodStart: new Date('2026-10-01T00:00:00Z'),
        periodEnd: new Date('2026-10-31T23:59:59.999Z'),
        currency: 'INR',
        grossPay: new Prisma.Decimal('100.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('100.00'),
        snapshotEncrypted: 'corrupt',
        snapshotHash: 'corrupt',
        isPublished: false,
      },
    });

    // Read-only preflight query identifies the exact duplicate without deleting anything
    const detectedDups = await dbPrisma.$queryRaw<Array<{ c: number }>>`
      SELECT COUNT(*)::int AS c FROM hrms_payslips GROUP BY workspace_id, payroll_run_id, employee_id HAVING COUNT(*) > 1
    `;
    expect(detectedDups).toHaveLength(1);
    expect(detectedDups[0].c).toBe(2);

    const targetSqlFile = path.join(MIGRATIONS_DIR, TARGET_MIGRATION, 'migration.sql');
    // Applying migration while duplicate exists MUST fail cleanly without deleting any row
    await expect(execSingleStmtFile(dbPrisma, targetSqlFile)).rejects.toThrow();
    expect(await dbPrisma.hrmsPayslip.count({ where: { workspaceId: ws.id } })).toBe(2);

    // Operator reconciles synthetic corrupt duplicate in fixture, then forward migration succeeds cleanly
    await dbPrisma.hrmsPayslip.delete({ where: { id: corruptDup.id } });
    await dbPrisma.hrmsPayrollRunItem.delete({ where: { id: scratchItem.id } });
    await dbPrisma.hrmsPayrollRun.delete({ where: { id: scratchRun.id } });

    await execSingleStmtFile(dbPrisma, targetSqlFile);

    // --- MIG-01, MIG-02, MIG-03, MIG-04, MIG-10: Historical published payslip completely unchanged & PDF still works ---
    const legacyAfter = await dbPrisma.hrmsPayslip.findUnique({ where: { id: legacyPayslipId } });
    expect(legacyAfter).toBeTruthy();
    expect(legacyAfter!.payslipNumber).toBe('PS-202610-EMP-001');
    expect(legacyAfter!.netPay.toFixed(2)).toBe('25000.00');
    expect(legacyAfter!.employeeId).toBe(emp.id);
    expect(legacyAfter!.payrollRunId).toBe(legacyRun.id);
    expect(legacyAfter!.publishedAt!.toISOString()).toBe(legacyPublishedAt.toISOString());
    expect(legacyAfter!.snapshotHash).toBe(legacyHash);

    const pdfPost = await pdfSvc.generatePayslipPdf(owner.id, ws.id, legacyPayslipId);
    expect(pdfPost.filename).toBe('PS-202610-EMP-001.pdf');
    expect(pdfPost.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // --- MIG-05 & MIG-08: New legitimate off-cycle run in 2026-10 issues distinct payslip & coexists with legacy format ---
    const ocRun = await runsSvc.createRun(owner.id, ws.id, {
      periodKey: '2026-10',
      runType: 'OFF_CYCLE',
      employeeIds: [emp.id],
      notes: 'Post-migration off-cycle bonus',
    });
    await runsSvc.addAdjustment(owner.id, ws.id, ocRun.id, {
      employeeId: emp.id,
      adjustmentType: 'LOP_DAYS_OVERRIDE',
      label: 'Off-cycle zero base days',
      amount: 31,
      reason: 'Bonus only',
    });
    await runsSvc.addAdjustment(owner.id, ws.id, ocRun.id, {
      employeeId: emp.id,
      adjustmentType: 'EARNING',
      label: 'Diwali Bonus',
      amount: 5000,
      reason: 'Post-migration off-cycle bonus',
    });
    await runsSvc.submitForApproval(owner.id, ws.id, ocRun.id);
    await runsSvc.approveRun(owner.id, ws.id, ocRun.id);
    const ocFin = await runsSvc.finalizeRun(owner.id, ws.id, ocRun.id);
    expect(ocFin.status).toBe('FINALIZED');
    await runsSvc.publishRunPayslips(owner.id, ws.id, ocRun.id);

    const allSlips = await runsSvc.listPayslips(owner.id, ws.id, { periodKey: '2026-10' });
    expect(allSlips.items).toHaveLength(2);
    expect(allSlips.items.map((x: any) => x.payslipNumber).sort()).toEqual(
      ['PS-202610-EMP-001', `PS-${ocRun.runNumber}-EMP-001`].sort(),
    );

    // --- MIG-06: Database rejects duplicate (workspace_id, payroll_run_id, employee_id) ---
    const secondRun = await dbPrisma.hrmsPayrollRun.create({
      data: {
        workspaceId: ws.id,
        runNumber: 'TMP-DUP-CHECK',
        runType: 'OFF_CYCLE',
        periodKey: '2026-10',
        periodStart: new Date('2026-10-01T00:00:00Z'),
        periodEnd: new Date('2026-10-31T23:59:59.999Z'),
        status: 'FINALIZED',
        preparedById: owner.id,
      },
    });
    const secondItem = await dbPrisma.hrmsPayrollRunItem.create({
      data: {
        workspaceId: ws.id,
        payrollRunId: secondRun.id,
        employeeId: emp.id,
        grossPay: new Prisma.Decimal('1.00'),
        totalEarnings: new Prisma.Decimal('1.00'),
        netPay: new Prisma.Decimal('1.00'),
        ctcForPeriod: new Prisma.Decimal('1.00'),
        breakdownEncrypted: 'tmp',
        isImmutable: true,
      },
    });
    await expect(
      dbPrisma.hrmsPayslip.create({
        data: {
          workspaceId: ws.id,
          payrollRunId: ocRun.id, // Duplicate (workspaceId, payrollRunId, employeeId)
          runItemId: secondItem.id,
          employeeId: emp.id,
          payslipNumber: 'PS-DIFFERENT-VISIBLE-NUMBER',
          periodKey: '2026-10',
          periodStart: new Date('2026-10-01T00:00:00Z'),
          periodEnd: new Date('2026-10-31T23:59:59.999Z'),
          currency: 'INR',
          grossPay: new Prisma.Decimal('1.00'),
          totalDeductions: new Prisma.Decimal('0.00'),
          netPay: new Prisma.Decimal('1.00'),
          snapshotEncrypted: 'tmp',
          snapshotHash: 'tmp',
          isPublished: false,
        },
      }),
    ).rejects.toThrow(/Unique constraint|hrms_payslips_workspace_id_payroll_run_id_employee_id_key/i);

    // --- MIG-09 / Rollback DDL rehearsal: index drop preserves all 2 payslips cleanly ---
    await execSingleStmtFile(dbPrisma, ROLLBACK_SQL_PATH);
    expect(await dbPrisma.hrmsPayslip.count({ where: { workspaceId: ws.id } })).toBe(2);
    // Re-apply forward migration cleanly (restartability)
    await execSingleStmtFile(dbPrisma, targetSqlFile);
    expect(await dbPrisma.hrmsPayslip.count({ where: { workspaceId: ws.id } })).toBe(2);
  });
});
