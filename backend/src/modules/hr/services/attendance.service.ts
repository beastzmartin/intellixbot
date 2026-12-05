import { Injectable, BadRequestException, NotFoundException, ForbiddenException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { EmployeesService } from './employees.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { CheckInDto, ManualAttendanceDto } from '../dto/hr.dto';
import { resolveWorkspaceTimeBoundaries } from '../../dashboards/helpers/dashboard-metrics.helper';

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly audit: AuditService,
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

  private async ensureEmployeeRecord(workspaceId: string, userId: string) {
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
    query?: { from?: string; to?: string; userId?: string; departmentId?: string; status?: string },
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
      if (visibleUserIds) {
        if (query?.userId && !visibleUserIds.includes(query.userId)) {
          throw new ForbiddenException('You cannot view attendance outside your authorized scope.');
        }
        where.userId = query?.userId ? query.userId : { in: visibleUserIds };
      } else if (query?.userId) {
        where.userId = query.userId;
      }

      if (query?.status && query.status !== 'ALL') {
        where.status = query.status;
      }

      if (query?.from || query?.to) {
        where.date = {};
        if (query.from) where.date.gte = this.normalizeDateUtc(query.from);
        if (query.to) where.date.lte = this.normalizeDateUtc(query.to);
      }

      if (query?.departmentId) {
        where.employee = { departmentId: query.departmentId };
      }

      return await this.prisma.attendanceRecord.findMany({
        where,
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              designation: true,
              department: { select: { id: true, name: true, code: true } },
            },
          },
          user: { select: { id: true, displayName: true, avatarUrl: true } },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      });
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('listAttendance');
        if (scope === PermissionScope.NO_ACCESS) return [];
        let rows = Array.from(this.devStore.attendanceRecords.values()).filter(
          (r) => r.workspaceId === workspaceId,
        );
        if (scope === PermissionScope.OWN || scope === PermissionScope.ASSIGNED) {
          rows = rows.filter((r) => r.userId === actorId);
        } else if (query?.userId) {
          rows = rows.filter((r) => r.userId === query.userId);
        }
        if (query?.status && query.status !== 'ALL') {
          rows = rows.filter((r) => r.status === query.status);
        }
        return rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      }
      throw err;
    }
  }

  async checkIn(actorId: string, workspaceId: string, dto?: CheckInDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const { dateUtc: today, dateKey } = await this.getWorkspaceTodayDateUtc(workspaceId);
    const now = new Date();
    try {
      const employee = await this.ensureEmployeeRecord(workspaceId, actorId);

      const existing = await this.prisma.attendanceRecord.findUnique({
        where: { workspaceId_userId_date: { workspaceId, userId: actorId, date: today } },
      });

      if (existing?.checkInAt) {
        throw new BadRequestException('You have already checked in today.');
      }

      const settings = await this.prisma.workspaceSettings.findUnique({ where: { workspaceId } });
      let status = 'PRESENT';
      if (settings?.workStartTime) {
        const [h, m] = settings.workStartTime.split(':').map((n) => parseInt(n, 10));
        if (!Number.isNaN(h) && !Number.isNaN(m)) {
          const expectedStart = new Date(today);
          expectedStart.setUTCHours(h, m + 15, 0, 0);
          if (now > expectedStart) {
            status = 'LATE';
          }
        }
      }

      const record = await this.prisma.attendanceRecord.upsert({
        where: { workspaceId_userId_date: { workspaceId, userId: actorId, date: today } },
        create: {
          workspaceId,
          employeeId: employee.id,
          userId: actorId,
          date: today,
          status,
          checkInAt: now,
          notes: dto?.notes,
        },
        update: {
          status,
          checkInAt: now,
          notes: dto?.notes,
        },
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true } },
        },
      });

      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'attendance.checked_in',
        resourceType: 'attendance_record',
        resourceId: record.id,
        metadata: { status, date: today.toISOString() },
      });

      return record;
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('attendance.checkIn');
        const recKey = `${workspaceId}:${actorId}:${dateKey}`;
        const existing = this.devStore.attendanceRecords.get(recKey);
        if (existing?.checkInAt) {
          throw new BadRequestException('You have already checked in today.');
        }
        const emp =
          Array.from(this.devStore.employees.values()).find(
            (e) => e.workspaceId === workspaceId && e.userId === actorId && !e.deletedAt,
          ) || {
            id: `dev_emp_${actorId}`,
            workspaceId,
            userId: actorId,
            employeeCode: 'EMP-0001',
            fullName: 'Workspace Member',
            designation: 'Member',
            department: null,
            status: 'ACTIVE',
          };
        this.devStore.employees.set(emp.id, emp);
        const record = {
          id: existing?.id || this.devStore.nextId('att'),
          workspaceId,
          employeeId: emp.id,
          userId: actorId,
          date: today.toISOString(),
          status: 'PRESENT',
          checkInAt: now.toISOString(),
          checkOutAt: null,
          workMinutes: 0,
          notes: dto?.notes || null,
          approvedAt: null,
          createdAt: now.toISOString(),
          employee: { id: emp.id, employeeCode: emp.employeeCode, fullName: emp.fullName, designation: emp.designation, department: emp.department },
          user: { id: actorId, displayName: emp.fullName, avatarUrl: null },
        };
        this.devStore.attendanceRecords.set(recKey, record);
        return record;
      }
      throw err;
    }
  }

  async checkOut(actorId: string, workspaceId: string, dto?: CheckInDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const { dateUtc: today, dateKey } = await this.getWorkspaceTodayDateUtc(workspaceId);
    const now = new Date();
    try {
      const existing = await this.prisma.attendanceRecord.findUnique({
        where: { workspaceId_userId_date: { workspaceId, userId: actorId, date: today } },
      });

      if (!existing || !existing.checkInAt) {
        throw new BadRequestException('You must check in before checking out.');
      }

      if (existing.checkOutAt) {
        throw new BadRequestException('You have already checked out today.');
      }

      const workMinutes = Math.max(
        0,
        Math.round((now.getTime() - existing.checkInAt.getTime()) / 60000),
      );

      const record = await this.prisma.attendanceRecord.update({
        where: { id: existing.id },
        data: {
          checkOutAt: now,
          workMinutes,
          notes: dto?.notes || existing.notes,
        },
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true } },
        },
      });

      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'attendance.checked_out',
        resourceType: 'attendance_record',
        resourceId: record.id,
        metadata: { workMinutes },
      });

      return record;
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('attendance.checkOut');
        const recKey = `${workspaceId}:${actorId}:${dateKey}`;
        const existing = this.devStore.attendanceRecords.get(recKey);
        if (!existing || !existing.checkInAt) {
          throw new BadRequestException('You must check in before checking out.');
        }
        if (existing.checkOutAt) {
          throw new BadRequestException('You have already checked out today.');
        }
        const workMinutes = Math.max(
          1,
          Math.round((now.getTime() - new Date(existing.checkInAt).getTime()) / 60000),
        );
        const updated = {
          ...existing,
          checkOutAt: now.toISOString(),
          workMinutes,
          notes: dto?.notes || existing.notes,
        };
        this.devStore.attendanceRecords.set(recKey, updated);
        return updated;
      }
      throw err;
    }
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
    if (visibleUserIds && !visibleUserIds.includes(dto.userId)) {
      throw new ForbiddenException('You cannot modify attendance outside your scope.');
    }

    const employee = await this.ensureEmployeeRecord(workspaceId, dto.userId);
    const date = this.normalizeDateUtc(dto.date);

    const record = await this.prisma.attendanceRecord.upsert({
      where: { workspaceId_userId_date: { workspaceId, userId: dto.userId, date } },
      create: {
        workspaceId,
        employeeId: employee.id,
        userId: dto.userId,
        date,
        status: dto.status,
        checkInAt: dto.checkInAt ? new Date(dto.checkInAt) : null,
        checkOutAt: dto.checkOutAt ? new Date(dto.checkOutAt) : null,
        workMinutes: dto.workMinutes || 0,
        notes: dto.notes,
        approvedById: actorId,
        approvedAt: new Date(),
      },
      update: {
        status: dto.status,
        checkInAt: dto.checkInAt ? new Date(dto.checkInAt) : undefined,
        checkOutAt: dto.checkOutAt ? new Date(dto.checkOutAt) : undefined,
        workMinutes: dto.workMinutes !== undefined ? dto.workMinutes : undefined,
        notes: dto.notes,
        approvedById: actorId,
        approvedAt: new Date(),
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.manual_updated',
      resourceType: 'attendance_record',
      resourceId: record.id,
      newValues: { targetUserId: dto.userId, status: dto.status, date: date.toISOString() },
    });

    return record;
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
}
