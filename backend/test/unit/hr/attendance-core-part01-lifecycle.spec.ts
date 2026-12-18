import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AttendanceService } from '../../../src/modules/hr/services/attendance.service';
import { AttendanceReconciliationService } from '../../../src/modules/hr/services/attendance-reconciliation.service';
import { localDateTimeInTzToUtc } from '../../../src/modules/hrms/domain/workforce-calculator';

describe('Project Phoenix Part 5.1 Batch C — Punch Lifecycle, State Machine, Device-Clock Tampering & Timestamp Guards (Unit)', () => {
  const buildHarness = (opts?: {
    empStatus?: string;
    membershipStatus?: string;
    graceMinutes?: number;
    workStartTime?: string;
    workEndTime?: string;
    offlineMaxAgeHours?: number;
  }) => {
    const records = new Map<string, any>();
    const sessions = new Map<string, any>();
    const punchEvents = new Map<string, any>();
    const outboxEvents: any[] = [];
    let idSeq = 1;
    const nextId = (p: string) => `${p}-${idSeq++}`;

    const emp = {
      id: 'emp-1',
      workspaceId: 'ws-a',
      userId: 'user-1',
      fullName: 'Asha Worker',
      employeeCode: 'EMP001',
      workMode: 'ON_SITE',
      departmentId: 'dept-1',
      branchId: null,
      teamId: null,
      joiningDate: new Date('2025-01-01T00:00:00Z'),
      exitDate: null,
      deletedAt: null,
      archivedAt: null,
      status: opts?.empStatus ?? 'ACTIVE',
    };

    const ws = {
      id: 'ws-a',
      name: 'Workspace A',
      timezone: 'Asia/Kolkata',
      type: 'ORGANIZATION',
      ownerId: 'owner-1',
      status: 'ACTIVE',
      workspaceSettings: {
        workStartTime: opts?.workStartTime ?? '10:00',
        workEndTime: opts?.workEndTime ?? '19:00',
        weeklyHolidays: '[6,7]',
        workingDays: '[1,2,3,4,5]',
        attendanceRules: JSON.stringify({
          graceMinutes: opts?.graceMinutes ?? 10,
          allowRemoteCheckIn: true,
          allowWfh: true,
          allowOfflineCheckIn: true,
          offlineMaxAgeHours: opts?.offlineMaxAgeHours ?? 72,
          gpsMode: 'OPTIONAL',
          qrVerificationMode: 'OFF',
          selfieVerificationMode: 'OFF',
          networkVerificationMode: 'OFF',
          deviceTrustMode: 'OFF',
          allowMultipleSessionsPerDay: true,
        }),
      },
    };

    const hydrateRecord = (rec: any) => {
      if (!rec) return null;
      return {
        ...rec,
        shift: null,
        sessions: Array.from(sessions.values())
          .filter((s) => s.attendanceRecordId === rec.id)
          .sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()),
      };
    };

    const prisma: any = {
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
      $executeRawUnsafe: jest.fn(async () => 1),
      workspace: {
        findUnique: jest.fn(async () => ws),
      },
      workspaceMembership: {
        findUnique: jest.fn(async () => ({
          id: 'mem-1',
          workspaceId: 'ws-a',
          userId: 'user-1',
          status: opts?.membershipStatus ?? 'ACTIVE',
        })),
      },
      employee: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where?.id) return emp.id === where.id ? emp : null;
          if (where?.workspaceId_userId?.userId === 'user-1') return emp;
          return null;
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          if (where?.id === emp.id || where?.userId === emp.userId) return emp.deletedAt ? null : emp;
          return null;
        }),
      },
      attendanceRecord: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where?.id) return hydrateRecord(records.get(where.id));
          if (where?.workspaceId_employeeId_date) {
            const dk = new Date(where.workspaceId_employeeId_date.date).toISOString().slice(0, 10);
            for (const r of records.values()) {
              if (r.employeeId === where.workspaceId_employeeId_date.employeeId && r.date.toISOString().slice(0, 10) === dk) {
                return hydrateRecord(r);
              }
            }
          }
          return null;
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          const all = Array.from(records.values()).filter((r) => {
            if (where?.employeeId && r.employeeId !== where.employeeId) return false;
            if (where?.date) {
              const dt = new Date(where.date).toISOString().slice(0, 10);
              if (r.date.toISOString().slice(0, 10) !== dt) return false;
            }
            if (where?.checkInAt?.not === null && !r.checkInAt) return false;
            if (where?.checkOutAt === null && r.checkOutAt !== null) return false;
            return true;
          });
          return all[0] ? hydrateRecord(all[0]) : null;
        }),
        findMany: jest.fn(async () => []),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: nextId('rec'), checkOutAt: null, ...data };
          records.set(row.id, row);
          return hydrateRecord(row);
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const cur = records.get(where.id);
          const updated = { ...cur, ...data };
          records.set(where.id, updated);
          return hydrateRecord(updated);
        }),
      },
      attendanceSession: {
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            Array.from(sessions.values()).find((s) => {
              if (where?.idempotencyKey && s.idempotencyKey !== where.idempotencyKey) return false;
              if (where?.employeeId && s.employeeId !== where.employeeId) return false;
              if (where?.attendanceRecordId && s.attendanceRecordId !== where.attendanceRecordId) return false;
              if (where?.sessionType && typeof where.sessionType === 'string' && s.sessionType !== where.sessionType) return false;
              if (where?.sessionType?.not && s.sessionType === where.sessionType.not) return false;
              if (where?.endedAt === null && s.endedAt !== null) return false;
              if (where?.endedAt?.not === null && !s.endedAt) return false;
              if (where?.endedAt instanceof Date && s.endedAt?.getTime() !== where.endedAt.getTime()) return false;
              return true;
            }) ?? null
          );
        }),
        findMany: jest.fn(async ({ where }: any) => {
          return Array.from(sessions.values()).filter((s) => {
            if (where?.attendanceRecordId && s.attendanceRecordId !== where.attendanceRecordId) return false;
            if (where?.endedAt === null && s.endedAt !== null) return false;
            return true;
          });
        }),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: nextId('sess'), endedAt: null, durationMinutes: 0, ...data };
          sessions.set(row.id, row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const cur = sessions.get(where.id);
          const updated = { ...cur, ...data };
          sessions.set(where.id, updated);
          return updated;
        }),
      },
      attendancePunchEvent: {
        findUnique: jest.fn(async ({ where }: any) => {
          const k = where?.workspaceId_idempotencyKey;
          return punchEvents.get(`${k.workspaceId}:${k.idempotencyKey}`) ?? null;
        }),
        create: jest.fn(async ({ data }: any) => {
          const k = `${data.workspaceId}:${data.idempotencyKey}`;
          if (data.idempotencyKey && punchEvents.has(k)) {
            const err: any = new Error('Unique constraint failed');
            err.code = 'P2002';
            throw err;
          }
          const row = { id: nextId('evt'), ...data };
          if (data.idempotencyKey) punchEvents.set(k, row);
          return row;
        }),
      },
      hrmsShiftRosterEntry: { findUnique: jest.fn(async () => null) },
      hrmsShiftAssignment: { findMany: jest.fn(async () => []) },
      hrmsShiftDefinition: { findFirst: jest.fn(async () => null) },
      hrmsShiftDefinitionVersion: { findFirst: jest.fn(async () => null) },
      attendancePolicy: { findMany: jest.fn(async () => []) },
      attendancePolicyAssignment: { findMany: jest.fn(async () => []) },
      hrmsWorkforcePolicy: { findMany: jest.fn(async () => []) },
      hrmsAttendancePolicy: { findFirst: jest.fn(async () => null) },
      hrmsWorkforcePolicyWaiver: { findMany: jest.fn(async () => []) },
      hrmsEmployeeAttendanceException: { findMany: jest.fn(async () => []) },
      hrmsHoliday: { findMany: jest.fn(async () => []) },
      leaveRequest: { findMany: jest.fn(async () => []) },
      hrmsWorkforceRequest: { findMany: jest.fn(async () => []) },
      hrmsAttendancePeriod: { findFirst: jest.fn(async () => null) },
      hrmsPayrollSettings: { findUnique: jest.fn(async () => null) },
      hrmsPayrollRun: { findFirst: jest.fn(async () => null) },
    };

    const outbox: any = {
      recordEvent: jest.fn(async (ev: any) => {
        outboxEvents.push(ev);
        return ev;
      }),
    };
    const reconciliation = new AttendanceReconciliationService(prisma, undefined, outbox);
    const service = new AttendanceService(
      prisma,
      { assertPermission: jest.fn(async () => undefined) } as any,
      { generateUniqueEmployeeCode: jest.fn(async () => 'EMP999') } as any,
      { logEvent: jest.fn(async () => undefined) } as any,
      reconciliation,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      outbox,
    );

    return { prisma, service, reconciliation, records, sessions, punchEvents, outboxEvents };
  };

  afterEach(() => {
    jest.useRealTimers();
  });

  it('UT-08: rejects invalid time ordering (check-out or break-end before start)', async () => {
    const fx = buildHarness();
    jest.useFakeTimers().setSystemTime(new Date('2026-11-18T05:00:00.000Z')); // 10:30 IST
    await fx.service.checkIn('user-1', 'ws-a', { idempotencyKey: 'in-1', method: 'WEB' });

    // Move wall clock backward earlier than checkInAt -> must throw CHECKOUT_BEFORE_CHECKIN with zero mutation
    jest.setSystemTime(new Date('2026-11-18T04:50:00.000Z'));
    await expect(fx.service.checkOut('user-1', 'ws-a', { idempotencyKey: 'out-1', method: 'WEB' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CHECKOUT_BEFORE_CHECKIN' }),
    });
    expect(Array.from(fx.records.values())[0].checkOutAt).toBeNull();

    // Start break at 05:10Z, move clock backward to 05:05Z -> endBreak rejected with BREAK_END_BEFORE_START
    jest.setSystemTime(new Date('2026-11-18T05:10:00.000Z'));
    await fx.service.startBreak('user-1', 'ws-a', 'WEB', 'brk-s1');
    jest.setSystemTime(new Date('2026-11-18T05:05:00.000Z'));
    await expect(fx.service.endBreak('user-1', 'ws-a', 'WEB', 'brk-e1')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'BREAK_END_BEFORE_START' }),
    });
  });

  it('UT-09 & UT-10: deduplicates retries cleanly, prevents double sessions/outbox, and blocks conflicting key reuse across actions', async () => {
    const fx = buildHarness();
    jest.useFakeTimers().setSystemTime(new Date('2026-11-18T04:30:00.000Z')); // 10:00 IST

    const first = await fx.service.checkIn('user-1', 'ws-a', { idempotencyKey: 'key-in-1', workMode: 'ON_SITE', method: 'WEB' });
    const retry = await fx.service.checkIn('user-1', 'ws-a', { idempotencyKey: 'key-in-1', workMode: 'ON_SITE', method: 'WEB' });

    expect(retry.id).toBe(first.id);
    expect(fx.sessions.size).toBe(1);
    expect(fx.punchEvents.size).toBe(1);
    expect(fx.outboxEvents.filter((e) => e.eventType === 'attendance.checked_in')).toHaveLength(1);

    // Distinct check-in while already open is blocked
    await expect(fx.service.checkIn('user-1', 'ws-a', { idempotencyKey: 'key-in-2', method: 'WEB' })).rejects.toBeInstanceOf(
      BadRequestException,
    );

    // Reusing CHECK_IN idempotency key for CHECK_OUT throws IDEMPOTENCY_CONFLICT instead of returning CHECK_IN as 200
    await expect(fx.service.checkOut('user-1', 'ws-a', { idempotencyKey: 'key-in-1', method: 'WEB' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'IDEMPOTENCY_CONFLICT' }),
    });

    // Valid checkout & retry
    jest.setSystemTime(new Date('2026-11-18T13:30:00.000Z')); // 19:00 IST
    const out1 = await fx.service.checkOut('user-1', 'ws-a', { idempotencyKey: 'key-out-1', method: 'WEB' });
    const out2 = await fx.service.checkOut('user-1', 'ws-a', { idempotencyKey: 'key-out-1', method: 'WEB' });
    expect(out1.workMinutes).toBe(480); // 540 - 60 implicit break
    expect(out2.workMinutes).toBe(480);
    expect(fx.outboxEvents.filter((e) => e.eventType === 'attendance.checked_out')).toHaveLength(1);

    // New distinct checkout without active session rejected
    await expect(fx.service.checkOut('user-1', 'ws-a', { idempotencyKey: 'key-out-2', method: 'WEB' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NO_ACTIVE_CHECKIN' }),
    });
  });

  it('UT-12: protects online attendance from moved device clocks, rejects invalid offline timestamps, and enforces active employee/membership', async () => {
    const fx = buildHarness({ workStartTime: '10:00', workEndTime: '19:00', graceMinutes: 10 });
    // Server authoritative clock is 10:15 IST; employee's device claims 09:55 IST!
    const serverNow = localDateTimeInTzToUtc('2026-11-18', '10:15', 'Asia/Kolkata');
    const tamperedDeviceTime = localDateTimeInTzToUtc('2026-11-18', '09:55', 'Asia/Kolkata');
    jest.useFakeTimers().setSystemTime(serverNow);

    const rec = await fx.service.checkIn('user-1', 'ws-a', {
      idempotencyKey: 'tamper-in',
      method: 'MOBILE',
      clientRecordedAt: tamperedDeviceTime.toISOString(),
    });
    expect(new Date(rec.checkInAt).toISOString()).toBe(serverNow.toISOString());
    expect(rec.status).toBe('LATE');
    expect(rec.lateMinutes).toBe(5); // 10:15 vs 10:10 grace cutoff -> 5m late!

    // Offline sync: valid delayed event + conflicting duplicate + invalid timestamps
    const validOfflineIn = localDateTimeInTzToUtc('2026-11-17', '10:05', 'Asia/Kolkata').toISOString();
    const res1 = await fx.service.syncOfflineEvents('user-1', 'ws-a', {
      events: [
        { eventType: 'CHECK_IN', occurredAt: validOfflineIn, idempotencyKey: 'off-1', workMode: 'ON_SITE' },
        { eventType: 'CHECK_IN', occurredAt: 'not-a-date', idempotencyKey: 'off-bad-date' },
        {
          eventType: 'CHECK_IN',
          occurredAt: new Date(serverNow.getTime() + 3600_000).toISOString(),
          idempotencyKey: 'off-future',
        },
        {
          eventType: 'CHECK_IN',
          occurredAt: new Date(serverNow.getTime() - 100 * 3600_000).toISOString(),
          idempotencyKey: 'off-expired',
        },
      ],
    });
    expect(res1.outcomes.find((o) => o.idempotencyKey === 'off-1')?.outcome).toBe('SYNCED');
    expect(res1.outcomes.find((o) => o.idempotencyKey === 'off-bad-date')).toMatchObject({
      outcome: 'REJECTED',
      code: 'INVALID_OFFLINE_TIMESTAMP',
    });
    expect(res1.outcomes.find((o) => o.idempotencyKey === 'off-future')).toMatchObject({
      outcome: 'REJECTED',
      code: 'INVALID_OFFLINE_TIMESTAMP',
    });
    expect(res1.outcomes.find((o) => o.idempotencyKey === 'off-expired')).toMatchObject({
      outcome: 'REJECTED',
      code: 'OFFLINE_EVENT_EXPIRED',
    });

    // Reusing offline key 'off-1' with conflicting occurredAt -> CONFLICT without modifying record
    const conflictRes = await fx.service.syncOfflineEvents('user-1', 'ws-a', {
      events: [
        {
          eventType: 'CHECK_IN',
          occurredAt: localDateTimeInTzToUtc('2026-11-17', '09:00', 'Asia/Kolkata').toISOString(),
          idempotencyKey: 'off-1',
          workMode: 'ON_SITE',
        },
      ],
    });
    expect(conflictRes.outcomes[0]).toMatchObject({ outcome: 'CONFLICT', code: 'IDEMPOTENCY_CONFLICT' });

    // Suspended employee profile & suspended membership denied
    const suspendedEmp = buildHarness({ empStatus: 'SUSPENDED' });
    await expect(suspendedEmp.service.checkIn('user-1', 'ws-a', {})).rejects.toBeInstanceOf(ForbiddenException);
    const suspendedMem = buildHarness({ membershipStatus: 'SUSPENDED' });
    await expect(suspendedMem.service.checkIn('user-1', 'ws-a', {})).rejects.toBeInstanceOf(ForbiddenException);
  });
});
