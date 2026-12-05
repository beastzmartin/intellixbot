import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { AuditService } from '../../audit/audit.service';
import { resolveWorkspaceTimeBoundaries } from '../../dashboards/helpers/dashboard-metrics.helper';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { buildConditionalApprovalDefinition, formatDateKeyInTz } from '../../hrms/domain/workforce-calculator';
import {
  CheckInDto,
  CreateAttendanceCorrectionDto,
  DecideAttendanceCorrectionDto,
  ManualAttendanceDto,
  ResolveDiscrepancyDto,
  UpdateAttendanceSettingsDto,
} from '../dto/hr.dto';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';
import { EmployeesService } from './employees.service';

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly audit: AuditService,
    private readonly reconciliation: AttendanceReconciliationService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  private normalizeDateUtc(input?: string | Date): Date {
    const d = input ? new Date(input) : new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }

  private async getWorkspaceTodayDateUtc(workspaceId: string): Promise<{ dateUtc: Date; dateKey: string }> {
    let tz = 'UTC';
    try {
      const ws = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { timezone: true },
      });
      tz = ws?.timezone || 'UTC';
    } catch {
      tz = this.devStore?.workspaces.get(workspaceId)?.timezone || 'UTC';
    }
    const boundaries = resolveWorkspaceTimeBoundaries(tz);
    const [y, m, d] = boundaries.todayKey.split('-').map((n) => parseInt(n, 10));
    return {
      dateUtc: new Date(Date.UTC(y, m - 1, d)),
      dateKey: boundaries.todayKey,
    };
  }

  private async resolveTargetEmployee(workspaceId: string, opts: { userId?: string; employeeId?: string }) {
    if (opts.employeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: opts.employeeId, workspaceId, deletedAt: null },
      });
      if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
      return emp;
    }
    if (opts.userId) {
      return this.ensureEmployeeRecord(workspaceId, opts.userId);
    }
    throw new BadRequestException({ code: 'TARGET_REQUIRED', message: 'Either employeeId or userId is required.' });
  }

  async ensureEmployeeRecord(workspaceId: string, userId: string) {
    let emp = await this.prisma.employee.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
    if (!emp) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { displayName: true, email: true, phoneNumber: true, avatarUrl: true },
      });
      const membership = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
      });
      const code = await this.employeesService.generateUniqueEmployeeCode(workspaceId);
      emp = await this.prisma.employee.create({
        data: {
          workspaceId,
          userId,
          membershipId: membership?.id,
          departmentId: membership?.departmentId ?? null,
          designation: membership?.designation ?? null,
          reportingManagerId: membership?.reportingManagerId ?? null,
          employmentType: membership?.employmentType || 'FULL_TIME',
          employeeCode: code,
          fullName: user?.displayName || 'Workspace Member',
          email: user?.email,
          phoneNumber: user?.phoneNumber,
          avatarUrl: user?.avatarUrl,
          status: 'ACTIVE',
        },
      });
    }
    return emp;
  }

  async listAttendance(
    actorId: string,
    workspaceId: string,
    query?: {
      from?: string;
      to?: string;
      userId?: string;
      employeeId?: string;
      departmentId?: string;
      status?: string;
      discrepancyStatus?: string;
    },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, {
      workspaceId,
    });
    try {
      const visibleUserIds = await this.employeesService.getVisibleUserIdsForScope(
        actorId,
        workspaceId,
        scope,
      );

      if (visibleUserIds && visibleUserIds.length === 0) {
        return [];
      }

      const where: any = { workspaceId };
      if (visibleUserIds !== null) {
        if (query?.userId && !visibleUserIds.includes(query.userId)) {
          throw new ForbiddenException('You cannot view attendance outside your authorized scope.');
        }
        if (query?.employeeId) {
          const targetEmp = await this.prisma.employee.findFirst({
            where: { id: query.employeeId, workspaceId, deletedAt: null },
            select: { id: true, userId: true },
          });
          if (!targetEmp) return [];
          if (!targetEmp.userId || !visibleUserIds.includes(targetEmp.userId)) {
            if (scope === PermissionScope.OWN || scope === PermissionScope.ASSIGNED) {
              throw new ForbiddenException('You cannot view attendance outside your authorized scope.');
            }
          }
          where.employeeId = query.employeeId;
        } else {
          where.userId = query?.userId ? query.userId : { in: visibleUserIds };
        }
      } else {
        if (query?.employeeId) where.employeeId = query.employeeId;
        else if (query?.userId) where.userId = query.userId;
      }

      if (query?.status && query.status !== 'ALL') where.status = query.status;
      if (query?.discrepancyStatus && query.discrepancyStatus !== 'ALL') {
        where.discrepancyStatus = query.discrepancyStatus;
      }
      if (query?.departmentId) {
        where.employee = { departmentId: query.departmentId };
      }

      if (query?.from || query?.to) {
        where.date = {};
        if (query.from) where.date.gte = this.normalizeDateUtc(query.from);
        if (query.to) where.date.lte = this.normalizeDateUtc(query.to);
      }

      const records = await this.prisma.attendanceRecord.findMany({
        where,
        include: {
          user: { select: { id: true, displayName: true, email: true, avatarUrl: true } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              designation: true,
              workMode: true,
              department: { select: { id: true, name: true } },
              branch: { select: { id: true, name: true } },
            },
          },
          shift: {
            select: { id: true, code: true, name: true, shiftType: true, startTime: true, endTime: true, isOvernight: true },
          },
          sessions: { orderBy: { startedAt: 'asc' } },
        },
        orderBy: [{ date: 'desc' }, { checkInAt: 'desc' }],
        take: 250,
      });

      const recIds = records.map((r) => r.id);
      const stamps = recIds.length
        ? await this.prisma.locationAttendanceStamp.findMany({
            where: { workspaceId, attendanceRecordId: { in: recIds } },
            orderBy: { recordedAt: 'asc' },
          })
        : [];
      const stampMap = new Map<string, any[]>();
      for (const s of stamps) {
        if (!stampMap.has(s.attendanceRecordId)) stampMap.set(s.attendanceRecordId, []);
        stampMap.get(s.attendanceRecordId)!.push(s);
      }

      return records.map((r) => ({
        ...r,
        locationStamps: stampMap.get(r.id) || [],
      }));
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err) && this.devStore.workspaces.has(workspaceId)) {
        const list = Array.from(this.devStore.attendanceRecords.values()).filter((a: any) => a.workspaceId === workspaceId);
        return list.map((a: any) => ({
          ...a,
          user: null,
          employee: null,
          shift: null,
          sessions: [],
          locationStamps: [],
        }));
      }
      throw err;
    }
  }

  async checkIn(actorId: string, workspaceId: string, dto: CheckInDto = {}) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);
    const now = new Date();
    const { dateKey, dateUtc, shift } = await this.reconciliation.resolveOperationalDateKeyForEmployee(
      workspaceId,
      emp,
      now,
    );
    const policy = await this.reconciliation.resolvePolicyForEmployee(workspaceId, emp, dateUtc);

    const requestedMode = (dto.workMode || emp.workMode || 'ON_SITE').toUpperCase();
    if (requestedMode === 'REMOTE' && !policy.allowRemoteCheckIn) {
      throw new ForbiddenException({
        code: 'REMOTE_CHECKIN_DISABLED',
        message: 'Remote check-in is disabled by your effective workspace attendance policy.',
      });
    }
    if (dto.insidePlace === false && requestedMode === 'ON_SITE' && policy.geofenceEnforcement === 'BLOCK') {
      throw new ForbiddenException({
        code: 'GEOFENCE_OUTSIDE_BLOCKED',
        message: 'Check-in blocked: current location is outside your authorized geofence perimeter.',
      });
    }

    const existing = await this.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateUtc } },
    });

    if (existing?.payrollLockedAt) {
      throw new ConflictException({
        code: 'PAYROLL_PERIOD_LOCKED',
        message: 'Attendance for this date is locked by a finalized payroll run. Submit a regularization request.',
      });
    }

    if (existing?.checkInAt && !existing?.checkOutAt) {
      throw new BadRequestException({ code: 'ALREADY_CHECKED_IN', message: 'You have already checked in for the current shift.' });
    }

    let baseRecord = existing;
    if (!existing) {
      baseRecord = await this.prisma.attendanceRecord.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          userId: actorId,
          date: dateUtc,
          status: requestedMode === 'REMOTE' ? 'REMOTE' : 'PRESENT',
          workMode: requestedMode,
          checkInAt: now,
          rawCheckInAt: now,
          rawSource: 'TRACKER',
          source: 'TRACKER',
          shiftId: shift.id,
          notes: dto.notes,
        },
      });
    } else {
      baseRecord = await this.prisma.attendanceRecord.update({
        where: { id: existing.id },
        data: {
          checkInAt: existing.checkInAt || now,
          rawCheckInAt: existing.rawCheckInAt || now,
          rawSource: existing.rawSource || 'TRACKER',
          workMode: requestedMode,
          notes: dto.notes ?? existing.notes,
        },
      });
    }

    await this.prisma.attendanceSession.create({
      data: {
        workspaceId,
        attendanceRecordId: baseRecord.id,
        employeeId: emp.id,
        userId: actorId,
        sessionType: requestedMode === 'REMOTE' ? 'REMOTE' : requestedMode === 'FIELD' ? 'FIELD' : 'WORK',
        startedAt: now,
        workMode: requestedMode,
        source: 'TRACKER',
        geofenceStatus:
          dto.insidePlace === true ? 'INSIDE' : dto.insidePlace === false ? 'OUTSIDE' : 'UNVERIFIED',
        locationFlags: dto.locationFlags || null,
        notes: dto.notes || null,
      },
    });

    const recalc = await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, dateKey, {
      actorId,
      now,
      createIfMissing: true,
    });
    const finalRecord = recalc?.record || baseRecord;

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.checked_in',
      resourceType: 'attendance_record',
      resourceId: finalRecord.id,
      newValues: {
        dateKey,
        status: finalRecord.status,
        lateMinutes: finalRecord.lateMinutes,
        discrepancyCode: finalRecord.discrepancyCode,
      },
    });

    return finalRecord;
  }

  async checkOut(actorId: string, workspaceId: string, dto: CheckInDto = {}) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);
    const now = new Date();
    const { dateKey, dateUtc } = await this.reconciliation.resolveOperationalDateKeyForEmployee(workspaceId, emp, now);

    // Also look for any open check-in from yesterday (overnight) if operational date didn't match
    let existing = await this.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateUtc } },
    });
    let resolvedKey = dateKey;
    if (!existing?.checkInAt) {
      const latestOpen = await this.prisma.attendanceRecord.findFirst({
        where: {
          workspaceId,
          employeeId: emp.id,
          checkInAt: { not: null },
          checkOutAt: null,
        },
        orderBy: { date: 'desc' },
      });
      if (latestOpen && now.getTime() - latestOpen.checkInAt!.getTime() < 24 * 3600_000) {
        existing = latestOpen;
        resolvedKey = latestOpen.date.toISOString().slice(0, 10);
      }
    }

    if (!existing || !existing.checkInAt) {
      throw new BadRequestException({ code: 'NO_ACTIVE_CHECKIN', message: 'You have not checked in for the current shift yet.' });
    }
    if (existing.payrollLockedAt) {
      throw new ConflictException({
        code: 'PAYROLL_PERIOD_LOCKED',
        message: 'Attendance for this date is locked by a finalized payroll run. Submit a regularization request.',
      });
    }

    // Close any open BREAK or WORK session cleanly
    const openSessions = await this.prisma.attendanceSession.findMany({
      where: { workspaceId, attendanceRecordId: existing.id, endedAt: null },
    });
    for (const sess of openSessions) {
      const mins = Math.max(0, Math.round((now.getTime() - sess.startedAt.getTime()) / 60_000));
      await this.prisma.attendanceSession.update({
        where: { id: sess.id },
        data: { endedAt: now, durationMinutes: mins },
      });
    }

    await this.prisma.attendanceRecord.update({
      where: { id: existing.id },
      data: {
        checkOutAt: now,
        rawCheckOutAt: existing.rawCheckOutAt || now,
        notes: dto.notes ? [existing.notes, dto.notes].filter(Boolean).join(' | ') : existing.notes,
      },
    });

    const recalc = await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, resolvedKey, {
      actorId,
      now,
      overrideCheckOutAt: now,
      createIfMissing: true,
    });
    const updated = recalc?.record || existing;

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.checked_out',
      resourceType: 'attendance_record',
      resourceId: existing.id,
      newValues: {
        dateKey: resolvedKey,
        workMinutes: updated.workMinutes,
        overtimeMinutes: updated.overtimeMinutes,
        earlyLeaveMinutes: updated.earlyLeaveMinutes,
      },
    });

    return updated;
  }

  async startBreak(actorId: string, workspaceId: string, notes?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);
    const now = new Date();
    const { dateUtc } = await this.reconciliation.resolveOperationalDateKeyForEmployee(workspaceId, emp, now);

    const record = await this.prisma.attendanceRecord.findFirst({
      where: { workspaceId, employeeId: emp.id, date: dateUtc, checkInAt: { not: null }, checkOutAt: null },
    });
    if (!record) {
      throw new BadRequestException({ code: 'NO_ACTIVE_CHECKIN', message: 'Check in first before starting a break.' });
    }

    const activeBreak = await this.prisma.attendanceSession.findFirst({
      where: { workspaceId, attendanceRecordId: record.id, sessionType: 'BREAK', endedAt: null },
    });
    if (activeBreak) {
      throw new BadRequestException({ code: 'BREAK_ALREADY_ACTIVE', message: 'A break session is already running.' });
    }

    return this.prisma.attendanceSession.create({
      data: {
        workspaceId,
        attendanceRecordId: record.id,
        employeeId: emp.id,
        userId: actorId,
        sessionType: 'BREAK',
        startedAt: now,
        workMode: record.workMode,
        source: 'TRACKER',
        notes: notes || null,
      },
    });
  }

  async endBreak(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);
    const now = new Date();

    const activeBreak = await this.prisma.attendanceSession.findFirst({
      where: { workspaceId, employeeId: emp.id, sessionType: 'BREAK', endedAt: null },
      orderBy: { startedAt: 'desc' },
    });
    if (!activeBreak) {
      throw new BadRequestException({ code: 'NO_ACTIVE_BREAK', message: 'No active break session found.' });
    }

    const durationMinutes = Math.max(1, Math.round((now.getTime() - activeBreak.startedAt.getTime()) / 60_000));
    const closed = await this.prisma.attendanceSession.update({
      where: { id: activeBreak.id },
      data: { endedAt: now, durationMinutes },
    });

    const record = await this.prisma.attendanceRecord.findUnique({ where: { id: activeBreak.attendanceRecordId } });
    if (record) {
      await this.reconciliation.recalculateEmployeeDay(
        workspaceId,
        emp.id,
        record.date.toISOString().slice(0, 10),
        { actorId, now },
      );
    }
    return closed;
  }

  async upsertManualAttendance(
    actorId: string,
    workspaceId: string,
    dto: ManualAttendanceDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_EDIT, {
      workspaceId,
    });
    const visibleUserIds = await this.employeesService.getVisibleUserIdsForScope(
      actorId,
      workspaceId,
      scope,
    );

    const employee = await this.resolveTargetEmployee(workspaceId, {
      employeeId: dto.employeeId,
      userId: dto.userId,
    });

    if (visibleUserIds !== null && (!employee.userId || !visibleUserIds.includes(employee.userId))) {
      throw new ForbiddenException('You cannot modify attendance outside your scope.');
    }

    const dateKey = dto.date.slice(0, 10);
    const date = this.normalizeDateUtc(dateKey);
    const existing = await this.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date } },
    });

    const checkInDate = dto.checkInAt ? new Date(dto.checkInAt) : existing?.checkInAt ?? null;
    const checkOutDate = dto.checkOutAt ? new Date(dto.checkOutAt) : existing?.checkOutAt ?? null;

    if (existing?.payrollLockedAt) {
      // Locked by finalized payroll -> trigger recalculation with retro adjustment instead of mutating finalized snapshot!
      const lockRes = await this.reconciliation.recalculateEmployeeDay(workspaceId, employee.id, dateKey, {
        actorId,
        overrideCheckInAt: checkInDate,
        overrideCheckOutAt: checkOutDate,
        regularized: true,
        reason: dto.notes || `Manual attendance override on locked payroll period (${dateKey})`,
      });
      return lockRes?.record || existing;
    }

    const record = await this.prisma.attendanceRecord.upsert({
      where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date } },
      create: {
        workspaceId,
        employeeId: employee.id,
        userId: employee.userId,
        date,
        status: dto.status,
        workMode: dto.workMode || employee.workMode || 'ON_SITE',
        source: 'MANUAL',
        rawSource: 'MANUAL',
        checkInAt: checkInDate,
        checkOutAt: checkOutDate,
        rawCheckInAt: checkInDate,
        rawCheckOutAt: checkOutDate,
        workMinutes: dto.workMinutes || 0,
        payableUnits: dto.status === 'ABSENT' ? 0 : dto.status === 'HALF_DAY' ? 0.5 : 1,
        notes: dto.notes,
        approvedById: actorId,
        approvedAt: new Date(),
      },
      update: {
        status: dto.status,
        ...(dto.workMode !== undefined ? { workMode: dto.workMode } : {}),
        checkInAt: dto.checkInAt ? new Date(dto.checkInAt) : undefined,
        checkOutAt: dto.checkOutAt ? new Date(dto.checkOutAt) : undefined,
        workMinutes: dto.workMinutes !== undefined ? dto.workMinutes : undefined,
        notes: dto.notes,
        approvedById: actorId,
        approvedAt: new Date(),
      },
    });

    const finalRes =
      dto.checkInAt || dto.checkOutAt || dto.status === 'PRESENT' || dto.status === 'REMOTE'
        ? await this.reconciliation.recalculateEmployeeDay(workspaceId, employee.id, dateKey, {
            actorId,
            overrideCheckInAt: checkInDate,
            overrideCheckOutAt: checkOutDate,
            regularized: true,
          })
        : null;

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.manual_updated',
      resourceType: 'attendance_record',
      resourceId: record.id,
      newValues: { employeeId: employee.id, targetUserId: employee.userId, status: dto.status, date: date.toISOString() },
    });

    return finalRes?.record || record;
  }

  async approveAttendance(actorId: string, workspaceId: string, recordId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
    const scope =
      typeof (this.authz as any).getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId })
        : PermissionScope.NO_ACCESS;
    const visibleUserIds = await this.employeesService.getVisibleUserIdsForScope(
      actorId,
      workspaceId,
      scope,
    );

    const record = await this.prisma.attendanceRecord.findFirst({
      where: { id: recordId, workspaceId },
    });
    if (!record) throw new NotFoundException('Attendance record not found.');

    if (visibleUserIds !== null && (!record.userId || !visibleUserIds.includes(record.userId))) {
      throw new ForbiddenException({
        code: 'ATTENDANCE_APPROVE_FORBIDDEN',
        message: 'You cannot approve attendance outside your authorized reporting or department scope.',
      });
    }

    const updated = await this.prisma.attendanceRecord.update({
      where: { id: recordId },
      data: { approvedById: actorId, approvedAt: new Date() },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.approved',
      resourceType: 'attendance_record',
      resourceId: recordId,
    });

    return updated;
  }

  async resolveDiscrepancy(
    actorId: string,
    workspaceId: string,
    recordId: string,
    dto: ResolveDiscrepancyDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
    const record = await this.prisma.attendanceRecord.findFirst({
      where: { id: recordId, workspaceId },
    });
    if (!record) throw new NotFoundException('Attendance record not found.');

    if (record.payrollLockedAt) {
      await this.reconciliation.recalculateEmployeeDay(
        workspaceId,
        record.employeeId,
        record.date.toISOString().slice(0, 10),
        {
          actorId,
          overrideCheckInAt: dto.checkInAt ? new Date(dto.checkInAt) : undefined,
          overrideCheckOutAt: dto.checkOutAt ? new Date(dto.checkOutAt) : undefined,
          regularized: true,
          reason: `Discrepancy ${record.discrepancyCode || ''} ${dto.resolutionStatus}: ${dto.note}`,
        },
      );
    }

    await this.prisma.attendanceRecord.update({
      where: { id: record.id },
      data: {
        discrepancyStatus: dto.resolutionStatus,
        discrepancyResolutionNote: dto.note,
        resolvedById: actorId,
        resolvedAt: new Date(),
        ...(dto.checkInAt && !record.payrollLockedAt ? { checkInAt: new Date(dto.checkInAt) } : {}),
        ...(dto.checkOutAt && !record.payrollLockedAt ? { checkOutAt: new Date(dto.checkOutAt) } : {}),
      },
    });

    if (!record.payrollLockedAt) {
      const recalc = await this.reconciliation.recalculateEmployeeDay(
        workspaceId,
        record.employeeId,
        record.date.toISOString().slice(0, 10),
        {
          actorId,
          overrideCheckInAt: dto.checkInAt ? new Date(dto.checkInAt) : undefined,
          overrideCheckOutAt: dto.checkOutAt ? new Date(dto.checkOutAt) : undefined,
          regularized: true,
        },
      );
      return recalc?.record || record;
    }

    return this.prisma.attendanceRecord.findUnique({ where: { id: record.id } });
  }

  async getAttendanceSettings(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    return this.reconciliation.getAttendanceSettings(workspaceId);
  }

  async updateAttendanceSettings(actorId: string, workspaceId: string, dto: UpdateAttendanceSettingsDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    const updated = await this.reconciliation.updateAttendanceSettings(actorId, workspaceId, {
      ...dto,
      syncHrmsPolicy: true,
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.settings_updated',
      resourceType: 'workspace_settings',
      resourceId: workspaceId,
      newValues: dto as unknown as Record<string, unknown>,
    });
    return updated;
  }

  /**
   * Lists unified attendance regularization / correction requests (shared with HRMS workforce requests).
   */
  async listCorrections(
    actorId: string,
    workspaceId: string,
    query?: { status?: string; employeeId?: string },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const visibleUserIds = await this.employeesService.getVisibleUserIdsForScope(actorId, workspaceId, scope);
    if (visibleUserIds && visibleUserIds.length === 0) return [];

    return this.prisma.hrmsWorkforceRequest.findMany({
      where: {
        workspaceId,
        requestType: 'ATTENDANCE_REGULARIZATION',
        ...(query?.status && query.status !== 'ALL' ? { status: query.status.toUpperCase() } : {}),
        ...(query?.employeeId ? { employeeId: query.employeeId } : {}),
        ...(visibleUserIds !== null ? { userId: { in: visibleUserIds } } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            designation: true,
            department: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    });
  }

  /**
   * Submits an attendance regularization/correction request through the unified ApprovalEngineService
   * & HrmsWorkforceRequest ledger so Attendance-only and HRMS+Attendance workspaces share one pipeline.
   */
  async submitCorrection(actorId: string, workspaceId: string, dto: CreateAttendanceCorrectionDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = dto.employeeId
      ? await this.resolveTargetEmployee(workspaceId, { employeeId: dto.employeeId })
      : await this.ensureEmployeeRecord(workspaceId, actorId);

    const targetDateKey = dto.targetDate.slice(0, 10);
    const targetDate = this.normalizeDateUtc(targetDateKey);

    const row = await this.prisma.hrmsWorkforceRequest.create({
      data: {
        workspaceId,
        employeeId: emp.id,
        userId: emp.userId || actorId,
        requestType: 'ATTENDANCE_REGULARIZATION',
        title: dto.title?.trim() || `Attendance Regularization (${targetDateKey})`,
        targetDate,
        workMode: dto.workMode || emp.workMode || 'ON_SITE',
        payload: {
          checkInAt: dto.requestedCheckInAt || null,
          checkOutAt: dto.requestedCheckOutAt || null,
          source: 'ATTENDANCE_MODULE',
        } as Prisma.InputJsonValue,
        reason: dto.reason.trim(),
        status: 'PENDING',
      },
    });

    try {
      const definition = buildConditionalApprovalDefinition({
        chainConfig: { defaultChain: ['REPORTING_MANAGER', 'HR_MANAGER'] },
        hasApproverCandidates: {
          reportingManager: Boolean(emp.reportingManagerId || emp.primaryManagerEmployeeId),
          departmentHead: Boolean(emp.departmentId),
        },
        entityType: 'HRMS_ATTENDANCE_REGULARIZATION',
        entityId: row.id,
      });
      const appReq = await this.approvalEngine?.submit(actorId, {
        workspaceId,
        checkpoint: 'STATUS',
        checkpointKey: `att_reg:${row.id}`,
        module: 'HRMS',
        entityType: 'HRMS_ATTENDANCE_REGULARIZATION',
        entityId: row.id,
        departmentId: emp.departmentId || null,
        title: row.title,
        remarks: row.reason || null,
        idempotencyKey: `att_reg:${row.id}`,
        pendingChange: {
          type: 'HRMS_WORKFORCE',
          entityType: 'HRMS_ATTENDANCE_REGULARIZATION',
          entityId: row.id,
        },
        selection: {
          definition,
          name: 'Attendance Regularization Approval',
          workflowId: null,
          versionId: null,
          version: 1,
          outcome: 'DEFAULT',
          reason: 'Attendance regularization approval chain',
          evaluations: [],
        },
        skipReadiness: true,
      });
      if (appReq) {
        await this.prisma.hrmsWorkforceRequest.update({
          where: { id: row.id },
          data: { approvalRequestId: appReq.id },
        });
      }
    } catch {
      // Direct HR/manager approval remains available even when Approval Rules aren't enabled
    }

    await this.notifications
      ?.dispatch({
        eventKey: 'hrms.workforce_request.requested',
        workspaceId,
        actorId,
        targetUserId: emp.reportingManagerId || emp.userId || actorId,
        resourceType: 'HRMS_WORKFORCE_REQUEST',
        resourceId: row.id,
        departmentId: emp.departmentId || null,
        variables: {
          user_name: emp.fullName,
          request_type: 'ATTENDANCE_REGULARIZATION',
          date_range: targetDateKey,
        },
      })
      .catch(() => null);

    return this.prisma.hrmsWorkforceRequest.findUnique({
      where: { id: row.id },
      include: { employee: { select: { id: true, fullName: true, employeeCode: true } } },
    });
  }

  async decideCorrection(
    actorId: string,
    workspaceId: string,
    requestId: string,
    dto: DecideAttendanceCorrectionDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
    const req = await this.prisma.hrmsWorkforceRequest.findFirst({
      where: { id: requestId, workspaceId, requestType: 'ATTENDANCE_REGULARIZATION' },
      include: { employee: true },
    });
    if (!req) throw new NotFoundException('Attendance regularization request not found.');
    if (req.status !== 'PENDING') {
      return req;
    }

    if (req.approvalRequestId && this.approvalEngine) {
      const ar = await this.prisma.approvalRequest.findFirst({
        where: { id: req.approvalRequestId, workspaceId, status: { in: ['PENDING', 'IN_REVIEW'] } },
      });
      if (ar) {
        try {
          await this.approvalEngine.decide(actorId, ar.id, { decision: dto.decision, comment: dto.comment });
        } catch {
          await this.prisma.approvalRequest
            .update({
              where: { id: ar.id },
              data: {
                status: dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
                resolvedAt: new Date(),
                resolvedById: actorId,
              },
            })
            .catch(() => null);
        }
      }
    }

    const outcome = dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const updated = await this.prisma.hrmsWorkforceRequest.update({
      where: { id: req.id },
      data: {
        status: outcome,
        reviewedById: actorId,
        reviewedAt: new Date(),
        reviewComment: dto.comment || null,
      },
    });

    if (outcome === 'APPROVED' && req.targetDate) {
      const payload = (req.payload as Record<string, any> | null) || {};
      const dateKey = formatDateKeyInTz(req.targetDate, 'UTC');
      await this.reconciliation.recalculateEmployeeDay(workspaceId, req.employeeId, dateKey, {
        actorId,
        overrideCheckInAt: payload.checkInAt ? new Date(payload.checkInAt) : undefined,
        overrideCheckOutAt: payload.checkOutAt ? new Date(payload.checkOutAt) : undefined,
        regularized: true,
        regularizationRequestId: req.id,
        reason: req.reason || dto.comment || 'Approved attendance regularization',
        createIfMissing: true,
      });
    }

    await this.notifications
      ?.dispatch({
        eventKey: 'hrms.workforce_request.decided',
        workspaceId,
        actorId,
        targetUserId: req.employee.userId || actorId,
        recipientUserIds: req.employee.userId ? [req.employee.userId] : [],
        resourceType: 'HRMS_WORKFORCE_REQUEST',
        resourceId: req.id,
        variables: {
          user_name: req.employee.fullName,
          request_type: 'ATTENDANCE_REGULARIZATION',
          decision_status: outcome,
          decision_reason: dto.comment || '',
        },
      })
      .catch(() => null);

    return updated;
  }

  /**
   * Honest Attendance capture-source telemetry replacing hardcoded static device placeholders.
   */
  async getAttendanceSources(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const since30d = new Date(Date.now() - 30 * 86400_000);
    const [groupedSources, geofenceStamps, openDiscrepancies] = await Promise.all([
      this.prisma.attendanceRecord.groupBy({
        by: ['source'],
        where: { workspaceId, date: { gte: since30d } },
        _count: { _all: true },
      }),
      this.prisma.locationAttendanceStamp.count({
        where: { workspaceId, recordedAt: { gte: since30d } },
      }),
      this.prisma.attendanceRecord.count({
        where: { workspaceId, discrepancyStatus: 'OPEN' },
      }),
    ]);

    const sourceCounts = new Map<string, number>();
    for (const g of groupedSources) {
      sourceCounts.set(g.source, g._count._all);
    }

    return {
      windowDays: 30,
      openDiscrepancies,
      sources: [
        {
          key: 'WEB_MOBILE_TRACKER',
          label: 'Web & Mobile Clock-In',
          status: 'ACTIVE',
          recordsCount30d: sourceCounts.get('TRACKER') || 0,
          description: 'Live employee check-in/out and break session capture.',
        },
        {
          key: 'LOCATION_GEOFENCING',
          label: 'GPS & Geofence Verification',
          status: geofenceStamps > 0 ? 'ACTIVE' : 'READY',
          recordsCount30d: geofenceStamps,
          description: 'Location Intelligence stamps attached to attendance check-in/out.',
        },
        {
          key: 'LEAVE_RECONCILIATION',
          label: 'Leave & Holiday Sync',
          status: 'ACTIVE',
          recordsCount30d: (sourceCounts.get('LEAVE_SYNC') || 0) + (sourceCounts.get('HOLIDAY_SYNC') || 0),
          description: 'Automatic reconciliation of approved full/half-day/hourly leaves and holidays.',
        },
        {
          key: 'MANUAL_AND_REGULARIZATION',
          label: 'HR Manual & Regularizations',
          status: 'ACTIVE',
          recordsCount30d: (sourceCounts.get('MANUAL') || 0) + (sourceCounts.get('REGULARIZATION') || 0),
          description: 'Approved regularizations and authorized supervisor adjustments.',
        },
        {
          key: 'BIOMETRIC_HARDWARE',
          label: 'External Biometric Terminals',
          status: 'INTEGRATION_NOT_CONFIGURED',
          recordsCount30d: 0,
          description: 'Direct physical ZKTeco/Anviz/Hikvision push middleware is not configured in this deployment; use API/CSV import or Location Check-In.',
        },
      ],
    };
  }
}
