import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  assertPayrollMakerCheckerIndependence,
  assertRetroReviewPayloadMatches,
  computeRetroReviewPayloadHash,
  deterministicPayrollEventId,
} from '../../../src/modules/hrms/domain/payroll-maker-checker';
import { HrmsPayrollRunsService } from '../../../src/modules/hrms/services/hrms-payroll-runs.service';

describe('PHX-025 Payroll Maker-Checker, Payload Binding & Independence (Part 6.2 Unit)', () => {
  describe('Pure domain helpers (payroll-maker-checker.ts)', () => {
    it('blocks same-person initiator self-approval regardless of role and blocks affected employee conflict-of-interest', () => {
      expect(() =>
        assertPayrollMakerCheckerIndependence({
          actorId: 'user-a',
          initiatorIds: ['user-a'],
          affectedEmployeeUserIds: ['user-e'],
          operation: 'decideRetroAdjustment',
        }),
      ).toThrow(ForbiddenException);

      expect(() =>
        assertPayrollMakerCheckerIndependence({
          actorId: 'user-e',
          initiatorIds: ['user-a'],
          affectedEmployeeUserIds: ['user-e'],
          operation: 'decideRetroAdjustment',
        }),
      ).toThrow(ForbiddenException);

      expect(() =>
        assertPayrollMakerCheckerIndependence({
          actorId: 'user-b',
          initiatorIds: ['user-a'],
          affectedEmployeeUserIds: ['user-e'],
          operation: 'decideRetroAdjustment',
        }),
      ).not.toThrow();
    });

    it('computes deterministic Decimal-normalized payload hashes and detects concurrent edits (RETRO-08)', () => {
      const base = {
        employeeId: 'emp-1',
        sourcePeriodKey: '2026-11',
        targetPeriodKey: '2026-12',
        deltaCategory: 'SALARY_REVISION',
        deltaPayableDays: new Prisma.Decimal('0.2500'),
        deltaLopDays: new Prisma.Decimal('-0.2500'),
        deltaOvertimeHours: new Prisma.Decimal('1.50'),
        deltaAmount: new Prisma.Decimal('2000.25'),
        reversalOfId: null,
      };
      const hash1 = computeRetroReviewPayloadHash(base);
      const hash2 = computeRetroReviewPayloadHash({
        ...base,
        deltaPayableDays: 0.25,
        deltaAmount: '2000.2500',
      });
      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64);

      expect(() =>
        assertRetroReviewPayloadMatches(base, {
          expectedReviewHash: hash1,
          expectedDeltaAmount: 2000.25,
          expectedDeltaPayableDays: 0.25,
        }),
      ).not.toThrow();

      expect(() =>
        assertRetroReviewPayloadMatches(
          { ...base, deltaAmount: new Prisma.Decimal('20000.00') },
          { expectedReviewHash: hash1 },
        ),
      ).toThrow(ConflictException);

      expect(() =>
        assertRetroReviewPayloadMatches(
          { ...base, deltaAmount: new Prisma.Decimal('20000.00') },
          { expectedDeltaAmount: 2000.25 },
        ),
      ).toThrow(ConflictException);
    });

    it('produces deterministic UUID-shaped event IDs per logical operation', () => {
      const id1 = deterministicPayrollEventId('hrms.payroll.retro_decided', 'ws-1', 'adj-1');
      const id2 = deterministicPayrollEventId('hrms.payroll.retro_decided', 'ws-1', 'adj-1');
      const id3 = deterministicPayrollEventId('hrms.payroll.retro_decided', 'ws-1', 'adj-2');
      expect(id1).toBe(id2);
      expect(id1).not.toBe(id3);
      expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    });
  });

  describe('Service-level maker-checker guards without implicit owner bypass', () => {
    it('blocks workspace owner from self-approving their own payroll run when requireSeparateApprover=true (MC-09)', async () => {
      const prismaMock: any = {
        hrmsPayrollRun: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'run-owner-1',
            workspaceId: 'ws-1',
            runType: 'REGULAR',
            runNumber: 'PR-202611-01',
            periodKey: '2026-11',
            periodEnd: new Date('2026-11-30T23:59:59.999Z'),
            status: 'PENDING_APPROVAL',
            preparedById: 'owner-user-1',
          }),
        },
      };
      const accessMock: any = {
        assertPayrollAccess: jest.fn().mockResolvedValue({ isOwner: true, scope: 'ALL' }),
      };
      const statutoryMock: any = {
        ensureSettings: jest.fn().mockResolvedValue({ requireSeparateApprover: true }),
        resolveEffectiveStatutoryRules: jest.fn(),
      };
      const service = new HrmsPayrollRunsService(
        prismaMock,
        accessMock,
        { log: jest.fn(), logInTx: jest.fn() } as any,
        {} as any,
        statutoryMock,
        {} as any,
      );

      await expect(service.approveRun('owner-user-1', 'ws-1', 'run-owner-1')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('rejects invalid decision values on decideRetroAdjustment and decideRunReversal', async () => {
      const service = new HrmsPayrollRunsService(
        {} as any,
        { assertPayrollAccess: jest.fn() } as any,
        { log: jest.fn(), logInTx: jest.fn() } as any,
        {} as any,
        {} as any,
        {} as any,
      );

      await expect(
        service.decideRetroAdjustment('user-b', 'ws-1', 'adj-1', 'FORCE_APPROVE' as any),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.decideRunReversal('user-b', 'ws-1', 'rev-1', { decision: 'AUTO' as any }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
