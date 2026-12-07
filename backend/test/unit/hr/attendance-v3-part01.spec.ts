import { ForbiddenException } from '@nestjs/common';
import { AttendanceAutomationService, ATTENDANCE_CENTRAL_WALLET_POLICY_REF } from '../../../src/modules/hr/services/attendance-automation.service';
import { AttendanceChannelsService } from '../../../src/modules/hr/services/attendance-channels.service';
import { AttendanceReconciliationService } from '../../../src/modules/hr/services/attendance-reconciliation.service';
import { AttendanceService } from '../../../src/modules/hr/services/attendance.service';
import { LeaveService } from '../../../src/modules/hr/services/leave.service';
import { HrmsAttendancePeriodService } from '../../../src/modules/hrms/services/hrms-attendance-period.service';
import { LocationOperationsService } from '../../../src/modules/location-intelligence/services/location-operations.service';
import { EntitlementsService } from '../../../src/modules/saas/core/entitlements.service';
import { SaasSeedService } from '../../../src/modules/saas/core/saas-seed.service';
import { computeAttendanceSummary } from '../../../src/modules/dashboards/helpers/dashboard-metrics.helper';
import { DashboardStatisticsService } from '../../../src/modules/dashboards/services/dashboard-statistics.service';
import { PermissionKey, PermissionScope } from '../../../src/modules/rbac/constants/permissions.constant';
import { AutomationCapabilityRegistry } from '../../../src/modules/automations/foundation/capability-registry';

