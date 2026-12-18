import {
  Inject,
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { assertNotRequestMaker, decideLinkedApproval } from '../../approvals/services/linked-approval.helper';
import { AuditService } from '../../audit/audit.service';
import { EmployeesService } from './employees.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { CreateLeaveRequestDto, ReviewLeaveRequestDto } from '../dto/hr.dto';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { eachDateKey, parseHhMmMinutes } from '../../hrms/domain/workforce-calculator';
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
    @Optional() @Inject(forwardRef(() => ApprovalEngineService)) private readonly approvalEngine?: ApprovalEngineService,
  ) {}

  async listLeaveRequests(
    actorId: string,
    workspaceId: string,
    query?: { status?: string; userId?: string; employeeId?: string; departmentId?: string },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.LEAVE_VIEW, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.LEAVE_VIEW, {
      workspaceId,
    });
    try {
      const visibleEmployeeIds =
        typeof (this.employeesService as any).getVisibleEmployeeIdsForScope === 'function'
          ? await (this.employeesService as any).getVisibleEmployeeIdsForScope(actorId, workspaceId, scope)
          : await this.employeesService.getVisibleUserIdsForScope(actorId, workspaceId, scope);

      if (visibleEmployeeIds && visibleEmployeeIds.length === 0) {
        return [];
      }

      const where: any = { workspaceId };
      if (visibleEmployeeIds) {
        if (query?.employeeId) {
          if (!visibleEmployeeIds.includes(query.employeeId)) {
            throw new ForbiddenException('You cannot view leave requests outside your scope.');
          }
          where.employeeId = query.employeeId;
        } else {
          where.employeeId = { in: visibleEmployeeIds };
        }
        if (query?.userId) {
          const targetEmps = await this.prisma.employee.findMany({
            where: { workspaceId, userId: query.userId, deletedAt: null },
            select: { id: true },
          });
          if (!targetEmps.some((e) => visibleEmployeeIds.includes(e.id))) {
            throw new ForbiddenException('You cannot view leave requests outside your scope.');
          }
          where.userId = query.userId;
        }
      } else {
        if (query?.employeeId) where.employeeId = query.employeeId;
        if (query?.userId) where.userId = query.userId;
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

      if (dto.employeeId && !employee) {
        throw new NotFoundException('Employee profile not found in this workspace.');
      }
      if (employee && employee.userId !== actorId) {
        await this.authz.assertPermission(actorId, PermissionKey.LEAVE_MANAGE, { workspaceId });
        const manageScope = await this.authz.getEffectiveScope(actorId, PermissionKey.LEAVE_MANAGE, { workspaceId });
        const visibleEmpIds =
          typeof (this.employeesService as any).getVisibleEmployeeIdsForScope === 'function'
            ? await (this.employeesService as any).getVisibleEmployeeIdsForScope(actorId, workspaceId, manageScope)
            : null;
        if (visibleEmpIds && !visibleEmpIds.includes(employee.id)) {
          throw new ForbiddenException({
            code: 'LEAVE_IMPERSONATION_FORBIDDEN',
            message: 'You cannot submit leave requests on behalf of employees outside your authorized scope.',
          });
        }
      }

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

      const overlappingList =
        typeof (this.prisma.leaveRequest as any).findMany === 'function'
          ? await this.prisma.leaveRequest.findMany({
              where: {
                workspaceId,
                employeeId: employee.id,
                status: { in: ['PENDING', 'APPROVED'] },
                startDate: { lte: endDate },
                endDate: { gte: startDate },
              },
            })
          : await this.prisma.leaveRequest
              .findFirst({
                where: {
                  workspaceId,
                  employeeId: employee.id,
                  status: { in: ['PENDING', 'APPROVED'] },
                  startDate: { lte: endDate },
                  endDate: { gte: startDate },
                },
              })
              .then((r) => (r ? [r] : []));

      const durationMode = (dto.durationMode || 'FULL_DAY').toUpperCase();
      if (overlappingList.length > 0) {
        const hasConflict = overlappingList.some((o: any) => {
          if (o.durationMode !== 'HOURLY' || durationMode !== 'HOURLY') return true;
          if (!o.startTime || !o.endTime || !dto.startTime || !dto.endTime) return true;
          const s1 = parseHhMmMinutes(o.startTime);
          const e1 = parseHhMmMinutes(o.endTime);
          const s2 = parseHhMmMinutes(dto.startTime);
          const e2 = parseHhMmMinutes(dto.endTime);
          if (!Number.isFinite(s1) || !Number.isFinite(e1) || !Number.isFinite(s2) || !Number.isFinite(e2)) return true;
          return s1 < e2 && s2 < e1;
        });
        if (hasConflict) {
          throw new BadRequestException(
            'You already have a pending or approved leave request covering these dates.',
          );
        }
      }
      if (!['FULL_DAY', 'HALF_DAY', 'HOURLY'].includes(durationMode)) {
        throw new BadRequestException({ code: 'INVALID_DURATION_MODE', message: `Unsupported durationMode "${durationMode}".` });
      }
      if ((durationMode === 'HALF_DAY' || durationMode === 'HOURLY') && startDate.toISOString().slice(0, 10) !== endDate.toISOString().slice(0, 10)) {
        throw new BadRequestException({
          code: 'SINGLE_DAY_REQUIRED',
          message: `${durationMode} leave requests must start and end on the same calendar date.`,
        });
      }

      const wsSettings =
        typeof this.prisma.workspaceSettings?.findUnique === 'function'
          ? await this.prisma.workspaceSettings
              .findUnique({ where: { workspaceId }, select: { workStartTime: true, workEndTime: true } })
              .catch(() => null)
          : null;
      let standardDailyHours = 8;
      if (wsSettings?.workStartTime && wsSettings?.workEndTime) {
        const [sh, sm] = wsSettings.workStartTime.split(':').map(Number);
        const [eh, em] = wsSettings.workEndTime.split(':').map(Number);
        if (Number.isFinite(sh) && Number.isFinite(sm) && Number.isFinite(eh) && Number.isFinite(em)) {
          const span = eh * 60 + em - (sh * 60 + sm);
          if (span > 60) standardDailyHours = Math.max(4, Math.min(16, (span - 60) / 60));
        }
      }

      let resolvedTotalHours: number | null = null;
      let exactHourlyRatio: Prisma.Decimal | null = null;
      if (durationMode === 'HOURLY') {
        if (typeof dto.totalHours === 'number' && Number.isFinite(dto.totalHours) && dto.totalHours > 0) {
          const hrsDec = dec(dto.totalHours);
          resolvedTotalHours = roundDec(hrsDec, 2).toNumber();
          exactHourlyRatio = hrsDec.dividedBy(dec(standardDailyHours));
        } else if (dto.startTime && dto.endTime) {
          const [sh, sm] = dto.startTime.split(':').map(Number);
          const [eh, em] = dto.endTime.split(':').map(Number);
          if (!Number.isFinite(sh) || !Number.isFinite(sm) || !Number.isFinite(eh) || !Number.isFinite(em) || eh * 60 + em <= sh * 60 + sm) {
            throw new BadRequestException({
              code: 'INVALID_HOURLY_RANGE',
              message: 'Hourly leave endTime must be after startTime (HH:mm).',
            });
          }
          const exactHours = dec(eh * 60 + em - (sh * 60 + sm)).dividedBy(60);
          resolvedTotalHours = roundDec(exactHours, 2).toNumber();
          exactHourlyRatio = exactHours.dividedBy(dec(standardDailyHours));
        } else if (typeof dto.totalDays === 'number' && Number.isFinite(dto.totalDays) && dto.totalDays > 0 && dto.totalDays <= 1) {
          const daysDec = dec(dto.totalDays);
          resolvedTotalHours = roundDec(daysDec.times(dec(standardDailyHours)), 2).toNumber();
          exactHourlyRatio = daysDec;
        } else {
          resolvedTotalHours = 1;
          exactHourlyRatio = dec(1).dividedBy(dec(standardDailyHours));
        }
      }

      const msPerDay = 24 * 60 * 60 * 1000;
      const calculatedDays =
        durationMode === 'HALF_DAY'
          ? 0.5
          : durationMode === 'HOURLY'
            ? roundDec(Prisma.Decimal.min(dec(1), exactHourlyRatio || dec(1).dividedBy(dec(standardDailyHours))), 4).toNumber()
            : Math.max(1, Math.round((endDate.getTime() - startDate.getTime()) / msPerDay) + 1);
      const totalDays =
        durationMode === 'HOURLY'
          ? dto.totalDays ?? calculatedDays
          : dto.totalDays ?? calculatedDays;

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

      const existingPunches =
        typeof (this.prisma.attendanceRecord as any)?.findMany === 'function'
          ? await this.prisma.attendanceRecord
              .findMany({
                where: {
                  workspaceId,
                  employeeId: employee.id,
                  date: { gte: startDate, lte: endDate },
                  OR: [{ checkInAt: { not: null } }, { workMinutes: { gt: 0 } }],
                },
                select: { id: true, date: true, workMinutes: true, status: true },
              })
              .catch(() => [])
          : [];
      const lockedPeriodOverlap =
        typeof (this.prisma as any).hrmsAttendancePeriod?.findFirst === 'function'
          ? await (this.prisma as any).hrmsAttendancePeriod
              .findFirst({
                where: { workspaceId, status: 'LOCKED', periodStart: { lte: endDate }, periodEnd: { gte: startDate } },
                select: { id: true, periodKey: true },
              })
              .catch(() => null)
          : null;

      const leaveYear = startDate.getUTCFullYear();
      let holdBalanceAfter: number | null = null;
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
          const totalDaysDec = dec(totalDays);
          const availableDec = dec(bal.allocated)
            .plus(dec(bal.accrued))
            .plus(dec(bal.carriedForward))
            .plus(dec(bal.adjusted))
            .minus(dec(bal.used).plus(dec(bal.encashed)).plus(dec(bal.expired)).plus(dec(bal.pending)));
          const available = availableDec.toNumber();
          if (!matchedType.negativeBalanceAllowed && availableDec.lessThan(totalDaysDec)) {
            throw new BadRequestException(
              `Insufficient ${matchedType.name} balance (${available.toFixed(1)} available, ${totalDays} requested).`,
            );
          }
          const nextPendingDec = roundDec(dec(bal.pending).plus(totalDaysDec), 4);
          const updatedBal = await this.prisma.hrmsLeaveBalance.update({
            where: { id: bal.id },
            data: { pending: nextPendingDec },
          });
          holdBalanceAfter = roundDec(
            dec(updatedBal?.allocated ?? bal.allocated)
              .plus(dec(updatedBal?.accrued ?? bal.accrued))
              .plus(dec(updatedBal?.carriedForward ?? bal.carriedForward))
              .plus(dec(updatedBal?.adjusted ?? bal.adjusted))
              .minus(
                dec(updatedBal?.used ?? bal.used)
                  .plus(dec(updatedBal?.encashed ?? bal.encashed))
                  .plus(dec(updatedBal?.expired ?? bal.expired))
                  .plus(dec(updatedBal?.pending ?? nextPendingDec)),
              ),
            4,
          ).toNumber();
        }
      }

      const attendanceConflicts = existingPunches.map((p: any) => ({
        attendanceRecordId: p.id,
        dateKey: new Date(p.date).toISOString().slice(0, 10),
        status: p.status,
        workMinutes: p.workMinutes || 0,
      }));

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
          totalHours: resolvedTotalHours,
          totalDays,
          workingDaysCount: totalDays,
          reason: dto.reason,
          ...(attendanceConflicts.length > 0
            ? {
                conflictStatus: 'CONFLICT_DETECTED',
                overlapWarning: { attendanceConflicts, payrollPeriodLocked: Boolean(lockedPeriodOverlap) },
              }
            : {}),
          ...(lockedPeriodOverlap ? { payrollPeriodLocked: true } : {}),
          status: 'PENDING',
        },
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true } },
        },
      });

      if (matchedType && holdBalanceAfter !== null && typeof (this.prisma as any).hrmsLeaveLedger?.create === 'function') {
        await this.prisma.hrmsLeaveLedger
          .create({
            data: {
              workspaceId,
              employeeId: employee.id,
              leaveTypeId: matchedType.id,
              year: leaveYear,
              entryType: 'DEBIT_HOLD',
              deltaDays: dec(totalDays).negated(),
              balanceAfter: holdBalanceAfter,
              referenceType: 'LEAVE_REQUEST',
              referenceId: request.id,
              idempotencyKey: `hold:${request.id}`,
              note: `Hold for ${normalizedCode} (${startDate.toISOString().slice(0, 10)} to ${endDate.toISOString().slice(0, 10)})`,
              actorId,
            },
          })
          .catch(() => null);
      }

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
            total_days: Number(request.totalDays),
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

  /**
   * Own requests are refused and a linked approval request decides first, exactly as in the HRMS leave screen.
   * Returns the unchanged leave while another approval level still has to decide.
   */
  private async passApproval(actorId: string, workspaceId: string, leave: any, decision: 'APPROVE' | 'REJECT', comment?: string) {
    let employeeUserId: string | null = leave.userId ?? null;
    if (!employeeUserId && leave.employeeId) {
      const emp = await this.prisma.employee.findFirst({ where: { id: leave.employeeId, workspaceId }, select: { userId: true } });
      employeeUserId = emp?.userId ?? null;
    }
    await assertNotRequestMaker(
      this.prisma,
      actorId,
      { workspaceId, userId: leave.userId, employeeUserId, approvalRequestId: leave.approvalRequestId },
      'You cannot decide your own leave request.',
    );
    const linked = await decideLinkedApproval(
      { prisma: this.prisma, engine: this.approvalEngine },
      { actorId, workspaceId, approvalRequestId: leave.approvalRequestId, decision, comment },
    );
    return linked.outcome === 'IN_REVIEW' ? leave : null;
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
      const visibleEmployeeIds =
        typeof (this.employeesService as any).getVisibleEmployeeIdsForScope === 'function'
          ? await (this.employeesService as any).getVisibleEmployeeIdsForScope(actorId, workspaceId, scope)
          : null;
      const visibleUserIds = visibleEmployeeIds
        ? null
        : await this.employeesService.getVisibleUserIdsForScope(actorId, workspaceId, scope);

      const leave = await this.prisma.leaveRequest.findFirst({
        where: { id: leaveId, workspaceId },
      });

      if (!leave) {
        throw new NotFoundException('Leave request not found.');
      }

      if (visibleEmployeeIds && !visibleEmployeeIds.includes(leave.employeeId)) {
        throw new ForbiddenException('You do not have authority to approve this leave request.');
      }
      if (visibleUserIds && (!leave.userId || !visibleUserIds.includes(leave.userId))) {
        throw new ForbiddenException('You do not have authority to approve this leave request.');
      }

      if (leave.status !== 'PENDING') {
        throw new BadRequestException(`Leave request is already '${leave.status}'.`);
      }
      const pending = await this.passApproval(actorId, workspaceId, leave, 'APPROVE', dto?.comment);
      if (pending) return pending;

      const runTx = async (tx: any) => {
        const overlappingApproved = await tx.leaveRequest.findFirst({
          where: {
            workspaceId,
            employeeId: leave.employeeId,
            id: { not: leave.id },
            status: 'APPROVED',
            startDate: { lte: leave.endDate },
            endDate: { gte: leave.startDate },
          },
        });
        if (overlappingApproved) {
          throw new BadRequestException({
            code: 'LEAVE_OVERLAP_CONFLICT',
            message: 'Another approved leave already covers one or more of these dates.',
          });
        }

        const row = await tx.leaveRequest.update({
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
          const bal = await tx.hrmsLeaveBalance.findUnique({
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
            const leaveDaysDec = dec(leave.totalDays);
            const nextPending = Prisma.Decimal.max(dec(0), dec(bal.pending).minus(leaveDaysDec));
            const nextUsed = dec(bal.used).plus(leaveDaysDec);
            await tx.hrmsLeaveBalance.update({
              where: { id: bal.id },
              data: { pending: nextPending, used: nextUsed },
            });
            const balanceAfter = roundDec(
              dec(bal.allocated)
                .plus(dec(bal.accrued))
                .plus(dec(bal.carriedForward))
                .plus(dec(bal.adjusted))
                .minus(nextUsed.plus(dec(bal.encashed)).plus(dec(bal.expired)).plus(nextPending)),
              4,
            );
            const hasHoldEntry =
              typeof tx.hrmsLeaveLedger?.findFirst === 'function'
                ? await tx.hrmsLeaveLedger
                    .findFirst({ where: { workspaceId, referenceId: leave.id, entryType: 'DEBIT_HOLD' } })
                    .catch(() => null)
                : null;
            if (typeof tx.hrmsLeaveLedger?.create === 'function') {
              await tx.hrmsLeaveLedger.create({
                data: {
                  workspaceId,
                  employeeId: leave.employeeId,
                  leaveTypeId: leave.leaveTypeId,
                  year,
                  entryType: 'DEBIT_FINAL',
                  deltaDays: hasHoldEntry ? 0 : leaveDaysDec.negated(),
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
        }

        const lockedPeriod =
          typeof tx.hrmsAttendancePeriod?.findFirst === 'function'
            ? await tx.hrmsAttendancePeriod
                .findFirst({
                  where: { workspaceId, status: 'LOCKED', periodStart: { lte: leave.endDate }, periodEnd: { gte: leave.startDate } },
                  select: { id: true },
                })
                .catch(() => null)
            : null;

        // Authoritatively reconcile AttendanceRecord for every date in [startDate, endDate]
        const keys = eachDateKey(leave.startDate.toISOString().slice(0, 10), leave.endDate.toISOString().slice(0, 10));
        for (const dk of keys) {
          await this.reconciliation.recalculateEmployeeDay(workspaceId, leave.employeeId, dk, {
            actorId,
            createIfMissing: !lockedPeriod,
            reason: `Leave approved (${leave.leaveType})`,
            prismaTx: tx !== this.prisma ? tx : undefined,
          });
        }
        return row;
      };

      const updated =
        typeof (this.prisma as any).$transaction === 'function'
          ? await this.prisma.$transaction((tx: any) => runTx(tx?.leaveRequest ? tx : this.prisma))
          : await runTx(this.prisma);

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
      const visibleEmployeeIds =
        typeof (this.employeesService as any).getVisibleEmployeeIdsForScope === 'function'
          ? await (this.employeesService as any).getVisibleEmployeeIdsForScope(actorId, workspaceId, scope)
          : null;
      const visibleUserIds = visibleEmployeeIds
        ? null
        : await this.employeesService.getVisibleUserIdsForScope(actorId, workspaceId, scope);

      const leave = await this.prisma.leaveRequest.findFirst({
        where: { id: leaveId, workspaceId },
      });

      if (!leave) {
        throw new NotFoundException('Leave request not found.');
      }

      if (visibleEmployeeIds && !visibleEmployeeIds.includes(leave.employeeId)) {
        throw new ForbiddenException('You do not have authority to reject this leave request.');
      }
      if (visibleUserIds && (!leave.userId || !visibleUserIds.includes(leave.userId))) {
        throw new ForbiddenException('You do not have authority to reject this leave request.');
      }

      if (leave.status !== 'PENDING') {
        throw new BadRequestException(`Leave request is already '${leave.status}'.`);
      }
      const pending = await this.passApproval(actorId, workspaceId, leave, 'REJECT', dto?.comment);
      if (pending) return pending;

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
          const leaveDaysDec = dec(leave.totalDays);
          const nextPending = Prisma.Decimal.max(dec(0), dec(bal.pending).minus(leaveDaysDec));
          await this.prisma.hrmsLeaveBalance.update({
            where: { id: bal.id },
            data: { pending: nextPending },
          });
          if (typeof (this.prisma as any).hrmsLeaveLedger?.create === 'function') {
            const balAfter = roundDec(
              dec(bal.allocated)
                .plus(dec(bal.accrued))
                .plus(dec(bal.carriedForward))
                .plus(dec(bal.adjusted))
                .minus(dec(bal.used).plus(dec(bal.encashed)).plus(dec(bal.expired)).plus(nextPending)),
              4,
            );
            await this.prisma.hrmsLeaveLedger
              .create({
                data: {
                  workspaceId,
                  employeeId: leave.employeeId,
                  leaveTypeId: leave.leaveTypeId,
                  year,
                  entryType: 'RELEASE_HOLD',
                  deltaDays: leaveDaysDec,
                  balanceAfter: balAfter,
                  referenceType: 'LEAVE_REQUEST',
                  referenceId: leave.id,
                  idempotencyKey: `hr_leave_reject:${leave.id}`,
                  note: `Rejected leave hold released (+${leave.totalDays}d)`,
                  actorId,
                },
              })
              .catch(() => null);
          }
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
      const manageScope = await this.authz.getEffectiveScope(actorId, PermissionKey.LEAVE_MANAGE, { workspaceId });
      const visibleEmployeeIds =
        typeof (this.employeesService as any).getVisibleEmployeeIdsForScope === 'function'
          ? await (this.employeesService as any).getVisibleEmployeeIdsForScope(actorId, workspaceId, manageScope)
          : null;
      if (visibleEmployeeIds && !visibleEmployeeIds.includes(leave.employeeId)) {
        throw new ForbiddenException('You do not have authority to cancel this leave request.');
      }
    }

    if (!['PENDING', 'APPROVED'].includes(leave.status)) {
      throw new BadRequestException('Only pending or approved leave requests can be cancelled.');
    }

    const wasApproved = leave.status === 'APPROVED';
    const runCancelTx = async (tx: any) => {
      const row = await tx.leaveRequest.update({
        where: { id: leaveId },
        data: {
          status: 'CANCELLED',
          cancelledById: actorId,
          cancelledAt: new Date(),
        },
      });

      if (leave.leaveTypeId) {
        const year = leave.startDate.getUTCFullYear();
        const bal = await tx.hrmsLeaveBalance.findUnique({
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
          const leaveDaysDec = dec(leave.totalDays);
          if (wasApproved) {
            const nextUsed = Prisma.Decimal.max(dec(0), dec(bal.used).minus(leaveDaysDec));
            await tx.hrmsLeaveBalance.update({
              where: { id: bal.id },
              data: { used: nextUsed },
            });
            const balanceAfter = roundDec(
              dec(bal.allocated)
                .plus(dec(bal.accrued))
                .plus(dec(bal.carriedForward))
                .plus(dec(bal.adjusted))
                .minus(nextUsed.plus(dec(bal.encashed)).plus(dec(bal.expired)).plus(dec(bal.pending))),
              4,
            );
            if (typeof tx.hrmsLeaveLedger?.create === 'function') {
              await tx.hrmsLeaveLedger.create({
                data: {
                  workspaceId,
                  employeeId: leave.employeeId,
                  leaveTypeId: leave.leaveTypeId,
                  year,
                  entryType: 'REVERSAL',
                  deltaDays: leaveDaysDec,
                  balanceAfter,
                  referenceType: 'LEAVE_REQUEST',
                  referenceId: leave.id,
                  idempotencyKey: `hr_leave_cancel:${leave.id}`,
                  note: `Approved leave cancelled (${leave.startDate.toISOString().slice(0, 10)})`,
                  actorId,
                },
              });
            }
          } else {
            const nextPending = Prisma.Decimal.max(dec(0), dec(bal.pending).minus(leaveDaysDec));
            await tx.hrmsLeaveBalance.update({
              where: { id: bal.id },
              data: { pending: nextPending },
            });
            if (typeof tx.hrmsLeaveLedger?.create === 'function') {
              const balanceAfter = roundDec(
                dec(bal.allocated)
                  .plus(dec(bal.accrued))
                  .plus(dec(bal.carriedForward))
                  .plus(dec(bal.adjusted))
                  .minus(dec(bal.used).plus(dec(bal.encashed)).plus(dec(bal.expired)).plus(nextPending)),
                4,
              );
              await tx.hrmsLeaveLedger
                .create({
                  data: {
                    workspaceId,
                    employeeId: leave.employeeId,
                    leaveTypeId: leave.leaveTypeId,
                    year,
                    entryType: 'RELEASE_HOLD',
                    deltaDays: leaveDaysDec,
                    balanceAfter,
                    referenceType: 'LEAVE_REQUEST',
                    referenceId: leave.id,
                    idempotencyKey: `hr_leave_cancel_hold:${leave.id}`,
                    note: `Pending leave hold released (${leave.startDate.toISOString().slice(0, 10)})`,
                    actorId,
                  },
                })
                .catch(() => null);
            }
          }
        }
      }

      if (wasApproved) {
        const keys = eachDateKey(leave.startDate.toISOString().slice(0, 10), leave.endDate.toISOString().slice(0, 10));
        for (const dk of keys) {
          await this.reconciliation.recalculateEmployeeDay(workspaceId, leave.employeeId, dk, {
            actorId,
            reason: `Approved leave cancelled (${leave.leaveType})`,
            prismaTx: tx !== this.prisma ? tx : undefined,
          });
        }
      }

      return row;
    };

    const updated =
      typeof (this.prisma as any).$transaction === 'function'
        ? await this.prisma.$transaction((tx: any) => runCancelTx(tx?.leaveRequest ? tx : this.prisma))
        : await runCancelTx(this.prisma);

    return updated;
  }
}
