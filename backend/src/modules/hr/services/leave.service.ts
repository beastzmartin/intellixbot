import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { EmployeesService } from './employees.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { CreateLeaveRequestDto, ReviewLeaveRequestDto } from '../dto/hr.dto';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { eachDateKey } from '../../hrms/domain/workforce-calculator';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';

@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly audit: AuditService,
    private readonly reconciliation: AttendanceReconciliationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly notificationEngine?: NotificationEngineService,
  ) {}

  async listLeaveRequests(
    actorId: string,
    workspaceId: string,
    query?: { status?: string; userId?: string; departmentId?: string },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.LEAVE_VIEW, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.LEAVE_VIEW, {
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
          throw new ForbiddenException('You cannot view leave requests outside your scope.');
        }
        where.userId = query?.userId ? query.userId : { in: visibleUserIds };
      } else if (query?.userId) {
        where.userId = query.userId;
      }

      if (query?.status && query.status !== 'ALL') {
        where.status = query.status;
      }

      if (query?.departmentId) {
        where.employee = { departmentId: query.departmentId };
      }

      return await this.prisma.leaveRequest.findMany({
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
        orderBy: [{ createdAt: 'desc' }],
      });
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('listLeaveRequests');
        if (scope === PermissionScope.NO_ACCESS) return [];
        let rows = Array.from(this.devStore.leaveRequests.values()).filter(
          (l) => l.workspaceId === workspaceId,
        );
        if (scope === PermissionScope.OWN || scope === PermissionScope.ASSIGNED) {
          rows = rows.filter((l) => l.userId === actorId);
        }
        if (query?.status && query.status !== 'ALL') {
          rows = rows.filter((l) => l.status === query.status);
        }
        return rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }
      throw err;
    }
  }

  async createLeaveRequest(actorId: string, workspaceId: string, dto: CreateLeaveRequestDto) {
    await this.authz.assertPermission(actorId, PermissionKey.LEAVE_CREATE, { workspaceId });

    const startDate = new Date(dto.startDate);
    const endDate = new Date(dto.endDate);
    if (endDate < startDate) {
      throw new BadRequestException('End date cannot be earlier than start date.');
    }

    try {
      let employee = dto.employeeId
        ? await this.prisma.employee.findFirst({ where: { id: dto.employeeId, workspaceId, deletedAt: null } })
        : await this.prisma.employee.findUnique({ where: { workspaceId_userId: { workspaceId, userId: actorId } } });
      if (!employee) {
        const user = await this.prisma.user.findUnique({
          where: { id: actorId },
          select: { displayName: true, email: true, phoneNumber: true },
        });
        const membership = await this.prisma.workspaceMembership.findUnique({
          where: { workspaceId_userId: { workspaceId, userId: actorId } },
        });
        const code = await this.employeesService.generateUniqueEmployeeCode(workspaceId);
        employee = await this.prisma.employee.create({
          data: {
            workspaceId,
            userId: actorId,
            membershipId: membership?.id,
            departmentId: membership?.departmentId ?? null,
            designation: membership?.designation ?? null,
            reportingManagerId: membership?.reportingManagerId ?? null,
            employmentType: membership?.employmentType || 'FULL_TIME',
            employeeCode: code,
            fullName: user?.displayName || 'Workspace Member',
            email: user?.email,
            phoneNumber: user?.phoneNumber,
            status: 'ACTIVE',
          },
        });
      }

      const overlapping = await this.prisma.leaveRequest.findFirst({
        where: {
          workspaceId,
          employeeId: employee.id,
          status: { in: ['PENDING', 'APPROVED'] },
          startDate: { lte: endDate },
          endDate: { gte: startDate },
        },
      });

      if (overlapping) {
        throw new BadRequestException(
          'You already have a pending or approved leave request covering these dates.',
        );
      }

      const durationMode = (dto.durationMode || 'FULL_DAY').toUpperCase();
      const msPerDay = 24 * 60 * 60 * 1000;
      const calculatedDays =
        durationMode === 'HALF_DAY'
          ? 0.5
          : durationMode === 'HOURLY'
            ? 0.25
            : Math.max(1, Math.round((endDate.getTime() - startDate.getTime()) / msPerDay) + 1);
      const totalDays = dto.totalDays ?? calculatedDays;

      const normalizedCode = dto.leaveType.toUpperCase();
      const matchedType = await this.prisma.hrmsLeaveType.findFirst({
        where: {
          workspaceId,
          deletedAt: null,
          isActive: true,
          OR: [
            { code: normalizedCode },
            ...(normalizedCode === 'ANNUAL' ? [{ code: 'EARNED' }, { code: 'PAID' }] : []),
          ],
        },
      });

      const leaveYear = startDate.getUTCFullYear();
      if (matchedType) {
        const bal = await this.prisma.hrmsLeaveBalance.findUnique({
          where: {
            workspaceId_employeeId_leaveTypeId_year: {
              workspaceId,
              employeeId: employee.id,
              leaveTypeId: matchedType.id,
              year: leaveYear,
            },
          },
        });
        if (bal) {
          const available =
            bal.allocated + bal.accrued + bal.carriedForward + bal.adjusted - (bal.used + bal.encashed + bal.expired + bal.pending);
          if (!matchedType.negativeBalanceAllowed && available < totalDays) {
            throw new BadRequestException(
              `Insufficient ${matchedType.name} balance (${available.toFixed(1)} available, ${totalDays} requested).`,
            );
          }
          await this.prisma.hrmsLeaveBalance.update({
            where: { id: bal.id },
            data: { pending: bal.pending + totalDays },
          });
        }
      }

      const request = await this.prisma.leaveRequest.create({
        data: {
          workspaceId,
          employeeId: employee.id,
          userId: employee.userId,
          leaveType: normalizedCode,
          leaveTypeId: matchedType?.id ?? null,
          startDate,
          endDate,
          durationMode,
          halfDaySlot: dto.halfDaySlot || null,
          startTime: dto.startTime || null,
          endTime: dto.endTime || null,
          totalDays,
          workingDaysCount: totalDays,
          reason: dto.reason,
          status: 'PENDING',
        },
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true } },
        },
      });

      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'leave.requested',
        resourceType: 'leave_request',
        resourceId: request.id,
        newValues: { leaveType: dto.leaveType, totalDays: request.totalDays },
      });

      await this.notificationEngine
        ?.dispatch({
          eventKey: 'leave.requested',
          workspaceId,
          actorId,
          targetUserId: actorId,
          resourceType: 'LEAVE',
          resourceId: request.id,
          departmentId: employee.departmentId || null,
          variables: {
            user_name: employee.fullName,
            employee_name: employee.fullName,
            leave_type: dto.leaveType,
            date_range: `${startDate.toISOString().slice(0, 10)} to ${endDate.toISOString().slice(0, 10)}`,
            total_days: request.totalDays,
          },
        })
        .catch(() => null);

      return request;
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('leave.create');
        const msPerDay = 24 * 60 * 60 * 1000;
        const calculatedDays = Math.max(
          1,
          Math.round((endDate.getTime() - startDate.getTime()) / msPerDay) + 1,
        );
        const emp =
          Array.from(this.devStore.employees.values()).find(
            (e) => e.workspaceId === workspaceId && e.userId === actorId && !e.deletedAt,
          ) || { id: `dev_emp_${actorId}`, employeeCode: 'EMP-0001', fullName: 'Workspace Member' };
        const req = {
          id: this.devStore.nextId('leave'),
          workspaceId,
          employeeId: emp.id,
          userId: actorId,
          leaveType: dto.leaveType,
          startDate: startDate.toISOString(),
          endDate: endDate.toISOString(),
          totalDays: dto.totalDays ?? calculatedDays,
          reason: dto.reason || null,
          status: 'PENDING',
          createdAt: new Date().toISOString(),
          employee: { id: emp.id, employeeCode: emp.employeeCode, fullName: emp.fullName },
          user: { id: actorId, displayName: emp.fullName, avatarUrl: null },
        };
        this.devStore.leaveRequests.set(req.id, req);
        return req;
      }
      throw err;
    }
  }

  async approveLeaveRequest(
    actorId: string,
    workspaceId: string,
    leaveId: string,
    dto?: ReviewLeaveRequestDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.LEAVE_APPROVE, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.LEAVE_APPROVE, {
      workspaceId,
    });
    try {
      const visibleUserIds = await this.employeesService.getVisibleUserIdsForScope(
        actorId,
        workspaceId,
        scope,
      );

      const leave = await this.prisma.leaveRequest.findFirst({
        where: { id: leaveId, workspaceId },
      });

      if (!leave) {
        throw new NotFoundException('Leave request not found.');
      }

      if (visibleUserIds && (!leave.userId || !visibleUserIds.includes(leave.userId))) {
        throw new ForbiddenException('You do not have authority to approve this leave request.');
      }

      if (leave.status !== 'PENDING') {
        throw new BadRequestException(`Leave request is already '${leave.status}'.`);
      }

      const updated = await this.prisma.leaveRequest.update({
        where: { id: leaveId },
        data: {
          status: 'APPROVED',
          reviewedById: actorId,
          reviewedAt: new Date(),
          reviewComment: dto?.comment,
        },
      });

      // Sync linked HRMS leave balance & ledger if configured
      if (leave.leaveTypeId) {
        const year = leave.startDate.getUTCFullYear();
        const bal = await this.prisma.hrmsLeaveBalance.findUnique({
          where: {
            workspaceId_employeeId_leaveTypeId_year: {
              workspaceId,
              employeeId: leave.employeeId,
              leaveTypeId: leave.leaveTypeId,
              year,
            },
          },
        });
        if (bal) {
          const nextPending = Math.max(0, bal.pending - leave.totalDays);
          const nextUsed = bal.used + leave.totalDays;
          await this.prisma.hrmsLeaveBalance.update({
            where: { id: bal.id },
            data: { pending: nextPending, used: nextUsed },
          });
          const balanceAfter =
            bal.allocated + bal.accrued + bal.carriedForward + bal.adjusted - (nextUsed + bal.encashed + bal.expired);
          await this.prisma.hrmsLeaveLedger.create({
            data: {
              workspaceId,
              employeeId: leave.employeeId,
              leaveTypeId: leave.leaveTypeId,
              year,
              entryType: 'LEAVE_DEBIT',
              deltaDays: -leave.totalDays,
              balanceAfter,
              referenceType: 'LEAVE_REQUEST',
              referenceId: leave.id,
              idempotencyKey: `hr_leave_debit:${leave.id}`,
              note: `Approved leave ${leave.startDate.toISOString().slice(0, 10)} to ${leave.endDate.toISOString().slice(0, 10)}`,
              actorId,
            },
          });
        }
      }

      // Authoritatively reconcile AttendanceRecord for every date in [startDate, endDate]
      const keys = eachDateKey(leave.startDate.toISOString().slice(0, 10), leave.endDate.toISOString().slice(0, 10));
      for (const dk of keys) {
        await this.reconciliation.recalculateEmployeeDay(workspaceId, leave.employeeId, dk, {
          actorId,
          createIfMissing: true,
          reason: `Leave approved (${leave.leaveType})`,
        });
      }

      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'leave.approved',
        resourceType: 'leave_request',
        resourceId: leaveId,
        metadata: { targetUserId: leave.userId, comment: dto?.comment },
      });

      await this.notificationEngine
        ?.dispatch({
          eventKey: 'leave.decided',
          workspaceId,
          actorId,
          targetUserId: leave.userId || undefined,
          recipientUserIds: leave.userId ? [leave.userId] : [],
          resourceType: 'LEAVE',
          resourceId: leaveId,
          variables: {
            leave_type: leave.leaveType,
            decision_status: 'APPROVED',
            decision_reason: dto?.comment || '',
          },
        })
        .catch(() => null);

      return updated;
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const leave = this.devStore.leaveRequests.get(leaveId);
        if (!leave || leave.workspaceId !== workspaceId) throw new NotFoundException('Leave request not found.');
        if (leave.status !== 'PENDING') throw new BadRequestException(`Leave request is already '${leave.status}'.`);
        const updated = { ...leave, status: 'APPROVED', reviewedById: actorId, reviewedAt: new Date().toISOString(), reviewComment: dto?.comment };
        this.devStore.leaveRequests.set(leaveId, updated);
        return updated;
      }
      throw err;
    }
  }

  async rejectLeaveRequest(
    actorId: string,
    workspaceId: string,
    leaveId: string,
    dto?: ReviewLeaveRequestDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.LEAVE_REJECT, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.LEAVE_REJECT, {
      workspaceId,
    });
    try {
      const visibleUserIds = await this.employeesService.getVisibleUserIdsForScope(
        actorId,
        workspaceId,
        scope,
      );

      const leave = await this.prisma.leaveRequest.findFirst({
        where: { id: leaveId, workspaceId },
      });

      if (!leave) {
        throw new NotFoundException('Leave request not found.');
      }

      if (visibleUserIds && (!leave.userId || !visibleUserIds.includes(leave.userId))) {
        throw new ForbiddenException('You do not have authority to reject this leave request.');
      }

      if (leave.status !== 'PENDING') {
        throw new BadRequestException(`Leave request is already '${leave.status}'.`);
      }

      const updated = await this.prisma.leaveRequest.update({
        where: { id: leaveId },
        data: {
          status: 'REJECTED',
          reviewedById: actorId,
          reviewedAt: new Date(),
          reviewComment: dto?.comment,
        },
      });

      if (leave.leaveTypeId) {
        const year = leave.startDate.getUTCFullYear();
        const bal = await this.prisma.hrmsLeaveBalance.findUnique({
          where: {
            workspaceId_employeeId_leaveTypeId_year: {
              workspaceId,
              employeeId: leave.employeeId,
              leaveTypeId: leave.leaveTypeId,
              year,
            },
          },
        });
        if (bal) {
          await this.prisma.hrmsLeaveBalance.update({
            where: { id: bal.id },
            data: { pending: Math.max(0, bal.pending - leave.totalDays) },
          });
        }
      }

      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'leave.rejected',
        resourceType: 'leave_request',
        resourceId: leaveId,
        metadata: { targetUserId: leave.userId, comment: dto?.comment },
      });

      await this.notificationEngine
        ?.dispatch({
          eventKey: 'leave.decided',
          workspaceId,
          actorId,
          targetUserId: leave.userId || undefined,
          recipientUserIds: leave.userId ? [leave.userId] : [],
          resourceType: 'LEAVE',
          resourceId: leaveId,
          variables: {
            leave_type: leave.leaveType,
            decision_status: 'REJECTED',
            decision_reason: dto?.comment || '',
          },
        })
        .catch(() => null);

      return updated;
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const leave = this.devStore.leaveRequests.get(leaveId);
        if (!leave || leave.workspaceId !== workspaceId) throw new NotFoundException('Leave request not found.');
        if (leave.status !== 'PENDING') throw new BadRequestException(`Leave request is already '${leave.status}'.`);
        const updated = { ...leave, status: 'REJECTED', reviewedById: actorId, reviewedAt: new Date().toISOString(), reviewComment: dto?.comment };
        this.devStore.leaveRequests.set(leaveId, updated);
        return updated;
      }
      throw err;
    }
  }

  async cancelLeaveRequest(actorId: string, workspaceId: string, leaveId: string) {
    const leave = await this.prisma.leaveRequest.findFirst({
      where: { id: leaveId, workspaceId },
    });

    if (!leave) {
      throw new NotFoundException('Leave request not found.');
    }

    if (leave.userId !== actorId) {
      await this.authz.assertPermission(actorId, PermissionKey.LEAVE_MANAGE, { workspaceId });
    }

    if (!['PENDING', 'APPROVED'].includes(leave.status)) {
      throw new BadRequestException('Only pending or approved leave requests can be cancelled.');
    }

    const wasApproved = leave.status === 'APPROVED';
    const updated = await this.prisma.leaveRequest.update({
      where: { id: leaveId },
      data: {
        status: 'CANCELLED',
        cancelledById: actorId,
        cancelledAt: new Date(),
      },
    });

    if (leave.leaveTypeId) {
      const year = leave.startDate.getUTCFullYear();
      const bal = await this.prisma.hrmsLeaveBalance.findUnique({
        where: {
          workspaceId_employeeId_leaveTypeId_year: {
            workspaceId,
            employeeId: leave.employeeId,
            leaveTypeId: leave.leaveTypeId,
            year,
          },
        },
      });
      if (bal) {
        if (wasApproved) {
          const nextUsed = Math.max(0, bal.used - leave.totalDays);
          await this.prisma.hrmsLeaveBalance.update({
            where: { id: bal.id },
            data: { used: nextUsed },
          });
          const balanceAfter =
            bal.allocated + bal.accrued + bal.carriedForward + bal.adjusted - (nextUsed + bal.encashed + bal.expired);
          await this.prisma.hrmsLeaveLedger.create({
            data: {
              workspaceId,
              employeeId: leave.employeeId,
              leaveTypeId: leave.leaveTypeId,
              year,
              entryType: 'LEAVE_REVERSAL',
              deltaDays: leave.totalDays,
              balanceAfter,
              referenceType: 'LEAVE_REQUEST',
              referenceId: leave.id,
              idempotencyKey: `hr_leave_cancel:${leave.id}`,
              note: `Approved leave cancelled (${leave.startDate.toISOString().slice(0, 10)})`,
              actorId,
            },
          });
        } else {
          await this.prisma.hrmsLeaveBalance.update({
            where: { id: bal.id },
            data: { pending: Math.max(0, bal.pending - leave.totalDays) },
          });
        }
      }
    }

    if (wasApproved) {
      const keys = eachDateKey(leave.startDate.toISOString().slice(0, 10), leave.endDate.toISOString().slice(0, 10));
      for (const dk of keys) {
        await this.reconciliation.recalculateEmployeeDay(workspaceId, leave.employeeId, dk, {
          actorId,
          reason: `Approved leave cancelled (${leave.leaveType})`,
        });
      }
    }

    return updated;
  }
}
