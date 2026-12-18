import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildCandidatePayslipNumber,
  classifyPayslipUniqueConstraintError,
  sanitizePayslipPdfFilename,
  sanitizePayslipToken,
} from '../../../src/modules/hrms/domain/payroll-payslip-identity';
import { HrmsPayrollRunsService } from '../../../src/modules/hrms/services/hrms-payroll-runs.service';

describe('PHX-024 Payslip Identity, Numbering & Collision Classification (Part 6.1 Unit)', () => {
  describe('Pure identity & numbering helpers', () => {
    it('generates distinct deterministic payslip numbers for regular, off-cycle, and replacement runs in the same month', () => {
      const reg = buildCandidatePayslipNumber({
        runNumber: 'PR-202611-01',
        employeeCode: 'EMP-001',
        runId: '11111111-aaaa-bbbb-cccc-111111111111',
      });
      const offCycle = buildCandidatePayslipNumber({
        runNumber: 'OC-202611-02',
        employeeCode: 'EMP-001',
        runId: '22222222-aaaa-bbbb-cccc-222222222222',
      });
      const replacement = buildCandidatePayslipNumber({
        runNumber: 'PR-202611-04',
        employeeCode: 'EMP-001',
        runId: '33333333-aaaa-bbbb-cccc-333333333333',
      });

      expect(reg).toBe('PS-PR-202611-01-EMP-001');
      expect(offCycle).toBe('PS-OC-202611-02-EMP-001');
      expect(replacement).toBe('PS-PR-202611-04-EMP-001');
      expect(new Set([reg, offCycle, replacement]).size).toBe(3);
    });

    it('derives deterministic fallback candidates anchored to immutable runId when visible numbers collide', () => {
      const runId = 'a1b2c3d4-9999-4444-8888-ffffffffffff';
      expect(
        buildCandidatePayslipNumber({ runNumber: 'PR-202611-01', employeeCode: 'EMP-001', runId, attempt: 0 }),
      ).toBe('PS-PR-202611-01-EMP-001');
      expect(
        buildCandidatePayslipNumber({ runNumber: 'PR-202611-01', employeeCode: 'EMP-001', runId, attempt: 1 }),
      ).toBe('PS-PR-202611-01-EMP-001-A1B2C3');
      expect(
        buildCandidatePayslipNumber({ runNumber: 'PR-202611-01', employeeCode: 'EMP-001', runId, attempt: 2 }),
      ).toBe('PS-PR-202611-01-EMP-001-A1B2C3-2');
    });

    it('sanitizes tokens and PDF filenames safely against traversal and whitespace', () => {
      expect(sanitizePayslipToken(' EMP / 001 ')).toBe('EMP-001');
      expect(sanitizePayslipPdfFilename('../PS-PR-202611-01-EMP-001')).toBe('PS-PR-202611-01-EMP-001.pdf');
      expect(sanitizePayslipPdfFilename('PS-PR-202611-01-EMP-001')).toBe('PS-PR-202611-01-EMP-001.pdf');
    });

    it('distinguishes same-issuance P2002 from visible-number P2002 and unrelated errors', () => {
      expect(
        classifyPayslipUniqueConstraintError({
          code: 'P2002',
          meta: { target: ['workspace_id', 'payslip_number'] },
        }),
      ).toBe('VISIBLE_NUMBER_COLLISION');

      expect(
        classifyPayslipUniqueConstraintError({
          code: 'P2002',
          meta: { target: ['run_item_id'] },
        }),
      ).toBe('SAME_ISSUANCE');

      expect(
        classifyPayslipUniqueConstraintError({
          code: 'P2002',
          meta: { target: ['workspace_id', 'payroll_run_id', 'employee_id'] },
        }),
      ).toBe('SAME_ISSUANCE');

      expect(
        classifyPayslipUniqueConstraintError({
          code: '23505',
          constraint: 'hrms_payslips_workspace_id_payslip_number_key',
        }),
      ).toBe('VISIBLE_NUMBER_COLLISION');

      expect(
        classifyPayslipUniqueConstraintError({
          code: '23505',
          constraint: 'hrms_payslips_workspace_id_payroll_run_id_employee_id_key',
        }),
      ).toBe('SAME_ISSUANCE');

      expect(classifyPayslipUniqueConstraintError({ code: 'P2025' })).toBe('OTHER');
    });
  });

  describe('Controlled P2002 collision & rollback handling inside finalizeRun', () => {
    const buildRunFixture = (runId: string, runNumber: string) => ({
      id: runId,
      workspaceId: 'ws-1',
      runNumber,
      runType: 'OFF_CYCLE',
      periodKey: '2026-11',
      periodStart: new Date('2026-11-01T00:00:00Z'),
      periodEnd: new Date('2026-11-30T23:59:59.999Z'),
      payDate: new Date('2026-11-30T00:00:00Z'),
      currency: 'INR',
      status: 'APPROVED',
      employeeCount: 1,
      lockedById: null,
      lockedAt: null,
      attendanceReconciledAt: new Date('2026-11-30T00:00:00Z'),
      totalGross: new Prisma.Decimal(5000),
      totalEarnings: new Prisma.Decimal(5000),
      totalDeductions: new Prisma.Decimal(0),
      totalStatutoryEmployee: new Prisma.Decimal(0),
      totalStatutoryEmployer: new Prisma.Decimal(0),
      totalReimbursements: new Prisma.Decimal(0),
      totalLoanRecovery: new Prisma.Decimal(0),
      totalArrears: new Prisma.Decimal(0),
      totalNetPay: new Prisma.Decimal(5000),
      totalCtcCost: new Prisma.Decimal(5000),
      items: [
        {
          id: 'item-1',
          employeeId: 'emp-1',
          calendarDays: new Prisma.Decimal(30),
          payableDays: new Prisma.Decimal(0),
          lopDays: new Prisma.Decimal(30),
          paidLeaveDays: new Prisma.Decimal(0),
          overtimeHours: new Prisma.Decimal(0),
          basicPay: new Prisma.Decimal(0),
          grossPay: new Prisma.Decimal(5000),
          totalEarnings: new Prisma.Decimal(5000),
          pfEmployee: new Prisma.Decimal(0),
          pfEmployer: new Prisma.Decimal(0),
          esiEmployee: new Prisma.Decimal(0),
          esiEmployer: new Prisma.Decimal(0),
          ptDeduction: new Prisma.Decimal(0),
          tdsDeduction: new Prisma.Decimal(0),
          otherDeductions: new Prisma.Decimal(0),
          loanRecovery: new Prisma.Decimal(0),
          reimbursements: new Prisma.Decimal(0),
          arrearsAmount: new Prisma.Decimal(0),
          leaveEncashmentAmount: new Prisma.Decimal(0),
          totalDeductions: new Prisma.Decimal(0),
          employerContributions: new Prisma.Decimal(0),
          netPay: new Prisma.Decimal(5000),
          ctcForPeriod: new Prisma.Decimal(5000),
          breakdownEncrypted: 'sealed-item',
          exceptions: [],
          employee: {
            id: 'emp-1',
            employeeCode: 'EMP-001',
            fullName: 'Alice',
            bankDetailsEncrypted: null,
            joiningDate: new Date('2026-01-01T00:00:00Z'),
            designation: 'Engineer',
            designationRef: null,
            department: { name: 'Engineering' },
            branch: { name: 'HQ', city: 'Bengaluru', state: 'KA' },
            legalEntity: { name: 'Acme Pvt Ltd', registrationNumber: null, taxId: null, address: null },
          },
        },
      ],
    });

    const buildCommonMocks = (tx: any) => {
      const access: any = {
        assertPayrollAccess: jest.fn().mockResolvedValue({ isOwner: true }),
        getSubscriptionState: jest.fn().mockResolvedValue({ features: { attendanceModuleSubscribed: false } }),
      };
      const statutory: any = {
        resolveEffectiveStatutoryRules: jest.fn().mockResolvedValue({ readiness: { ready: true } }),
        ensureSettings: jest.fn().mockResolvedValue({ autoPublishPayslipsOnFinalize: false }),
      };
      const audit: any = {
        log: jest.fn().mockResolvedValue(undefined),
        logInTx: jest.fn().mockResolvedValue(undefined),
        logSecondary: jest.fn().mockResolvedValue(undefined),
      };
      const secretBox: any = {
        seal: jest.fn().mockReturnValue('sealed-payslip'),
        open: jest.fn().mockReturnValue(JSON.stringify({ earnings: [], deductions: [] })),
      };
      const outbox: any = { recordEvent: jest.fn().mockResolvedValue(undefined) };
      const prisma: any = {
        $transaction: jest.fn(async (fn: any) => fn(tx)),
      };
      return {
        service: new HrmsPayrollRunsService(prisma, access, audit, secretBox, statutory, {} as any, undefined, undefined, undefined, outbox),
        audit,
        outbox,
      };
    };

    it('CT-05 (unit): recovers committed same-issuance payslip on P2002(run_item_id) without overwriting payslipNumber', async () => {
      const run = buildRunFixture('run-222222', 'OC-202611-02');
      const existingSameIssuance = {
        id: 'ps-existing-same',
        payslipNumber: 'PS-OC-202611-02-EMP-001',
        snapshotHash: 'abc123',
        payrollRunId: 'run-222222',
        employeeId: 'emp-1',
        runItemId: 'item-1',
      };
      const tx: any = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        $executeRawUnsafe: jest.fn().mockResolvedValue(1),
        hrmsPayrollRun: {
          findFirst: jest.fn().mockResolvedValue(run),
          update: jest.fn().mockImplementation(async ({ data }) => ({ ...run, ...data })),
        },
        hrmsAttendancePeriod: { findUnique: jest.fn().mockResolvedValue(null) },
        workspace: { findUnique: jest.fn().mockResolvedValue({ name: 'Acme', logoUrl: null }) },
        workspaceSettings: { findUnique: jest.fn().mockResolvedValue(null) },
        hrmsPayrollRunItem: { update: jest.fn().mockResolvedValue({}) },
        hrmsPayslip: {
          findFirst: jest
            .fn()
            .mockResolvedValueOnce(null) // initial check raced
            .mockResolvedValueOnce(existingSameIssuance), // recovery check after P2002
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockRejectedValue({
            code: 'P2002',
            meta: { target: ['run_item_id'] },
          }),
        },
        attendanceRecord: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
        hrmsAuditLog: { create: jest.fn().mockResolvedValue({}) },
        outboxEvent: { create: jest.fn().mockResolvedValue({}) },
      };

      const { service } = buildCommonMocks(tx);
      const res = await service.finalizeRun('approver-1', 'ws-1', 'run-222222');
      expect(res.status).toBe('FINALIZED');
      expect(tx.hrmsPayslip.create).toHaveBeenCalledTimes(1);
      expect(tx.$executeRawUnsafe).toHaveBeenCalledWith('ROLLBACK TO SAVEPOINT sp_payslip_0_0');
    });

    it('CT-06 (unit): never reuses an unrelated run payslip on P2002(workspace_id, payslip_number) and allocates deterministic fallback', async () => {
      const run = buildRunFixture('abcdef12-0000-4000-8000-000000000000', 'OC-202611-02');
      const createdPayloads: any[] = [];
      const tx: any = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        $executeRawUnsafe: jest.fn().mockResolvedValue(1),
        hrmsPayrollRun: {
          findFirst: jest.fn().mockResolvedValue(run),
          update: jest.fn().mockImplementation(async ({ data }) => ({ ...run, ...data })),
        },
        hrmsAttendancePeriod: { findUnique: jest.fn().mockResolvedValue(null) },
        workspace: { findUnique: jest.fn().mockResolvedValue({ name: 'Acme', logoUrl: null }) },
        workspaceSettings: { findUnique: jest.fn().mockResolvedValue(null) },
        hrmsPayrollRunItem: { update: jest.fn().mockResolvedValue({}) },
        hrmsPayslip: {
          findFirst: jest.fn().mockResolvedValue(null),
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest
            .fn()
            .mockRejectedValueOnce({
              code: 'P2002',
              meta: { target: ['workspace_id', 'payslip_number'] },
            })
            .mockImplementationOnce(async ({ data }) => {
              createdPayloads.push(data);
              return { id: data.id, payslipNumber: data.payslipNumber, snapshotHash: data.snapshotHash };
            }),
        },
        attendanceRecord: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
        hrmsAuditLog: { create: jest.fn().mockResolvedValue({}) },
        outboxEvent: { create: jest.fn().mockResolvedValue({}) },
      };

      const { service } = buildCommonMocks(tx);
      const res = await service.finalizeRun('approver-1', 'ws-1', run.id);
      expect(res.status).toBe('FINALIZED');
      expect(tx.hrmsPayslip.create).toHaveBeenCalledTimes(2);
      expect(createdPayloads[0].payslipNumber).toBe('PS-OC-202611-02-EMP-001-ABCDEF');
    });

    it('rejects inconsistent historical issuance mapping without overwriting or deleting records', async () => {
      const run = buildRunFixture('run-222222', 'OC-202611-02');
      const tx: any = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        hrmsPayrollRun: { findFirst: jest.fn().mockResolvedValue(run) },
        hrmsAttendancePeriod: { findUnique: jest.fn().mockResolvedValue(null) },
        workspace: { findUnique: jest.fn().mockResolvedValue({ name: 'Acme', logoUrl: null }) },
        workspaceSettings: { findUnique: jest.fn().mockResolvedValue(null) },
        hrmsPayrollRunItem: { update: jest.fn().mockResolvedValue({}) },
        hrmsPayslip: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'corrupt-ps',
            payslipNumber: 'PS-CORRUPT',
            snapshotHash: 'bad',
            payrollRunId: 'run-222222',
            employeeId: 'emp-1',
            runItemId: 'DIFFERENT-ITEM-ID',
          }),
        },
      };

      const { service } = buildCommonMocks(tx);
      await expect(service.finalizeRun('approver-1', 'ws-1', run.id)).rejects.toThrow(ConflictException);
    });
  });
});