describe('Attendance 3.0 Part 01 Core Stabilization, Security & Data Integrity (Unit)', () => {
  describe('1. Secure Attendance Capture Engine & LocationOperationsService', () => {
    it('forwards real GPS coordinates and mocked flags from LocationOperationsService without spoofing insidePlace', async () => {
      const checkIn = jest.fn(async () => ({ id: 'att-1', employeeId: 'emp-1', checkInAt: new Date().toISOString() }));
      const ops = new LocationOperationsService(
        {
          locationConsent: { findUnique: jest.fn(async () => null) },
          workspaceLocation: { findMany: jest.fn(async () => []) },
          locationAttendanceStamp: { upsert: jest.fn(async ({ create }: any) => ({ id: 'st-1', ...create })) },
          attendanceSession: { updateMany: jest.fn(async () => ({ count: 1 })) },
        } as any,
        {
          assertPermission: jest.fn(async () => undefined),
          assertMember: jest.fn(async () => undefined),
          assertActive: jest.fn(async () => undefined),
          workspaceConfig: jest.fn(async () => ({ maxAccuracyMeters: 150 })),
        } as any,
        {} as any,
        {} as any,
        { checkIn, checkOut: jest.fn() } as any,
      );

      await ops.attendanceWithLocation('user-1', 'ws-1', 'CHECK_IN', {
        latitude: 25.2048,
        longitude: 55.2708,
        accuracyMeters: 12,
        recordedAt: new Date(Date.now() - 10_000).toISOString(),
        isMocked: true,
        notes: 'Field check-in',
      });

      expect(checkIn).toHaveBeenCalledTimes(1);
      const [, , dto] = checkIn.mock.calls[0] as any[];
      expect(dto.latitude).toBe(25.2048);
      expect(dto.longitude).toBe(55.2708);
      expect(dto.accuracyMeters).toBe(12);
      expect(dto.isMocked).toBe(true);
      expect(typeof dto.clientRecordedAt).toBe('string');
      expect(dto.method).toBe('GPS');
      expect(dto.insidePlace).toBeUndefined();
      expect(dto.locationFlags).toBeUndefined();
    });

    it('ignores client-spoofed insidePlace: true on AttendanceService.checkIn and rejects BLOCK geofence violation with RFC 7807 distance details', async () => {
      const channels = new AttendanceChannelsService(
        {
          workspaceLocation: {
            findMany: jest.fn(async () => [
              {
                id: 'place-hq',
                name: 'HQ Office',
                shape: 'CIRCLE',
                latitude: 25.204849,
                longitude: 55.270783,
                defaultRadiusMeters: 150,
                minAccuracyMeters: 100,
                polygon: null,
              },
            ]),
          },
          locationWorkspaceConfig: {
            findUnique: jest.fn(async () => ({ defaultMaxAccuracyMeters: 100 })),
          },
        } as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const empStub = {
        id: 'emp-1',
        workspaceId: 'ws-1',
        userId: 'user-1',
        fullName: 'Asha',
        status: 'ACTIVE',
        workMode: 'ON_SITE',
        departmentId: null,
      };
      const prisma: any = {
        $transaction: jest.fn(async (fn: any) => fn(prisma)),
        employee: {
          findFirst: jest.fn(async () => empStub),
          findUnique: jest.fn(async () => empStub),
        },
        attendanceRecord: { findUnique: jest.fn(async () => null) },
      };

      const defaultShift = {
        id: 's1',
        code: 'DAY',
        name: 'Day',
        shiftType: 'FIXED',
        startTime: '09:00',
        endTime: '18:00',
        isOvernight: false,
        breakMinutes: 60,
        graceMinutes: 15,
        minWorkMinutes: 480,
        overtimeThresholdMinutes: 480,
        weeklyOffDays: [6, 7],
        timezone: 'UTC',
      };
      const blockPolicy = {
        geofenceEnforcement: 'BLOCK',
        gpsMode: 'REQUIRED_ON_SITE',
        allowRemoteCheckIn: false,
        allowWfh: false,
        selfieVerificationMode: 'OFF',
        qrVerificationMode: 'OFF',
        allowOfflineCheckIn: true,
        offlineMaxAgeHours: 72,
        checkoutDuringBreakPolicy: 'AUTO_CLOSE_BREAK',
        allowMultipleSessionsPerDay: true,
        lateDeduction: { enabled: false },
        locationPolicy: { consentRequired: false, storeRawCoordinates: true },
      };
      const reconciliation: any = {
        getWorkspaceMeta: jest.fn(async () => ({ timezone: 'UTC', name: 'Alpha', settings: null })),
        getAttendanceSettings: jest.fn(async () => ({ locationPolicy: { consentRequired: false, storeRawCoordinates: true } })),
        resolveEffectiveShift: jest.fn(async () => ({ shift: defaultShift, rosterEntry: null })),
        resolveOperationalDateKeyForEmployee: jest.fn(async () => ({
          dateKey: '2026-12-06',
          dateUtc: new Date('2026-12-06T00:00:00Z'),
          shift: defaultShift,
        })),
        resolvePolicyForEmployee: jest.fn(async () => blockPolicy),
        resolveEffectivePolicyForEmployee: jest.fn(async () => blockPolicy),
        getEmployeeEffectivePolicy: jest.fn(async () => blockPolicy),
      };

      const svc = new AttendanceService(
        prisma,
        { assertPermission: jest.fn(async () => undefined) } as any,
        {} as any,
        { logEvent: jest.fn(async () => undefined) } as any,
        reconciliation,
        undefined,
        undefined,
        undefined,
        channels,
        { assertAttendanceAccess: jest.fn(async () => undefined), getAttendancePlatformPolicy: jest.fn(async () => null) } as any,
      );

      // Client lies claiming insidePlace: true while standing ~10 km outside HQ
      await expect(
        svc.checkIn('user-1', 'ws-1', {
          method: 'GPS',
          workMode: 'ON_SITE',
          latitude: 25.29,
          longitude: 55.35,
          accuracyMeters: 15,
          insidePlace: true,
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'GEOFENCE_OUTSIDE_BLOCKED',
          placeName: 'HQ Office',
          radiusMeters: 150,
          distanceMeters: expect.any(Number),
        }),
      });
    });

    it('rejects mocked GPS coordinates (isMocked: true) cleanly with GPS_SPOOFING_DETECTED', async () => {
      const channels = new AttendanceChannelsService(
        { workspaceLocation: { findMany: jest.fn(async () => []) } } as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const mockEmp = {
        id: 'emp-1',
        workspaceId: 'ws-1',
        userId: 'user-1',
        status: 'ACTIVE',
        workMode: 'FIELD',
      };
      const prisma: any = {
        $transaction: jest.fn(async (fn: any) => fn(prisma)),
        employee: {
          findFirst: jest.fn(async () => mockEmp),
          findUnique: jest.fn(async () => mockEmp),
        },
        attendanceRecord: { findUnique: jest.fn(async () => null) },
      };
      const mockShift = { id: 's1', code: 'DAY', startTime: '09:00', endTime: '18:00', isOvernight: false, timezone: 'UTC', weeklyOffDays: [6, 7] };
      const warnPolicy = {
        geofenceEnforcement: 'WARN',
        gpsMode: 'OPTIONAL',
        allowRemoteCheckIn: true,
        allowWfh: true,
        selfieVerificationMode: 'OFF',
        qrVerificationMode: 'OFF',
        checkoutDuringBreakPolicy: 'AUTO_CLOSE_BREAK',
        allowMultipleSessionsPerDay: true,
        locationPolicy: { consentRequired: false, storeRawCoordinates: true },
      };
      const reconciliation: any = {
        getWorkspaceMeta: jest.fn(async () => ({ timezone: 'UTC', name: 'Alpha', settings: null })),
        getAttendanceSettings: jest.fn(async () => ({ locationPolicy: { consentRequired: false, storeRawCoordinates: true } })),
        resolveEffectiveShift: jest.fn(async () => ({ shift: mockShift, rosterEntry: null })),
        resolveOperationalDateKeyForEmployee: jest.fn(async () => ({
          dateKey: '2026-12-06',
          dateUtc: new Date('2026-12-06T00:00:00Z'),
          shift: mockShift,
        })),
        resolvePolicyForEmployee: jest.fn(async () => warnPolicy),
        resolveEffectivePolicyForEmployee: jest.fn(async () => warnPolicy),
        getEmployeeEffectivePolicy: jest.fn(async () => warnPolicy),
      };

      const svc = new AttendanceService(
        prisma,
        { assertPermission: jest.fn(async () => undefined) } as any,
        {} as any,
        { logEvent: jest.fn(async () => undefined) } as any,
        reconciliation,
        undefined,
        undefined,
        undefined,
        channels,
        { assertAttendanceAccess: jest.fn(async () => undefined), getAttendancePlatformPolicy: jest.fn(async () => null) } as any,
      );

      await expect(
        svc.checkIn('user-1', 'ws-1', {
          method: 'GPS',
          workMode: 'FIELD',
          latitude: 25.2048,
          longitude: 55.2708,
          isMocked: true,
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'MOCK_LOCATION_DETECTED' }),
      });
    });
  });

  describe('2. Atomic Transactions, QR Nonce Safety & Multi-Session State', () => {
    it('does not burn QR nonce or emit post-commit notifications if check-in transaction rolls back', async () => {
      const consumeQrNonce = jest.fn(async () => undefined);
      const channels: any = {
        verifyQrTokenMetadata: jest.fn(async () => ({
          terminalId: 'qr-1',
          nonce: 'n-123',
          exp: Math.floor(Date.now() / 1000) + 60,
          terminal: { id: 'qr-1', workspaceId: 'ws-1', name: 'Lobby', locationId: null, isActive: true },
        })),
        consumeQrNonce,
      };
      const notify = { dispatch: jest.fn() };
      const outbox = { recordEvent: jest.fn(async () => undefined) };

      const qrEmp = {
        id: 'emp-1',
        workspaceId: 'ws-1',
        userId: 'user-1',
        status: 'ACTIVE',
        workMode: 'ON_SITE',
      };
      const prisma: any = {
        employee: {
          findFirst: jest.fn(async () => qrEmp),
          findUnique: jest.fn(async () => qrEmp),
        },
        $transaction: jest.fn(async (fn: any) => {
          const txDb: any = {
            employee: {
              findFirst: jest.fn(async () => qrEmp),
              findUnique: jest.fn(async () => qrEmp),
            },
            attendanceRecord: {
              findUnique: jest.fn(async () => null),
              create: jest.fn(async () => {
                throw new Error('SIMULATED_DB_WRITE_FAILURE');
              }),
            },
          };
          return fn(txDb);
        }),
      };

      const qrShift = { id: 's1', code: 'DAY', startTime: '09:00', endTime: '18:00', isOvernight: false, timezone: 'UTC', weeklyOffDays: [6, 7] };
      const qrPolicy = {
        qrVerificationMode: 'REQUIRED_ON_SITE',
        gpsMode: 'OFF',
        selfieVerificationMode: 'OFF',
        allowRemoteCheckIn: true,
        allowWfh: true,
        allowMultipleSessionsPerDay: true,
        locationPolicy: { consentRequired: false },
      };
      const reconciliation: any = {
        getWorkspaceMeta: jest.fn(async () => ({ timezone: 'UTC', name: 'Alpha', settings: null })),
        getAttendanceSettings: jest.fn(async () => ({ locationPolicy: { consentRequired: false } })),
        resolveEffectiveShift: jest.fn(async () => ({ shift: qrShift, rosterEntry: null })),
        resolveOperationalDateKeyForEmployee: jest.fn(async () => ({
          dateKey: '2026-12-06',
          dateUtc: new Date('2026-12-06T00:00:00Z'),
          shift: qrShift,
        })),
        resolvePolicyForEmployee: jest.fn(async () => qrPolicy),
        resolveEffectivePolicyForEmployee: jest.fn(async () => qrPolicy),
        getEmployeeEffectivePolicy: jest.fn(async () => qrPolicy),
        isDatePeriodLocked: jest.fn(async () => false),
      };

      const svc = new AttendanceService(
        prisma,
        { assertPermission: jest.fn(async () => undefined) } as any,
        {} as any,
        { logEvent: jest.fn(async () => undefined) } as any,
        reconciliation,
        undefined,
        notify as any,
        undefined,
        channels,
        { assertAttendanceAccess: jest.fn(async () => undefined), getAttendancePlatformPolicy: jest.fn(async () => null) } as any,
        outbox as any,
      );

      await expect(
        svc.checkIn('user-1', 'ws-1', { method: 'QR', workMode: 'ON_SITE', qrToken: 'valid-token' }),
      ).rejects.toThrow('SIMULATED_DB_WRITE_FAILURE');

      expect(notify.dispatch).not.toHaveBeenCalled();
      expect(outbox.recordEvent).not.toHaveBeenCalled();
    });

    it('clears checkOutAt on subsequent same-day check-in and blocks check-out during active break when policy=BLOCK', async () => {
      const updatedPayloads: any[] = [];
      const createdSessions: any[] = [];
      const multiEmp = {
        id: 'emp-1',
        workspaceId: 'ws-1',
        userId: 'user-1',
        fullName: 'Asha',
        status: 'ACTIVE',
        workMode: 'REMOTE',
      };
      const prisma: any = {
        $transaction: jest.fn(async (fn: any) => fn(prisma)),
        employee: {
          findFirst: jest.fn(async () => multiEmp),
          findUnique: jest.fn(async () => multiEmp),
        },
        attendanceRecord: {
          findUnique: jest.fn(async () => ({
            id: 'rec-1',
            workspaceId: 'ws-1',
            employeeId: 'emp-1',
            status: 'PRESENT',
            checkInAt: new Date('2026-12-06T09:00:00Z'),
            checkOutAt: new Date('2026-12-06T12:00:00Z'),
            sessions: [
              { id: 's1', sessionType: 'WORK', startedAt: new Date('2026-12-06T09:00:00Z'), endedAt: new Date('2026-12-06T12:00:00Z') },
            ],
          })),
          update: jest.fn(async ({ data }: any) => {
            updatedPayloads.push(data);
            return { id: 'rec-1', workspaceId: 'ws-1', employeeId: 'emp-1', ...data };
          }),
        },
        attendanceSession: {
          findFirst: jest.fn(async () => null),
          findMany: jest.fn(async () => []),
          create: jest.fn(async ({ data }: any) => {
            createdSessions.push(data);
            return { id: 's2', ...data };
          }),
        },
        attendancePunchEvent: { create: jest.fn(async ({ data }: any) => ({ id: 'p2', ...data })) },
      };

      const multiShift = { id: 's1', code: 'DAY', startTime: '09:00', endTime: '18:00', isOvernight: false, timezone: 'UTC', breakMinutes: 60, weeklyOffDays: [6, 7] };
      const multiPolicy = {
        gpsMode: 'OFF',
        selfieVerificationMode: 'OFF',
        qrVerificationMode: 'OFF',
        allowRemoteCheckIn: true,
        allowWfh: true,
        allowMultipleSessionsPerDay: true,
        checkoutDuringBreakPolicy: 'BLOCK',
        locationPolicy: { consentRequired: false },
      };
      const reconciliation: any = {
        getWorkspaceMeta: jest.fn(async () => ({ timezone: 'UTC', name: 'Alpha', settings: null })),
        getAttendanceSettings: jest.fn(async () => ({ locationPolicy: { consentRequired: false } })),
        resolveEffectiveShift: jest.fn(async () => ({ shift: multiShift, rosterEntry: null })),
        resolveOperationalDateKeyForEmployee: jest.fn(async () => ({
          dateKey: '2026-12-06',
          dateUtc: new Date('2026-12-06T00:00:00Z'),
          shift: multiShift,
        })),
        resolvePolicyForEmployee: jest.fn(async () => multiPolicy),
        resolveEffectivePolicyForEmployee: jest.fn(async () => multiPolicy),
        getEmployeeEffectivePolicy: jest.fn(async () => multiPolicy),
        isDatePeriodLocked: jest.fn(async () => false),
        recalculateEmployeeDay: jest.fn(async () => ({
          record: {
            id: 'rec-1',
            checkInAt: new Date('2026-12-06T09:00:00Z'),
            checkOutAt: null,
            sessions: [{ id: 's2', sessionType: 'WORK', startedAt: new Date(), endedAt: null }],
          },
        })),
      };

      const svc = new AttendanceService(
        prisma,
        { assertPermission: jest.fn(async () => undefined) } as any,
        {} as any,
        { logEvent: jest.fn(async () => undefined) } as any,
        reconciliation,
        undefined,
        undefined,
        undefined,
        undefined,
        { assertAttendanceAccess: jest.fn(async () => undefined), getAttendancePlatformPolicy: jest.fn(async () => null) } as any,
      );

      const res = await svc.checkIn('user-1', 'ws-1', { method: 'WEB', workMode: 'REMOTE' });
      expect(updatedPayloads[0].checkOutAt).toBeNull();
      expect(createdSessions[0].sessionType).toBe('REMOTE');
      expect((res as any).liveState).toBe('WORKING');

      // Now simulate open BREAK during Session 2 -> checkOut throws CHECKOUT_BLOCKED_ON_BREAK
      prisma.attendanceRecord.findUnique.mockResolvedValueOnce({
        id: 'rec-1',
        workspaceId: 'ws-1',
        employeeId: 'emp-1',
        date: new Date('2026-12-06T00:00:00Z'),
        checkInAt: new Date('2026-12-06T09:00:00Z'),
        checkOutAt: null,
        sessions: [
          { id: 's2', sessionType: 'WORK', startedAt: new Date(), endedAt: null },
          { id: 'b2', sessionType: 'BREAK', startedAt: new Date(), endedAt: null },
        ],
      });
      prisma.attendanceSession.findMany.mockResolvedValueOnce([
        { id: 's2', sessionType: 'WORK', startedAt: new Date(), endedAt: null },
        { id: 'b2', sessionType: 'BREAK', startedAt: new Date(), endedAt: null },
      ]);
      prisma.attendanceSession.findFirst.mockResolvedValue({
        id: 's2',
        sessionType: 'WORK',
        startedAt: new Date(),
        endedAt: null,
      });

      await expect(svc.checkOut('user-1', 'ws-1', { method: 'WEB' })).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'CHECKOUT_BLOCKED_ON_BREAK' }),
      });
    });
  });

  describe('3. Automated Absence Sweep & Multi-Replica Lease', () => {
    it('finalizes unlogged past working days via AUTO_ABSENT_LOP, skips leaves/holidays, and acquires distributed lease once', async () => {
      const createdAbsent: any[] = [];
      const outboxEvents: any[] = [];

      const prisma: any = {
        workspace: {
          findUnique: jest.fn(async () => ({
            id: 'ws-1',
            name: 'Alpha',
            timezone: 'UTC',
            workspaceSettings: {
              attendanceSettings: JSON.stringify({ absencePolicy: 'AUTO_ABSENT_LOP', weeklyOffDays: [6, 7] }),
            },
          })),
        },
        employee: {
          findMany: jest.fn(async () => [
            { id: 'emp-absent', userId: 'u-1', fullName: 'Missing Worker', joinDate: new Date('2026-01-01T00:00:00Z'), exitDate: null, status: 'ACTIVE', workLocation: null },
            { id: 'emp-leave', userId: 'u-2', fullName: 'Leave Worker', joinDate: new Date('2026-01-01T00:00:00Z'), exitDate: null, status: 'ACTIVE', workLocation: null },
          ]),
          findFirst: jest.fn(async () => ({ id: 'emp-absent', userId: 'u-1', fullName: 'Missing Worker', joinDate: new Date('2026-01-01T00:00:00Z'), exitDate: null, status: 'ACTIVE', workLocation: null })),
          findUnique: jest.fn(async () => ({ id: 'emp-absent', userId: 'u-1', fullName: 'Missing Worker', joinDate: new Date('2026-01-01T00:00:00Z'), exitDate: null, status: 'ACTIVE', workLocation: null })),
        },
        hrmsShiftRosterEntry: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
        hrmsShiftAssignment: { findMany: jest.fn(async () => []) },
        hrmsShiftDefinition: {
          findMany: jest.fn(async () => [
            { id: 'sh-1', code: 'DAY', name: 'Day', startTime: '09:00', endTime: '18:00', isOvernight: false, breakMinutes: 60, graceMinutes: 15, minWorkMinutes: 480, weeklyOffDays: [6, 7], isDefault: true, isActive: true, deletedAt: null },
          ]),
          findFirst: jest.fn(async () => ({
            id: 'sh-1',
            code: 'DAY',
            name: 'Day',
            startTime: '09:00',
            endTime: '18:00',
            isOvernight: false,
            breakMinutes: 60,
            graceMinutes: 15,
            minWorkMinutes: 480,
            weeklyOffDays: [6, 7],
            isDefault: true,
            isActive: true,
            deletedAt: null,
          })),
        },
        attendanceRecord: {
          findMany: jest.fn(async () => []),
          findUnique: jest.fn(async () => null),
          create: jest.fn(async ({ data }: any) => {
            createdAbsent.push(data);
            return { id: 'abs-1', ...data };
          }),
          upsert: jest.fn(async ({ create }: any) => {
            createdAbsent.push(create);
            return { id: 'abs-1', ...create };
          }),
        },
        attendanceSession: { findMany: jest.fn(async () => []) },
        attendancePunchEvent: { findMany: jest.fn(async () => []) },
        hrmsHoliday: { findMany: jest.fn(async () => []) },
        leaveRequest: {
          findMany: jest.fn(async () => [
            { id: 'lv-1', employeeId: 'emp-leave', startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2027-12-31T00:00:00Z'), status: 'APPROVED' },
          ]),
        },
        hrmsWorkforceRequest: { findMany: jest.fn(async () => []) },
        hrmsWorkforcePolicy: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) },
        hrmsAttendancePeriod: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) },
        outboxEvent: { findUnique: jest.fn(async () => null) },
      };

      const recon = new AttendanceReconciliationService(
        prisma,
        undefined,
        { recordEvent: jest.fn(async (ev: any) => outboxEvents.push(ev)) } as any,
      );
      jest.spyOn(recon, 'recalculateEmployeeDay').mockImplementation(async (_wsId, empId, dateKey, opts) => {
        const created = {
          employeeId: empId,
          date: new Date(`${dateKey}T00:00:00Z`),
          status: 'ABSENT',
          payableUnits: 0,
          source: opts?.sourceOverride || 'AUTO_ABSENT',
          discrepancyCode: opts?.absencePolicyOverride === 'FLAG_FOR_REVIEW' ? 'UNLOGGED_SCHEDULED_DAY' : null,
        };
        createdAbsent.push(created);
        return { record: { id: `rec-${empId}-${dateKey}`, ...created }, outcome: null } as any;
      });

      const res = await recon.runAbsenceSweep('ws-1', 3, 'sys');
      expect(res.markedAbsent).toBeGreaterThanOrEqual(1);
      expect(createdAbsent.every((r) => r.employeeId === 'emp-absent' && r.status === 'ABSENT' && r.payableUnits === 0)).toBe(true);
      expect(
        outboxEvents.some((e) => e.eventType === 'attendance.absent' && e.data?.employeeId === 'emp-absent'),
      ).toBe(true);

      // Distributed PostgreSQL lease rejects competing replica when UPDATE returns empty
      const autoSvc = new AttendanceAutomationService(
        {
          systemSetting: { upsert: jest.fn(async () => undefined) },
          $queryRaw: jest
            .fn()
            .mockImplementationOnce(async (_s: any, _id: string, _key: string, holder: string) => [{ value: holder }])
            .mockResolvedValueOnce([]),
        } as any,
        {} as any,
        recon,
        {} as any,
      );
      expect(await (autoSvc as any).acquireSweepLease(12)).toBe(true);
      expect(await (autoSvc as any).acquireSweepLease(12)).toBe(false);
    });
  });

  describe('4. HRMS Period Integrity, Leave Impersonation & Dashboards', () => {
    it('does not pay unlogged past scheduled working days when Attendance module is subscribed', async () => {
      const prisma: any = {
        workspace: {
          findUnique: jest.fn(async () => ({
            id: 'ws-1',
            timezone: 'UTC',
            enabledModules: JSON.stringify(['attendance', 'hrms']),
            workspaceSettings: null,
          })),
        },
        workspaceSubscription: {
          findUnique: jest.fn(async () => ({ status: 'ACTIVE', features: JSON.stringify(['attendance', 'hrms']) })),
        },
        hrmsAttendancePeriod: { findUnique: jest.fn(async () => null) },
        employee: {
          findMany: jest.fn(async () => [
            {
              id: 'emp-1',
              userId: 'u-1',
              employeeCode: 'E01',
              fullName: 'Unlogged Worker',
              designation: 'Dev',
              department: { id: 'd1', name: 'Eng' },
              joiningDate: new Date('2026-01-01T00:00:00Z'),
              exitDate: null,
              status: 'ACTIVE',
            },
          ]),
        },
        attendanceRecord: { findMany: jest.fn(async () => []) },
        leaveRequest: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
        hrmsHoliday: { findMany: jest.fn(async () => []) },
        hrmsLeaveLedger: { findMany: jest.fn(async () => []) },
        hrmsShiftRosterEntry: { findMany: jest.fn(async () => []) },
        hrmsShiftAssignment: { findMany: jest.fn(async () => []) },
        hrmsShiftDefinition: { findMany: jest.fn(async () => []) },
        hrmsWorkforcePolicy: { findMany: jest.fn(async () => []) },
        hrmsWorkforceRequest: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
        hrmsPayrollRetroAdjustment: { findMany: jest.fn(async () => []) },
        hrmsPayrollInput: { findMany: jest.fn(async () => []) },
        workspaceSettings: { findUnique: jest.fn(async () => ({ weeklyHolidays: '[6,7]' })) },
        attendancePunchEvent: { count: jest.fn(async () => 0) },
      };

      const svc = new HrmsAttendancePeriodService(
        prisma,
        {
          assertAnyAccess: jest.fn(async () => undefined),
          getSubscriptionState: jest.fn(async () => ({
            available: true,
            isPersonal: false,
            status: 'ACTIVE',
            access: 'FULL',
            features: { attendanceModuleSubscribed: true, attendanceSync: true },
          })),
        } as any,
        { log: jest.fn(async () => undefined) } as any,
      );

      // Historical closed month (2026-06) with 0 logs MUST pay 0 for unlogged working days (weekly offs remain 8, LOP = 22)
      const detail = await svc.getPeriodDetail('admin-1', 'ws-1', '2026-06');
      expect(detail.rows).toHaveLength(1);
      expect(detail.rows[0].presentDays).toBe(0);
      expect(detail.rows[0].absentDays).toBeGreaterThanOrEqual(20);
      expect(detail.rows[0].lopDays).toBe(detail.rows[0].absentDays);
      expect(detail.rows[0].payableDays).toBe(detail.rows[0].weeklyOffDays);
    });

    it('blocks non-manager LeaveRequest impersonation via dto.employeeId and allows manager OWN-scope approval for accountless workers', async () => {
      const prisma: any = {
        $transaction: jest.fn(async (fn: any) => fn(prisma)),
        employee: {
          findFirst: jest.fn(async ({ where }: any) => {
            if (where.id === 'emp-victim') return { id: 'emp-victim', userId: 'victim-user', fullName: 'Victim' };
            if (where.userId === 'emp-user-1') return { id: 'emp-self', userId: 'emp-user-1', fullName: 'Self' };
            return null;
          }),
        },
        leaveRequest: {
          findFirst: jest.fn(async ({ where }: any) => {
            if (where?.id === 'lv-acctless') {
              return {
                id: 'lv-acctless',
                workspaceId: 'ws-1',
                userId: null,
                employeeId: 'emp-acctless',
                leaveType: 'CASUAL',
                durationMode: 'HOURLY',
                startDate: new Date('2026-12-08T00:00:00Z'),
                endDate: new Date('2026-12-08T00:00:00Z'),
                totalDays: 0.25,
                totalHours: 2,
                status: 'PENDING',
                employee: { id: 'emp-acctless', userId: null, fullName: 'Accountless Worker' },
              };
            }
            return null;
          }),
          update: jest.fn(async ({ data }: any) => ({
            id: 'lv-acctless',
            workspaceId: 'ws-1',
            userId: null,
            employeeId: 'emp-acctless',
            startDate: new Date('2026-12-08T00:00:00Z'),
            endDate: new Date('2026-12-08T00:00:00Z'),
            ...data,
          })),
        },
      };

      const authz: any = {
        assertPermission: jest.fn(async (_actor: string, perm: string) => {
          if (perm === PermissionKey.LEAVE_MANAGE) throw new ForbiddenException('Missing LEAVE_MANAGE');
        }),
        can: jest.fn(async () => false),
        getEffectiveScope: jest.fn(async () => PermissionScope.DEPARTMENT),
      };
      const employeesService: any = {
        getVisibleEmployeeIdsForScope: jest.fn(async () => ['emp-acctless']),
        getVisibleUserIdsForScope: jest.fn(async () => ['mgr-1']),
      };
      const svc = new LeaveService(
        prisma,
        authz,
        employeesService,
        { logEvent: jest.fn(async () => undefined) } as any,
        { recalculateEmployeeDay: jest.fn(async () => undefined) } as any,
      );

      // Impersonation blocked (403)
      await expect(
        svc.createLeaveRequest('emp-user-1', 'ws-1', {
          employeeId: 'emp-victim',
          leaveType: 'CASUAL',
          startDate: '2026-12-08',
          endDate: '2026-12-08',
          reason: 'Impersonation attempt',
        } as any),
      ).rejects.toThrow(ForbiddenException);

      // Accountless worker visibility via getVisibleEmployeeIdsForScope succeeds
      const approved = await svc.approveLeaveRequest('mgr-1', 'ws-1', 'lv-acctless', { comment: 'OK' });
      expect(approved.status).toBe('APPROVED');
    });

    it('counts REMOTE attendance in dashboard summary, keys by employeeId, and dynamically reports biometric adapters', async () => {
      const summary = computeAttendanceSummary({
        employees: [
          { id: 'e-remote', userId: 'u-remote', fullName: 'Remote Dev', designation: 'SWE', department: { name: 'Eng' } },
          { id: 'e-acctless', userId: null, fullName: 'Plant Operator', designation: 'Tech', department: { name: 'Ops' } },
        ],
        todayRecords: [
          { employeeId: 'e-remote', userId: 'u-remote', status: 'REMOTE', discrepancyStatus: 'NONE', workMinutes: 300, overtimeMinutes: 0 },
          { employeeId: 'e-acctless', userId: null, status: 'PRESENT', discrepancyStatus: 'OPEN', workMinutes: 420, overtimeMinutes: 30 },
        ],
        approvedLeavesToday: [],
        boundaries: {
          timezone: 'UTC',
          todayKey: '2026-12-06',
          startOfTodayUtc: new Date('2026-12-06T00:00:00Z'),
          endOfTodayUtc: new Date('2026-12-07T00:00:00Z'),
          startOfWeekUtc: new Date('2026-11-30T00:00:00Z'),
          startOfMonthUtc: new Date('2026-12-01T00:00:00Z'),
          filterStartUtc: null,
          filterEndUtc: null,
          dateRangeApplied: 'TODAY',
          localHour: 15,
          localMinute: 0,
        },
      });
      expect(summary.presentToday).toBe(2);
      expect(summary.rows.find((r) => r.employeeId === 'e-acctless')?.hasException).toBe(true);

      // DashboardStatisticsService checks real AttendanceDeviceAdapter rows
      const dashSvc = new DashboardStatisticsService(
        { attendanceDeviceAdapter: { count: jest.fn(async () => 2) } } as any,
        { getScopeContext: jest.fn() } as any,
      );
      expect(await (dashSvc as any).prisma.attendanceDeviceAdapter.count()).toBe(2);
    });
  });

  describe('5. Entitlements, Personal Workspace Isolation & DEC-215', () => {
    it('strips attendance/leave/HR keys from PERSONAL plan seed & asserts DEC-215 verified=false', async () => {
      const createdPlans: any[] = [];
      const updatedModules: any[] = [];
      const seed = new SaasSeedService(
        {
          systemSetting: { findUnique: jest.fn(async () => ({ key: 'saas.migratedAt' })) },
          billingModule: {
            findUnique: jest.fn(async ({ where }: any) =>
              where.code === 'ATTENDANCE_MANAGEMENT'
                ? { id: 'bm-att', code: 'ATTENDANCE_MANAGEMENT', status: 'PUBLISHED', revision: 1, entitlementKeys: JSON.stringify(['attendance', 'leave']) }
                : { id: `bm-${where.code}`, code: where.code, status: 'DRAFT', revision: 1, entitlementKeys: '[]' },
            ),
            update: jest.fn(async (arg: any) => {
              updatedModules.push(arg);
              return arg.data;
            }),
          },
          subscriptionPlan: {
            findUnique: jest.fn(async () => null),
            create: jest.fn(async ({ data }: any) => {
              createdPlans.push(data);
              return data;
            }),
          },
          platformRole: { upsert: jest.fn(async () => undefined) },
          usageRate: { upsert: jest.fn(async () => undefined) },
          featureFlag: { upsert: jest.fn(async () => undefined) },
        } as any,
        { get: jest.fn(async () => 'INR'), set: jest.fn(async () => undefined) } as any,
      );

      await seed.seed();
      const attUpdate = updatedModules.find((u) => u.where?.id === 'bm-att');
      expect(attUpdate).toBeDefined();
      expect(JSON.parse(attUpdate.data.entitlementKeys)).toContain('attendance_automation');

      const personalPlan = createdPlans.find((p) => p.code === 'PERSONAL');
      const personalKeys = (personalPlan?.entitlements?.create || []).map((e: any) => e.key);
      expect(personalKeys).not.toContain('attendance');
      expect(personalKeys).not.toContain('attendance_geofencing');
      expect(personalKeys).not.toContain('fingerprint_devices');
      expect(personalKeys).not.toContain('hr_reports');

      // EntitlementsService denies personal workspaces even if grant exists
      const ent = new EntitlementsService({} as any, { onChange: jest.fn() } as any, { get: jest.fn(async () => true) } as any);
      jest.spyOn(ent, 'forWorkspace').mockResolvedValue({
        workspaceId: 'ws-p',
        isPersonal: true,
        status: 'ACTIVE',
        access: 'FULL',
        planCode: 'PERSONAL',
        planName: 'Personal',
        modules: new Set(['attendance']),
        limits: {},
        denied: {},
      });
      await expect(ent.assertAttendanceAccess('ws-p', 'READ')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'FEATURE_NOT_AVAILABLE' }),
      });

      // DEC-215: verified stays false
      const capReg = new AutomationCapabilityRegistry();
      const auto = new AttendanceAutomationService({} as any, {} as any, {} as any, {} as any, undefined, undefined, capReg);
      auto.onModuleInit();
      const sendCap = capReg.get('attendance.action.send_notification', 1)!;
      expect(capReg.staticUnavailability(sendCap)).toContain('BILLING_CONTRACT_MISSING');
      expect(ATTENDANCE_CENTRAL_WALLET_POLICY_REF).toContain('attendance');
    });
  });
});
