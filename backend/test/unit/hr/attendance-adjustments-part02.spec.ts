import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AttendanceService } from '../../../src/modules/hr/services/attendance.service';
import { AttendanceOperationsService } from '../../../src/modules/hr/services/attendance-operations.service';
import { HrmsShiftsHolidaysService } from '../../../src/modules/hrms/services/hrms-shifts-holidays.service';
import { computeAttendanceStateHash } from '../../../src/modules/hr/domain/attendance-operations.domain';
import { PermissionKey, PermissionScope } from '../../../src/modules/rbac/constants/permissions.constant';

describe('Project Phoenix Part 5.2 Batch A — Adjustments, Missing Punch & Approval Integrity (Unit)', () => {
  const buildAdjustmentsHarness = () => {
    const workforceRequests = new Map<string, any>();
    const attendanceRecords = new Map<string, any>();
    const sessions = new Map<string, any>();
    const adjustmentEntries: any[] = [];
    const punchEvents: any[] = [];
    const approvalRequests = new Map<string, any>();
    const outboxEvents: any[] = [];
    let seq = 1;
    const nextId = (prefix: string) => `${prefix}-${seq++}`;

    const empA = {
      id: 'emp-a',
      workspaceId: 'ws-a',
      userId: 'user-a',
      fullName: 'Asha Employee',
      employeeCode: 'EMPA',
      workMode: 'ON_SITE',
      departmentId: 'dept-a',
      branchId: null,
      reportingManagerId: 'emp-mgr-a',
      primaryManagerEmployeeId: 'emp-mgr-a',
      department: { managerId: 'mgr-a' },
    };
    const empB = {
      id: 'emp-b',
      workspaceId: 'ws-a',
      userId: 'user-b',
      fullName: 'Bala Employee',
      employeeCode: 'EMPB',
      workMode: 'ON_SITE',
      departmentId: 'dept-b',
      branchId: null,
      reportingManagerId: 'emp-mgr-b',
      primaryManagerEmployeeId: 'emp-mgr-b',
      department: { managerId: 'mgr-b' },
    };
    const employeesById = new Map<string, any>([
      [empA.id, empA],
      [empB.id, empB],
    ]);
    const employeesByUser = new Map<string, any>([
      [empA.userId, empA],
      [empB.userId, empB],
    ]);

    let approverActive = true;
    let mgrAHasApprove = true;

    const prisma: any = {
      $transaction: jest.fn(async (fn: any) => {
        const snapWf = new Map(Array.from(workforceRequests.entries()).map(([k, v]) => [k, { ...v }]));
        const snapRecs = new Map(Array.from(attendanceRecords.entries()).map(([k, v]) => [k, { ...v }]));
        const snapSess = new Map(Array.from(sessions.entries()).map(([k, v]) => [k, { ...v }]));
        const snapAdjLen = adjustmentEntries.length;
        try {
          return await fn(prisma);
        } catch (err) {
          workforceRequests.clear();
          snapWf.forEach((v, k) => workforceRequests.set(k, v));
          attendanceRecords.clear();
          snapRecs.forEach((v, k) => attendanceRecords.set(k, v));
          sessions.clear();
          snapSess.forEach((v, k) => sessions.set(k, v));
          adjustmentEntries.length = snapAdjLen;
          throw err;
        }
      }),
      $executeRawUnsafe: jest.fn(async () => 1),
      $queryRaw: jest.fn(async () => [{ id: 'locked' }]),
      workspace: {
        findUnique: jest.fn(async () => ({
          id: 'ws-a',
          timezone: 'Asia/Kolkata',
          workspaceSettings: { workStartTime: '10:00', workEndTime: '19:00' },
        })),
      },
      employee: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where?.id) return employeesById.get(where.id) || null;
          if (where?.workspaceId_userId?.userId) return employeesByUser.get(where.workspaceId_userId.userId) || null;
          return null;
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          if (where?.id) return employeesById.get(where.id) || null;
          if (where?.userId) return employeesByUser.get(where.userId) || null;
          return null;
        }),
      },
      attendanceRecord: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where?.workspaceId_employeeId_date) {
            const k = `${where.workspaceId_employeeId_date.employeeId}:${new Date(where.workspaceId_employeeId_date.date).toISOString().slice(0, 10)}`;
            const rec = attendanceRecords.get(k) || null;
            if (!rec) return null;
            return {
              ...rec,
              sessions: Array.from(sessions.values()).filter((s) => s.attendanceRecordId === rec.id),
            };
          }
          if (where?.id) {
            const rec = Array.from(attendanceRecords.values()).find((r) => r.id === where.id) || null;
            return rec
              ? { ...rec, sessions: Array.from(sessions.values()).filter((s) => s.attendanceRecordId === rec.id) }
              : null;
          }
          return null;
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          if (where?.id) {
            const rec = Array.from(attendanceRecords.values()).find((r) => r.id === where.id) || null;
            if (!rec) return null;
            return {
              ...rec,
              employee: employeesById.get(rec.employeeId),
              sessions: Array.from(sessions.values()).filter((s) => s.attendanceRecordId === rec.id),
            };
          }
          return null;
        }),
        count: jest.fn(async () => 0),
        upsert: jest.fn(async () => null),
        update: jest.fn(async ({ where, data }: any) => {
          for (const [k, rec] of attendanceRecords.entries()) {
            if (rec.id === where.id) {
              const updated = { ...rec, ...data };
              attendanceRecords.set(k, updated);
              return updated;
            }
          }
          return null;
        }),
      },
      attendanceSession: {
        findMany: jest.fn(async ({ where }: any) =>
          Array.from(sessions.values()).filter(
            (s) => s.attendanceRecordId === where?.attendanceRecordId && (where?.endedAt === null ? s.endedAt === null : true),
          ),
        ),
        update: jest.fn(async ({ where, data }: any) => {
          const cur = sessions.get(where.id);
          const next = { ...cur, ...data };
          sessions.set(where.id, next);
          return next;
        }),
      },
      hrmsWorkforceRequest: {
        findMany: jest.fn(async ({ where }: any) => {
          return Array.from(workforceRequests.values())
            .filter((r) => {
              if (where?.id && r.id !== where.id) return false;
              if (where?.workspaceId && r.workspaceId !== where.workspaceId) return false;
              if (where?.employeeId && typeof where.employeeId === 'string' && r.employeeId !== where.employeeId) return false;
              if (where?.employeeId?.in && !where.employeeId.in.includes(r.employeeId)) return false;
              if (where?.NOT?.userId && r.userId === where.NOT.userId) return false;
              if (where?.requestType && typeof where.requestType === 'string' && r.requestType !== where.requestType) return false;
              if (where?.requestType?.in && !where.requestType.in.includes(r.requestType)) return false;
              if (where?.status && typeof where.status === 'string' && r.status !== where.status) return false;
              if (where?.status?.in && !where.status.in.includes(r.status)) return false;
              if (where?.status?.notIn && where.status.notIn.includes(r.status)) return false;
              if (where?.targetDate instanceof Date && r.targetDate?.toISOString().slice(0, 10) !== where.targetDate.toISOString().slice(0, 10)) {
                return false;
              }
              return true;
            })
            .map((r) => ({ ...r, employee: employeesById.get(r.employeeId) || null }));
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          const rows = await prisma.hrmsWorkforceRequest.findMany({ where });
          return rows[0] || null;
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          const r = workforceRequests.get(where.id);
          return r ? { ...r, employee: employeesById.get(r.employeeId) || null } : null;
        }),
        findUniqueOrThrow: jest.fn(async ({ where }: any) => {
          const r = workforceRequests.get(where.id);
          if (!r) throw new Error('Not found');
          return { ...r, employee: employeesById.get(r.employeeId) || null };
        }),
        count: jest.fn(async ({ where }: any) => {
          const rows = await prisma.hrmsWorkforceRequest.findMany({ where });
          return rows.length;
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = nextId('wr');
          const created = { id, escalationCount: 0, createdAt: new Date(), updatedAt: new Date(), ...data };
          workforceRequests.set(id, created);
          return created;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const cur = workforceRequests.get(where.id);
          if (!cur) throw new Error('Missing request');
          const next = { ...cur, ...data, updatedAt: new Date() };
          workforceRequests.set(where.id, next);
          return { ...next, employee: employeesById.get(next.employeeId) || null };
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          let count = 0;
          for (const [id, cur] of workforceRequests.entries()) {
            if (where?.id && cur.id !== where.id) continue;
            if (where?.status?.in && !where.status.in.includes(cur.status)) continue;
            if (typeof where?.status === 'string' && cur.status !== where.status) continue;
            workforceRequests.set(id, { ...cur, ...data, updatedAt: new Date() });
            count += 1;
          }
          return { count };
        }),
      },
      attendanceVerificationReview: {
        findMany: jest.fn(async () => []),
      },
      attendanceAdjustmentEntry: {
        create: jest.fn(async ({ data }: any) => {
          const entry = { id: nextId('adj'), createdAt: new Date(), ...data };
          adjustmentEntries.push(entry);
          return entry;
        }),
        count: jest.fn(async () => adjustmentEntries.length),
      },
      attendancePunchEvent: {
        create: jest.fn(async ({ data }: any) => {
          const ev = { id: nextId('ev'), ...data };
          punchEvents.push(ev);
          return ev;
        }),
      },
      approvalRequest: {
        findUnique: jest.fn(async ({ where }: any) => approvalRequests.get(where.id) || null),
        findMany: jest.fn(async () => []),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      approvalDecision: {
        findFirst: jest.fn(async () => null),
      },
      attendanceImportBatch: { count: jest.fn(async () => 0) },
      attendanceBulkOperationJob: { count: jest.fn(async () => 0) },
      hrmsAttendancePeriod: { findFirst: jest.fn(async () => null) },
      hrmsPayrollRetroAdjustment: { count: jest.fn(async () => 0) },
      workspaceSetting: { findUnique: jest.fn(async () => null) },
      hrmsShiftRosterEntry: { findMany: jest.fn(async () => []) },
      hrmsShiftAssignment: { findMany: jest.fn(async () => []) },
      hrmsShiftDefinition: { findMany: jest.fn(async () => []) },
    };

    const authz: any = {
      invalidatePermissionCache: jest.fn(),
      lockActorAuthority: jest.fn(async () => undefined),
      assertPermission: jest.fn(async (actorId: string, key: PermissionKey) => {
        if (actorId === 'mgr-a' && !approverActive) {
          throw new ForbiddenException({ code: 'MEMBERSHIP_SUSPENDED', message: 'Suspended' });
        }
        if (actorId === 'mgr-a' && key === PermissionKey.ATTENDANCE_APPROVE && !mgrAHasApprove) {
          throw new ForbiddenException({ code: 'FORBIDDEN', message: 'No approve permission' });
        }
      }),
      can: jest.fn(async (actorId: string, key: PermissionKey) => {
        if (actorId === 'mgr-a' && !approverActive) return false;
        if (actorId === 'mgr-a' && (key === PermissionKey.ATTENDANCE_APPROVE || key === PermissionKey.ATTENDANCE_MANAGE)) {
          return mgrAHasApprove && key === PermissionKey.ATTENDANCE_APPROVE;
        }
        return true;
      }),
      getEffectiveScope: jest.fn(async (actorId: string, key: PermissionKey) => {
        if (actorId === 'mgr-a') {
          if (key === PermissionKey.ATTENDANCE_VIEW) return PermissionScope.ALL;
          if (key === PermissionKey.ATTENDANCE_APPROVE) return PermissionScope.TEAM;
        }
        return PermissionScope.OWN;
      }),
    };

    const employeesService: any = {
      getVisibleEmployeeIdsForScope: jest.fn(async (actorId: string, _wsId: string, scope: PermissionScope) => {
        if (scope === PermissionScope.ALL) return null;
        if (actorId === 'mgr-a') return [empA.id];
        const self = employeesByUser.get(actorId);
        return self ? [self.id] : [];
      }),
      getVisibleUserIdsForScope: jest.fn(async (actorId: string, _wsId: string, scope: PermissionScope) => {
        if (scope === PermissionScope.ALL) return null;
        if (actorId === 'mgr-a') return [empA.userId];
        return [actorId];
      }),
    };

    const reconciliation: any = {
      resolveEffectivePolicyForEmployee: jest.fn(async () => ({
        timezone: 'Asia/Kolkata',
        makerChecker: { blockSelfApproval: true, slaDeadlineHours: 48 },
      })),
      getAttendanceSettings: jest.fn(async () => ({
        makerChecker: { blockSelfApproval: true, slaDeadlineHours: 48 },
      })),
      getWorkspaceMeta: jest.fn(async () => ({ timezone: 'Asia/Kolkata' })),
      isDatePeriodLocked: jest.fn(async () => false),
      previewEmployeeDay: jest.fn(async (_wsId: string, employeeId: string, dateKey: string, opts: any) => {
        const rec = attendanceRecords.get(`${employeeId}:${dateKey}`) || null;
        const inIso = opts?.overrideCheckInAt ? new Date(opts.overrideCheckInAt).toISOString() : rec?.checkInAt?.toISOString() || null;
        const outIso = opts?.overrideCheckOutAt ? new Date(opts.overrideCheckOutAt).toISOString() : rec?.checkOutAt?.toISOString() || null;
        const mins = inIso && outIso ? Math.max(0, Math.round((new Date(outIso).getTime() - new Date(inIso).getTime()) / 60_000)) : 0;
        return {
          dateKey,
          existingRecordId: rec?.id || null,
          existingSnapshotHash: computeAttendanceStateHash(rec),
          policy: { makerChecker: { blockSelfApproval: true, slaDeadlineHours: 48 } },
          period: { periodKey: dateKey.slice(0, 7), isLocked: false, isClosing: false },
          diff: {
            before: {
              status: rec?.status || 'ABSENT',
              workMode: rec?.workMode || 'ON_SITE',
              checkInAt: rec?.checkInAt?.toISOString() || null,
              checkOutAt: rec?.checkOutAt?.toISOString() || null,
              workMinutes: rec?.workMinutes || 0,
              overtimeMinutes: 0,
              payableUnits: rec?.payableUnits || 0,
            },
            after: {
              status: 'PRESENT',
              workMode: opts?.overrideWorkMode || 'ON_SITE',
              checkInAt: inIso,
              checkOutAt: outIso,
              workMinutes: mins,
              overtimeMinutes: 0,
              payableUnits: 1,
            },
            deltas: { workMinutesDelta: mins, payableUnitsDelta: 1 },
          },
        };
      }),
      recalculateEmployeeDay: jest.fn(async (_wsId: string, employeeId: string, dateKey: string, opts: any) => {
        const key = `${employeeId}:${dateKey}`;
        const existing = attendanceRecords.get(key) || {
          id: nextId('att'),
          workspaceId: 'ws-a',
          employeeId,
          userId: employeesById.get(employeeId)?.userId || null,
          date: new Date(`${dateKey}T00:00:00.000Z`),
          status: 'PRESENT',
          workMode: 'ON_SITE',
          workMinutes: 0,
          overtimeMinutes: 0,
          payableUnits: 1,
        };
        const checkInAt = opts?.overrideCheckInAt || existing.checkInAt || null;
        const checkOutAt = opts?.overrideCheckOutAt || existing.checkOutAt || null;
        const mins =
          checkInAt && checkOutAt
            ? Math.max(0, Math.round((new Date(checkOutAt).getTime() - new Date(checkInAt).getTime()) / 60_000))
            : existing.workMinutes;
        const saved = {
          ...existing,
          checkInAt,
          checkOutAt,
          workMinutes: mins,
          status: 'PRESENT',
          payableUnits: 1,
          discrepancyStatus: 'RESOLVED',
          approvedById: opts?.actorId || null,
        };
        attendanceRecords.set(key, saved);
        return { record: saved };
      }),
    };

    const audit: any = { logEvent: jest.fn(async () => undefined) };
    const outbox: any = {
      subscribe: jest.fn(),
      recordEvent: jest.fn(async (ev: any) => {
        outboxEvents.push(ev);
      }),
    };
    const approvalEngine: any = {
      decide: jest.fn(async (_actorId: string, reqId: string, d: any) => {
        const nextStatus =
          d.decision === 'APPROVE' ? 'APPROVED' : d.decision === 'REJECT' ? 'REJECTED' : 'CHANGES_REQUESTED';
        approvalRequests.set(reqId, { id: reqId, workspaceId: 'ws-a', status: nextStatus });
        return approvalRequests.get(reqId);
      }),
    };

    const attendanceService = new AttendanceService(
      prisma,
      authz,
      employeesService,
      audit,
      reconciliation,
      approvalEngine,
      undefined,
      undefined,
      undefined,
      undefined,
      outbox,
    );

    const opsService = new AttendanceOperationsService(
      prisma,
      authz,
      employeesService,
      reconciliation,
      audit,
      undefined,
      outbox,
      undefined,
      approvalEngine,
    );

    const hrmsAccess: any = {
      assertAnyAccess: jest.fn(async () => ({ scope: PermissionScope.TEAM, isOwner: false })),
      assertEmployeeReadAccess: jest.fn(async () => ({ employee: empA })),
      resolveVisibleEmployeeIds: jest.fn(async (actorId: string) => (actorId === 'mgr-a' ? [empA.id] : [empA.id])),
      hasPermission: jest.fn(async () => false),
      getSubscriptionState: jest.fn(async () => ({ features: { attendanceModuleSubscribed: true } })),
    };
    const hrmsAudit: any = { log: jest.fn(async () => undefined) };
    const hrmsShiftsService = new HrmsShiftsHolidaysService(
      prisma,
      hrmsAccess,
      hrmsAudit,
      undefined,
      approvalEngine,
      undefined,
      reconciliation,
      outbox,
    );

    return {
      prisma,
      authz,
      reconciliation,
      attendanceService,
      opsService,
      hrmsShiftsService,
      workforceRequests,
      attendanceRecords,
      sessions,
      adjustmentEntries,
      approvalRequests,
      outboxEvents,
      empA,
      empB,
      setApproverActive: (val: boolean) => {
        approverActive = val;
      },
      setMgrApprove: (val: boolean) => {
        mgrAHasApprove = val;
      },
    };
  };

  it('ADJ-04 / ADJ-01: validates single-punch ordering against existing record & future timestamps on submitCorrection', async () => {
    const h = buildAdjustmentsHarness();
    h.attendanceRecords.set('emp-a:2026-12-01', {
      id: 'att-1',
      workspaceId: 'ws-a',
      employeeId: 'emp-a',
      date: new Date('2026-12-01T00:00:00.000Z'),
      status: 'PRESENT',
      workMode: 'ON_SITE',
      checkInAt: new Date('2026-12-01T04:30:00.000Z'),
      checkOutAt: null,
      discrepancyStatus: 'OPEN',
    });

    await expect(
      h.attendanceService.submitCorrection('user-a', 'ws-a', {
        targetDate: '2026-12-01',
        requestedCheckOutAt: '2026-12-01T04:00:00.000Z',
        reason: 'Earlier than existing check-in',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      h.attendanceService.submitCorrection('user-a', 'ws-a', {
        targetDate: '2026-12-01',
        requestedCheckOutAt: new Date(Date.now() + 3600_000).toISOString(),
        reason: 'Future punch',
      }),
    ).rejects.toThrow(BadRequestException);

    const created = await h.attendanceService.submitCorrection('user-a', 'ws-a', {
      targetDate: '2026-12-01',
      requestedCheckOutAt: '2026-12-01T13:30:00.000Z',
      correctionCategory: 'MISSING_CHECK_OUT',
      idempotencyKey: 'corr-idem-1',
      reason: 'Forgot to punch out',
    });
    expect(created).toBeDefined();
    expect(h.workforceRequests.size).toBe(1);
  });

  it('ADJ-07 / ADJ-08: deduplicates idempotencyKey replay cleanly & rejects duplicate unresolved IN_REVIEW/CHANGES_REQUESTED requests', async () => {
    const h = buildAdjustmentsHarness();
    const first = await h.attendanceService.submitCorrection('user-a', 'ws-a', {
      targetDate: '2026-12-02',
      requestedCheckInAt: '2026-12-02T04:30:00.000Z',
      requestedCheckOutAt: '2026-12-02T13:30:00.000Z',
      idempotencyKey: 'corr-key-2',
      reason: 'Missed both punches',
    });

    const replay = await h.attendanceService.submitCorrection('user-a', 'ws-a', {
      targetDate: '2026-12-02',
      requestedCheckInAt: '2026-12-02T04:30:00.000Z',
      requestedCheckOutAt: '2026-12-02T13:30:00.000Z',
      idempotencyKey: 'corr-key-2',
      reason: 'Missed both punches',
    });
    expect(replay?.id).toBe(first?.id);
    expect(h.workforceRequests.size).toBe(1);

    await expect(
      h.attendanceService.submitCorrection('user-a', 'ws-a', {
        targetDate: '2026-12-02',
        requestedCheckInAt: '2026-12-02T05:00:00.000Z',
        requestedCheckOutAt: '2026-12-02T13:30:00.000Z',
        idempotencyKey: 'corr-key-2',
        reason: 'Conflicting payload with same key',
      }),
    ).rejects.toThrow(ConflictException);

    // Move first request to CHANGES_REQUESTED and verify duplicate submission without key is rejected
    h.workforceRequests.get(first!.id).status = 'CHANGES_REQUESTED';
    await expect(
      h.attendanceService.submitCorrection('user-a', 'ws-a', {
        targetDate: '2026-12-02',
        requestedCheckInAt: '2026-12-02T04:30:00.000Z',
        requestedCheckOutAt: '2026-12-02T13:30:00.000Z',
        reason: 'Second parallel request',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('ADJ-03 / SECURITY-02: decideCorrection closes open session, preserves requester provenance, stops swallowing ledger failure, and enforces live scope lock', async () => {
    const h = buildAdjustmentsHarness();
    h.attendanceRecords.set('emp-a:2026-11-30', {
      id: 'att-night',
      workspaceId: 'ws-a',
      employeeId: 'emp-a',
      date: new Date('2026-11-30T00:00:00.000Z'),
      status: 'PRESENT',
      workMode: 'ON_SITE',
      checkInAt: new Date('2026-11-30T16:30:00.000Z'),
      checkOutAt: null,
      discrepancyStatus: 'OPEN',
    });
    h.sessions.set('sess-1', {
      id: 'sess-1',
      attendanceRecordId: 'att-night',
      startedAt: new Date('2026-11-30T16:30:00.000Z'),
      endedAt: null,
    });
    const req = await h.attendanceService.submitCorrection('user-a', 'ws-a', {
      targetDate: '2026-11-30',
      requestedCheckOutAt: '2026-12-01T00:30:00.000Z',
      reason: 'Overnight missing check-out',
    });

    // Inject ledger persistence failure -> MUST NOT swallow error and MUST roll back tx!
    (h.prisma.attendanceAdjustmentEntry.create as jest.Mock).mockRejectedValueOnce(new Error('DB write failure'));
    await expect(
      h.attendanceService.decideCorrection('mgr-a', 'ws-a', req!.id, { decision: 'APPROVE', comment: 'Approve overnight' }),
    ).rejects.toThrow('DB write failure');
    expect(h.workforceRequests.get(req!.id).status).toBe('PENDING');
    expect(h.sessions.get('sess-1').endedAt).toBeNull();

    // Now succeed cleanly -> open session closed, requester actorId preserved, approver recorded
    const decided = await h.attendanceService.decideCorrection('mgr-a', 'ws-a', req!.id, {
      decision: 'APPROVE',
      comment: 'Approve overnight retry',
    });
    expect(decided.status).toBe('APPROVED');
    expect(h.sessions.get('sess-1').endedAt).toEqual(new Date('2026-12-01T00:30:00.000Z'));
    expect(h.adjustmentEntries).toHaveLength(1);
    expect(h.adjustmentEntries[0].actorId).toBe('user-a');
    expect(h.adjustmentEntries[0].approvedById).toBe('mgr-a');
    expect(h.authz.lockActorAuthority).toHaveBeenCalled();

    // Revoked approver cannot approve second request even if earlier cached
    const req2 = await h.attendanceService.submitCorrection('user-a', 'ws-a', {
      targetDate: '2026-12-03',
      requestedCheckInAt: '2026-12-03T04:30:00.000Z',
      requestedCheckOutAt: '2026-12-03T13:30:00.000Z',
      reason: 'Dec 3 fix',
    });
    h.setApproverActive(false);
    await expect(
      h.attendanceService.decideCorrection('mgr-a', 'ws-a', req2!.id, { decision: 'APPROVE' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('ADJ-09 / ADJ-10: intersects ATTENDANCE_APPROVE scope in listUnifiedApprovals, getOperationsOverview & getUnifiedApprovalDetail', async () => {
    const h = buildAdjustmentsHarness();
    h.workforceRequests.set('wr-a', {
      id: 'wr-a',
      workspaceId: 'ws-a',
      employeeId: 'emp-a',
      userId: 'user-a',
      requestType: 'ATTENDANCE_REGULARIZATION',
      title: 'Req A',
      targetDate: new Date('2026-12-05T00:00:00.000Z'),
      status: 'PENDING',
      payload: { submittedByUserId: 'user-a' },
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    h.workforceRequests.set('wr-b', {
      id: 'wr-b',
      workspaceId: 'ws-a',
      employeeId: 'emp-b',
      userId: 'user-b',
      requestType: 'ATTENDANCE_REGULARIZATION',
      title: 'Req B',
      targetDate: new Date('2026-12-05T00:00:00.000Z'),
      status: 'PENDING',
      payload: { submittedByUserId: 'user-b' },
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // mgr-a has VIEW: ALL but APPROVE: TEAM ([emp-a])
    const awaiting = await h.opsService.listUnifiedApprovals('mgr-a', 'ws-a', { tab: 'AWAITING_MY_APPROVAL' });
    expect(awaiting.items.map((x: any) => x.id)).toEqual(['wr-a']);

    const allTab = await h.opsService.listUnifiedApprovals('mgr-a', 'ws-a', { tab: 'ALL' });
    const itemA = allTab.items.find((x: any) => x.id === 'wr-a');
    const itemB = allTab.items.find((x: any) => x.id === 'wr-b');
    expect(itemA?.canAct).toBe(true);
    expect(itemB?.canAct).toBe(false);

    const detailB = await h.opsService.getUnifiedApprovalDetail('mgr-a', 'ws-a', 'wr-b');
    expect(detailB.actionsAllowed.canApprove).toBe(false);
    expect(detailB.actionsAllowed.canReject).toBe(false);

    const overview = await h.opsService.getOperationsOverview('mgr-a', 'ws-a', {});
    expect(overview.payrollBlockers.pendingApprovalsCount).toBe(1);

    await expect(
      h.opsService.decideUnifiedApproval('mgr-a', 'ws-a', 'wr-b', { decision: 'APPROVE', comment: 'Cross-team bypass attempt' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('HrmsShiftsHolidaysService executes recalculateEmployeeDay & ledger inside atomic transaction for ATTENDANCE_REGULARIZATION', async () => {
    const h = buildAdjustmentsHarness();
    const created = await h.hrmsShiftsService.createWorkforceRequest('user-a', 'ws-a', {
      requestType: 'ATTENDANCE_REGULARIZATION',
      targetDate: '2026-12-06',
      reason: 'Regularize Dec 6',
      payload: {
        requestedCheckInAt: '2026-12-06T04:30:00.000Z',
        requestedCheckOutAt: '2026-12-06T13:30:00.000Z',
        idempotencyKey: 'hrms-reg-1',
      },
    } as any);
    expect(created.id).toBeDefined();

    // Idempotent replay
    const replay = await h.hrmsShiftsService.createWorkforceRequest('user-a', 'ws-a', {
      requestType: 'ATTENDANCE_REGULARIZATION',
      targetDate: '2026-12-06',
      reason: 'Regularize Dec 6',
      payload: {
        requestedCheckInAt: '2026-12-06T04:30:00.000Z',
        requestedCheckOutAt: '2026-12-06T13:30:00.000Z',
        idempotencyKey: 'hrms-reg-1',
      },
    } as any);
    expect(replay.id).toBe(created.id);

    await h.hrmsShiftsService.decideWorkforceRequest('mgr-a', 'ws-a', created.id, 'APPROVE', 'Approved in HRMS');
    expect(h.reconciliation.recalculateEmployeeDay).toHaveBeenCalledWith(
      'ws-a',
      'emp-a',
      '2026-12-06',
      expect.objectContaining({ prismaTx: h.prisma }),
    );
    expect(h.adjustmentEntries).toHaveLength(1);
    expect(h.adjustmentEntries[0].actorId).toBe('user-a');
    expect(h.adjustmentEntries[0].approvedById).toBe('mgr-a');
  });
});
