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

@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly audit: AuditService,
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
      let employee = await this.prisma.employee.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: actorId } },
      });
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
          userId: actorId,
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

      const msPerDay = 24 * 60 * 60 * 1000;
      const calculatedDays = Math.max(
        1,
        Math.round((endDate.getTime() - startDate.getTime()) / msPerDay) + 1,
      );

      const request = await this.prisma.leaveRequest.create({
        data: {
          workspaceId,
          employeeId: employee.id,
          userId: actorId,
          leaveType: dto.leaveType,
          startDate,
          endDate,
          totalDays: dto.totalDays ?? calculatedDays,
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
            leave_type: dto.leaveType,
            start_date: startDate.toISOString().slice(0, 10),
            end_date: endDate.toISOString().slice(0, 10),
            total_days: request.totalDays,
            employee_name: employee.fullName,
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
            decision: 'APPROVED',
            comment: dto?.comment || '',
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
            decision: 'REJECTED',
            comment: dto?.comment || '',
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

    if (leave.status !== 'PENDING') {
      throw new BadRequestException('Only pending leave requests can be cancelled.');
    }

    return this.prisma.leaveRequest.update({
      where: { id: leaveId },
      data: { status: 'CANCELLED' },
    });
  }
}
