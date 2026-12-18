import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { AttendanceService } from '../../hr/services/attendance.service';
import { LeaveService } from '../../hr/services/leave.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import {
  DEFAULT_MY_WORKPLACE_CONFIG,
  MY_WORKPLACE_FEATURE_KEYS,
  MY_WORKPLACE_FEATURE_REGISTRY,
  MyWorkplaceFeatureKey,
  MyWorkplaceWorkspaceConfig,
  parseMyWorkplaceConfig,
} from '../../rbac/constants/my-workplace.constant';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { computeSnapshotHash } from '../domain/payroll-calculator';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import {
  ApplyMyLeaveDto,
  CompleteMyOnboardingTaskDto,
  CreateMyExpenseClaimDto,
  CreateMyGrievanceDto,
  CreateMyHelpdeskTicketDto,
  ReplyMyHelpdeskTicketDto,
  SubmitMyAttendanceCorrectionDto,
  SubmitMyProfileCorrectionDto,
  SubmitMyWorkforceRequestDto,
  UpdateMyProfileDto,
  UpdateMySkillDto,
  UpdateMyTrainingProgressDto,
  UpdateMyWorkplaceConfigDto,
  UpsertMyTaxDeclarationDto,
} from '../dto/my-workplace.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { HrmsExpensesBenefitsService } from './hrms-expenses-benefits.service';
import { HrmsLeaveService } from './hrms-leave.service';
import { HrmsPayrollPdfService } from './hrms-payroll-pdf.service';
import { HrmsPayrollRunsService } from './hrms-payroll-runs.service';
import { HrmsShiftsHolidaysService } from './hrms-shifts-holidays.service';
import { formatDateKeyInTz, resolveTimeZone } from '../domain/workforce-calculator';

const ALLOWED_PERSONAL_INFO_KEYS = new Set([
  'dateOfBirth',
  'gender',
  'maritalStatus',
  'nationality',
  'bloodGroup',
  'currentAddress',
  'permanentAddress',
  'shirtSize',
]);

@Injectable()
export class MyWorkplaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly authz: AuthorizationService,
    private readonly secretBox: SecretBoxService,
    private readonly payrollRuns: HrmsPayrollRunsService,
    private readonly payrollPdf: HrmsPayrollPdfService,
    private readonly attendanceService: AttendanceService,
    private readonly leaveService: LeaveService,
    private readonly hrmsLeaveService: HrmsLeaveService,
    private readonly hrmsShiftsService: HrmsShiftsHolidaysService,
    private readonly hrmsExpensesService: HrmsExpensesBenefitsService,
    @Optional() private readonly storage?: PlatformStorageService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
  ) {}

  private async requireLinkedEmployee(actorId: string, workspaceId: string) {
    const emp = await this.access.resolveActorEmployee(actorId, workspaceId);
    if (!emp) {
      throw new NotFoundException({
        code: 'EMPLOYEE_PROFILE_NOT_LINKED',
        message: 'Your user account is not yet linked to an employee profile in this workspace.',
      });
    }
    return emp;
  }

  private openGrievanceField(workspaceId: string, id: string, field: string, sealed?: string | null): string | null {
    if (!sealed) return null;
    try {
      return this.secretBox.open(sealed, `hrms:${workspaceId}:grievance:${id}:${field}`);
    } catch {
      return null;
    }
  }

  private openProfileCorrectionPayload(
    workspaceId: string,
    id: string,
    sealed?: string | null,
  ): Record<string, unknown> | null {
    if (!sealed) return null;
    try {
      const raw = this.secretBox.open(sealed, `hrms:${workspaceId}:profile_correction:${id}`);
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  private async assertConfigPermission(
    actorId: string,
    workspaceId: string,
    perms: PermissionKey[],
  ): Promise<void> {
    for (const key of perms) {
      if (await this.authz.can(actorId, key, { workspaceId })) {
        return;
      }
    }
    throw new ForbiddenException({
      code: 'PERMISSION_DENIED',
      message: 'You do not have permission to manage My Workplace configuration.',
    });
  }

  // ============================================================================
  // Workspace Admin Configuration for My Workplace Features
  // ============================================================================

  async getConfig(actorId: string, workspaceId: string) {
    await this.assertConfigPermission(actorId, workspaceId, [
      PermissionKey.SETTINGS_READ,
      PermissionKey.SETTINGS_UPDATE,
      PermissionKey.WORKSPACE_UPDATE,
      PermissionKey.SETTINGS_SECURITY,
      PermissionKey.HRMS_SETTINGS_MANAGE,
    ]);

    const [ws, settings] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, type: true } }),
      this.prisma.workspaceSettings.findUnique({
        where: { workspaceId },
        select: { accessPolicy: true, enabledModules: true },
      }),
    ]);

    if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    if ((ws.type || '').toUpperCase() === 'PERSONAL') {
      throw new ForbiddenException({
        code: 'MY_WORKPLACE_PERSONAL_EXCLUDED',
        message: 'My Workplace configuration applies only to organizational and team workspaces.',
      });
    }

    return {
      workspaceId,
      config: parseMyWorkplaceConfig(settings?.accessPolicy),
      featureDefinitions: MY_WORKPLACE_FEATURE_KEYS.map((key) => ({
        key,
        label: MY_WORKPLACE_FEATURE_REGISTRY[key].label,
        description: MY_WORKPLACE_FEATURE_REGISTRY[key].description,
        requiredAnyPermissions: MY_WORKPLACE_FEATURE_REGISTRY[key].anyPermissions,
        modulePaths: MY_WORKPLACE_FEATURE_REGISTRY[key].modulePaths.map((m) => m.workspaceModule),
      })),
    };
  }

  async updateConfig(actorId: string, workspaceId: string, dto: UpdateMyWorkplaceConfigDto) {
    await this.assertConfigPermission(actorId, workspaceId, [
      PermissionKey.SETTINGS_UPDATE,
      PermissionKey.WORKSPACE_UPDATE,
      PermissionKey.SETTINGS_SECURITY,
      PermissionKey.HRMS_SETTINGS_MANAGE,
    ]);

    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, type: true } });
    if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    if ((ws.type || '').toUpperCase() === 'PERSONAL') {
      throw new ForbiddenException({
        code: 'MY_WORKPLACE_PERSONAL_EXCLUDED',
        message: 'My Workplace configuration applies only to organizational and team workspaces.',
      });
    }

    const row = await this.prisma.workspaceSettings.findUnique({
      where: { workspaceId },
      select: { accessPolicy: true },
    });

    let existingPolicy: Record<string, any> = {};
    try {
      existingPolicy = (JSON.parse(row?.accessPolicy || '{}') || {}) as Record<string, any>;
    } catch {
      existingPolicy = {};
    }

    const current = parseMyWorkplaceConfig(existingPolicy);
    const nextFeatures = { ...current.features };
    if (dto.features) {
      for (const key of MY_WORKPLACE_FEATURE_KEYS) {
        if (typeof (dto.features as Record<string, unknown>)[key] === 'boolean') {
          nextFeatures[key] = Boolean((dto.features as Record<string, unknown>)[key]);
        }
      }
    }

    const nextConfig: MyWorkplaceWorkspaceConfig = {
      enabled: typeof dto.enabled === 'boolean' ? dto.enabled : current.enabled,
      features: nextFeatures,
      allowProfileSelfEdit:
        typeof dto.allowProfileSelfEdit === 'boolean' ? dto.allowProfileSelfEdit : current.allowProfileSelfEdit,
      requireApprovalForProfileCorrection:
        typeof dto.requireApprovalForProfileCorrection === 'boolean'
          ? dto.requireApprovalForProfileCorrection
          : current.requireApprovalForProfileCorrection,
    };

    const nextPolicy = {
      ...existingPolicy,
      myWorkplace: nextConfig,
    };

    await this.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        accessPolicy: JSON.stringify(nextPolicy),
      },
      update: {
        accessPolicy: JSON.stringify(nextPolicy),
      },
    });

    this.authz.invalidatePermissionCache(workspaceId);
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'SETTINGS',
      action: 'MY_WORKPLACE_CONFIG_UPDATED',
      resourceType: 'workspace_settings',
      resourceId: workspaceId,
      summary: 'Updated My Workplace self-service feature configuration',
      metadata: { myWorkplace: nextConfig },
    });

    return {
      workspaceId,
      config: nextConfig,
    };
  }

  private async getWorkspaceTz(workspaceId: string): Promise<string> {
    const ws = await this.prisma.workspace
      .findUnique({ where: { id: workspaceId }, select: { timezone: true } })
      .catch(() => null);
    return resolveTimeZone(ws?.timezone);
  }

  // ============================================================================
  // Landing Overview (Resolves only entitled & authorized features + concise summaries)
  // ============================================================================

  async getOverview(actorId: string, workspaceId: string) {
    const auth = await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, null);
    const { features, config, permSet, isOwner, secCtx } = auth;
    const me = await this.access.resolveActorEmployee(actorId, workspaceId);

    const wsTz = await this.getWorkspaceTz(workspaceId);
    const todayStr = formatDateKeyInTz(new Date(), wsTz);
    const todayStart = new Date(`${todayStr}T00:00:00.000Z`);
    const monthStart = new Date(`${todayStr.slice(0, 7)}-01T00:00:00.000Z`);
    const next30 = new Date(todayStart.getTime() + 30 * 86_400_000);

    let employeeCard: Record<string, unknown> | null = null;
    if (me && features.profile) {
      employeeCard = await this.prisma.employee.findFirst({
        where: { id: me.id, workspaceId, deletedAt: null },
        select: {
          id: true,
          employeeCode: true,
          fullName: true,
          designation: true,
          workEmail: true,
          workMode: true,
          workLocation: true,
          joiningDate: true,
          employmentType: true,
          status: true,
          avatarUrl: true,
          department: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true, city: true } },
          designationRef: { select: { id: true, name: true } },
          primaryManagerEmployee: { select: { id: true, employeeCode: true, fullName: true, designation: true } },
        },
      });
    } else if (me) {
      employeeCard = {
        id: me.id,
        employeeCode: me.employeeCode,
        fullName: me.fullName,
        status: me.status,
      };
    }

    const summaries: Record<string, unknown> = {};

    const tasks: Array<Promise<void>> = [];

    if (features.attendance) {
      tasks.push(
        (async () => {
          const [todayRec, monthCount, pendingCorrections] = await Promise.all([
            this.prisma.attendanceRecord.findFirst({
              where: {
                workspaceId,
                ...(me ? { employeeId: me.id } : { userId: actorId }),
                date: todayStart,
              },
              select: {
                id: true,
                status: true,
                checkInAt: true,
                checkOutAt: true,
                workMode: true,
                workMinutes: true,
              },
            }),
            this.prisma.attendanceRecord.count({
              where: {
                workspaceId,
                ...(me ? { employeeId: me.id } : { userId: actorId }),
                date: { gte: monthStart },
                status: { in: ['PRESENT', 'LATE', 'HALF_DAY', 'ON_DUTY', 'REMOTE'] },
              },
            }),
            me
              ? this.prisma.hrmsWorkforceRequest.count({
                  where: {
                    workspaceId,
                    employeeId: me.id,
                    requestType: 'ATTENDANCE_REGULARIZATION',
                    status: 'PENDING',
                  },
                })
              : Promise.resolve(0),
          ]);
          summaries.attendance = {
            today: todayRec || null,
            presentDaysThisMonth: monthCount,
            pendingCorrections,
          };
        })(),
      );
    }

    if (features.leave) {
      tasks.push(
        (async () => {
          const [balances, pendingLeaves] = await Promise.all([
            me && secCtx.enabledModules.includes('hrms')
              ? this.prisma.hrmsLeaveBalance.findMany({
                  where: { workspaceId, employeeId: me.id, year: new Date().getUTCFullYear() },
                  select: {
                    id: true,
                    allocated: true,
                    accrued: true,
                    carriedForward: true,
                    adjusted: true,
                    encashed: true,
                    used: true,
                    pending: true,
                    expired: true,
                    leaveType: { select: { id: true, code: true, name: true, color: true } },
                  },
                })
              : Promise.resolve([]),
            this.prisma.leaveRequest.count({
              where: {
                workspaceId,
                OR: [{ userId: actorId }, ...(me ? [{ employeeId: me.id }] : [])],
                status: 'PENDING',
              },
            }),
          ]);
          const enrichedBalances = balances.map((b) => ({
            ...b,
            available: Math.max(
              0,
              Number(b.allocated) +
                Number(b.accrued) +
                Number(b.carriedForward) +
                Number(b.adjusted) -
                Number(b.used) -
                Number(b.pending) -
                Number(b.expired) -
                Number(b.encashed),
            ),
          }));
          const totalAvailableDays = enrichedBalances.reduce((acc, b) => acc + Number(b.available || 0), 0);
          summaries.leave = {
            pendingCount: pendingLeaves,
            balanceCount: enrichedBalances.length,
            totalAvailableDays: Number(totalAvailableDays.toFixed(2)),
            balances: enrichedBalances.slice(0, 4),
          };
        })(),
      );
    }

    if (features.shifts && me) {
      tasks.push(
        (async () => {
          const upcoming = await this.prisma.hrmsShiftRosterEntry.findMany({
            where: {
              workspaceId,
              employeeId: me.id,
              publishState: 'PUBLISHED',
              date: { gte: todayStart, lte: next30 },
            },
            include: { shift: { select: { id: true, name: true, startTime: true, endTime: true, shiftType: true } } },
            orderBy: { date: 'asc' },
            take: 7,
          });
          summaries.shifts = { upcomingCount: upcoming.length, nextShift: upcoming[0] || null };
        })(),
      );
    }

    if (features.holidays) {
      tasks.push(
        (async () => {
          const upcomingHolidays = secCtx.enabledModules.includes('hrms')
            ? await this.prisma.hrmsHoliday.findMany({
                where: {
                  workspaceId,
                  date: { gte: todayStart },
                  calendar: { isActive: true, deletedAt: null },
                },
                select: { id: true, name: true, date: true, holidayType: true, isOptional: true },
                orderBy: { date: 'asc' },
                take: 3,
              })
            : [];
          summaries.holidays = { nextHoliday: upcomingHolidays[0] || null, upcomingCount: upcomingHolidays.length };
        })(),
      );
    }

    if (features.payslips && me) {
      tasks.push(
        (async () => {
          const latest = await this.prisma.hrmsPayslip.findFirst({
            where: { workspaceId, employeeId: me.id, isPublished: true },
            orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }],
            select: {
              id: true,
              payslipNumber: true,
              periodKey: true,
              payDate: true,
              currency: true,
              netPay: true,
            },
          });
          const count = await this.prisma.hrmsPayslip.count({
            where: { workspaceId, employeeId: me.id, isPublished: true },
          });
          summaries.payslips = {
            publishedCount: count,
            latest: latest
              ? {
                  ...latest,
                  netPay: latest.netPay?.toString?.() ?? '0.00',
                }
              : null,
          };
        })(),
      );
    }

    if (features.expenses && me) {
      tasks.push(
        (async () => {
          const [pending, total] = await Promise.all([
            this.prisma.hrmsExpenseClaim.count({
              where: { workspaceId, employeeId: me.id, status: { in: ['PENDING_APPROVAL', 'DRAFT'] } },
            }),
            this.prisma.hrmsExpenseClaim.count({ where: { workspaceId, employeeId: me.id } }),
          ]);
          summaries.expenses = { pendingCount: pending, totalCount: total };
        })(),
      );
    }

    if (features.assets && me) {
      tasks.push(
        (async () => {
          const [assigned, unacked] = await Promise.all([
            this.prisma.hrmsAssetAssignment.count({
              where: { workspaceId, employeeId: me.id, returnedAt: null },
            }),
            this.prisma.hrmsAssetAssignment.count({
              where: { workspaceId, employeeId: me.id, returnedAt: null, acknowledgedAt: null },
            }),
          ]);
          summaries.assets = { activeAssignedCount: assigned, unacknowledgedCount: unacked };
        })(),
      );
    }

    if (features.documents && me) {
      tasks.push(
        (async () => {
          const [totalDocs, pendingAck] = await Promise.all([
            this.prisma.hrmsEmployeeDocument.count({
              where: {
                workspaceId,
                employeeId: me.id,
                deletedAt: null,
                isConfidential: false,
                visibility: 'EMPLOYEE_AND_HR',
                status: { not: 'ARCHIVED' },
              },
            }),
            this.prisma.hrmsEmployeeDocument.count({
              where: {
                workspaceId,
                employeeId: me.id,
                deletedAt: null,
                isConfidential: false,
                visibility: 'EMPLOYEE_AND_HR',
                requiresAcknowledgment: true,
                acknowledgedAt: null,
                status: { not: 'ARCHIVED' },
              },
            }),
          ]);
          summaries.documents = { totalCount: totalDocs, pendingAcknowledgmentCount: pendingAck };
        })(),
      );
    }

    if (features.policies && me) {
      tasks.push(
        (async () => {
          const policies = await this.prisma.hrmsWorkforcePolicy.findMany({
            where: {
              workspaceId,
              status: 'ACTIVE',
              requiresAcknowledgment: true,
              OR: [
                { scopeType: 'WORKSPACE' },
                ...(me.departmentId ? [{ scopeType: 'DEPARTMENT', scopeTargetId: me.departmentId }] : []),
                ...(me.branchId ? [{ scopeType: 'BRANCH', scopeTargetId: me.branchId }] : []),
                { scopeType: 'EMPLOYEE', scopeTargetId: me.id },
              ],
            },
            select: { id: true },
          });
          const acks = await this.prisma.hrmsPolicyAcknowledgment.findMany({
            where: { workspaceId, employeeId: me.id, policyId: { in: policies.map((p) => p.id) } },
            select: { policyId: true },
          });
          const ackSet = new Set(acks.map((a) => a.policyId));
          summaries.policies = {
            requiredCount: policies.length,
            pendingAcknowledgmentCount: policies.filter((p) => !ackSet.has(p.id)).length,
          };
        })(),
      );
    }

    if (features.helpdesk && me) {
      tasks.push(
        (async () => {
          const openCount = await this.prisma.hrmsHelpdeskTicket.count({
            where: { workspaceId, employeeId: me.id, status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_ON_EMPLOYEE'] } },
          });
          summaries.helpdesk = { openCount };
        })(),
      );
    }

    if (features.grievances && me) {
      tasks.push(
        (async () => {
          const openCases = await this.prisma.hrmsGrievance.count({
            where: {
              workspaceId,
              complainantEmployeeId: me.id,
              isAnonymous: false,
              status: { in: ['SUBMITTED', 'UNDER_INVESTIGATION', 'ESCALATED'] },
            },
          });
          summaries.grievances = { activeTrackedCount: openCases };
        })(),
      );
    }

    if (features.onboarding && me) {
      tasks.push(
        (async () => {
          const openTasks = await this.prisma.hrmsOnboardingTask.count({
            where: {
              workspaceId,
              employeeId: me.id,
              status: { in: ['PENDING', 'IN_PROGRESS'] },
            },
          });
          summaries.onboarding = { openTaskCount: openTasks };
        })(),
      );
    }

    if (features.training && me) {
      tasks.push(
        (async () => {
          const pendingTrainings = await this.prisma.hrmsTrainingEnrollment.count({
            where: {
              workspaceId,
              employeeId: me.id,
              status: { in: ['ASSIGNED', 'IN_PROGRESS', 'OVERDUE'] },
            },
          });
          summaries.training = { activeEnrollmentCount: pendingTrainings };
        })(),
      );
    }

    if (features.requests) {
      tasks.push(
        (async () => {
          const reqSummary = await this.computeUnifiedRequestsSummary(actorId, workspaceId, me?.id || null, features, permSet, isOwner);
          summaries.requests = reqSummary.counts;
        })(),
      );
    }

    if (features.reports) {
      tasks.push(
        (async () => {
          const [ownSavedReports, completedTasksCount] = await Promise.all([
            this.prisma.reportDefinition.count({ where: { workspaceId, ownerId: actorId } }).catch(() => 0),
            this.prisma.task
              .count({
                where: {
                  workspaceId,
                  deletedAt: null,
                  assignments: { some: { userId: actorId } },
                  status: { category: 'DONE' },
                },
              })
              .catch(() => 0),
          ]);
          summaries.reports = { ownReportCount: ownSavedReports, completedTasksCount };
        })(),
      );
    }

    await Promise.all(tasks);

    return {
      workspaceId,
      workplaceAvailable: true,
      employeeLinked: Boolean(me),
      employee: employeeCard,
      features,
      enabledFeatures: MY_WORKPLACE_FEATURE_KEYS.filter((k) => features[k]),
      config,
      permissions: {
        canEditOwnProfile: Boolean(
          features.profile && config.allowProfileSelfEdit && (isOwner || permSet.has(PermissionKey.WORKPLACE_PROFILE_EDIT)),
        ),
        canApplyLeave: Boolean(
          features.leave && (isOwner || permSet.has(PermissionKey.HRMS_LEAVE_APPLY) || permSet.has(PermissionKey.LEAVE_CREATE)),
        ),
        canSubmitCorrection: Boolean(features.attendance && (isOwner || permSet.has(PermissionKey.ATTENDANCE_CREATE))),
        canSubmitWorkforceRequest: Boolean(
          features.requests &&
            (isOwner || permSet.has(PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY) || permSet.has(PermissionKey.ATTENDANCE_CREATE)),
        ),
        canSubmitExpense: Boolean(features.expenses && (isOwner || permSet.has(PermissionKey.HRMS_EXPENSES_APPLY))),
        canSubmitHelpdesk: Boolean(
          features.helpdesk && (isOwner || permSet.has(PermissionKey.HRMS_HELPDESK_SUBMIT) || permSet.has(PermissionKey.HRMS_HELPDESK_MANAGE)),
        ),
        canSubmitGrievance: Boolean(features.grievances && (isOwner || permSet.has(PermissionKey.HRMS_GRIEVANCES_SUBMIT))),
      },
      summaries,
    };
  }

  // ============================================================================
  // 1. My Profile (Non-Confidential) + Permitted Self-Edit + Correction Requests
  // ============================================================================

  async getMyProfile(actorId: string, workspaceId: string) {
    const { config, isOwner, permSet } = await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'profile');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const [profile, correctionRequests] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: me.id, workspaceId, deletedAt: null },
        select: {
          id: true,
          employeeCode: true,
          fullName: true,
          firstName: true,
          lastName: true,
          email: true,
          workEmail: true,
          personalEmail: true,
          phoneNumber: true,
          alternatePhone: true,
          avatarUrl: true,
          designation: true,
          employmentType: true,
          workMode: true,
          workLocation: true,
          joiningDate: true,
          probationEndDate: true,
          confirmationDate: true,
          status: true,
          personalInfo: true,
          emergencyContacts: true,
          qualifications: true,
          previousEmployment: true,
          department: { select: { id: true, name: true, code: true } },
          branch: { select: { id: true, name: true, city: true, country: true } },
          legalEntity: { select: { id: true, name: true } },
          designationRef: { select: { id: true, name: true } },
          jobGrade: { select: { id: true, name: true, code: true } },
          primaryManagerEmployee: {
            select: { id: true, employeeCode: true, fullName: true, designation: true, avatarUrl: true },
          },
          employmentHistory: {
            select: {
              id: true,
              changeType: true,
              effectiveDate: true,
              reason: true,
              notes: true,
              createdAt: true,
            },
            orderBy: { effectiveDate: 'desc' },
            take: 25,
          },
        },
      }),
      this.prisma.hrmsProfileCorrectionRequest.findMany({
        where: { workspaceId, employeeId: me.id },
        select: {
          id: true,
          requestNumber: true,
          section: true,
          requestedChangesJson: true,
          encryptedPayload: true,
          reason: true,
          status: true,
          reviewNotes: true,
          reviewedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    ]);

    if (!profile) {
      throw new NotFoundException({ code: 'EMPLOYEE_PROFILE_NOT_FOUND', message: 'Employee profile not found.' });
    }

    const canSelfEdit = Boolean(
      config.allowProfileSelfEdit && (isOwner || permSet.has(PermissionKey.WORKPLACE_PROFILE_EDIT)),
    );

    return {
      profile,
      canSelfEdit,
      canRequestCorrection: Boolean(isOwner || permSet.has(PermissionKey.WORKPLACE_PROFILE_EDIT)),
      editableFields: ['phoneNumber', 'alternatePhone', 'personalEmail', 'workLocation', 'personalInfo', 'emergencyContacts', 'qualifications'],
      correctionRequests: correctionRequests.map((c) => ({
        id: c.id,
        requestNumber: c.requestNumber,
        section: c.section,
        requestedChanges:
          c.requestedChangesJson ||
          (c.encryptedPayload ? this.openProfileCorrectionPayload(workspaceId, c.id, c.encryptedPayload) : null),
        hasEncryptedPayload: Boolean(c.encryptedPayload),
        reason: c.reason,
        status: c.status,
        reviewNotes: c.reviewNotes,
        reviewedAt: c.reviewedAt,
        createdAt: c.createdAt,
      })),
    };
  }

  async updateMyProfile(actorId: string, workspaceId: string, dto: UpdateMyProfileDto) {
    const { config } = await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'profile', {
      write: true,
      requiredAnyPermissions: [PermissionKey.WORKPLACE_PROFILE_EDIT],
    });
    if (!config.allowProfileSelfEdit) {
      throw new ForbiddenException({
        code: 'PROFILE_SELF_EDIT_DISABLED',
        message: 'Direct profile editing is disabled by workspace administration. Submit a correction request instead.',
      });
    }

    const me = await this.requireLinkedEmployee(actorId, workspaceId);
    const updateData: Record<string, unknown> = {};

    if (dto.phoneNumber !== undefined) updateData.phoneNumber = dto.phoneNumber?.trim() || null;
    if (dto.alternatePhone !== undefined) updateData.alternatePhone = dto.alternatePhone?.trim() || null;
    if (dto.personalEmail !== undefined) updateData.personalEmail = dto.personalEmail?.trim() || null;
    if (dto.workLocation !== undefined) updateData.workLocation = dto.workLocation?.trim() || null;

    if (dto.personalInfo !== undefined) {
      const sanitized: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(dto.personalInfo || {})) {
        if (ALLOWED_PERSONAL_INFO_KEYS.has(k)) {
          sanitized[k] = v;
        }
      }
      const existing = await this.prisma.employee.findFirst({
        where: { id: me.id, workspaceId },
        select: { personalInfo: true },
      });
      const prevInfo =
        existing?.personalInfo && typeof existing.personalInfo === 'object'
          ? (existing.personalInfo as Record<string, unknown>)
          : {};
      updateData.personalInfo = { ...prevInfo, ...sanitized };
    }

    if (dto.emergencyContacts !== undefined) {
      updateData.emergencyContacts = dto.emergencyContacts.slice(0, 10);
    }
    if (dto.qualifications !== undefined) {
      updateData.qualifications = dto.qualifications.slice(0, 20);
    }

    if (Object.keys(updateData).length === 0) {
      throw new BadRequestException({ code: 'EMPTY_UPDATE', message: 'Provide at least one permitted field to update.' });
    }

    const updated = await this.prisma.employee.update({
      where: { id: me.id },
      data: updateData as any,
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        phoneNumber: true,
        alternatePhone: true,
        personalEmail: true,
        workLocation: true,
        personalInfo: true,
        emergencyContacts: true,
        qualifications: true,
        updatedAt: true,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: me.id,
      category: 'PROFILE',
      action: 'SELF_PROFILE_UPDATED',
      resourceType: 'employee',
      resourceId: me.id,
      summary: `Employee ${me.fullName} updated own self-service profile fields (${Object.keys(updateData).join(', ')})`,
    });

    return updated;
  }

  async createMyProfileCorrectionRequest(actorId: string, workspaceId: string, dto: SubmitMyProfileCorrectionDto) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'profile', {
      write: true,
      requiredAnyPermissions: [PermissionKey.WORKPLACE_PROFILE_EDIT],
    });
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const section = dto.section.toUpperCase();
    const isSensitive = section === 'BANK' || section === 'TAX';
    const seq = await this.prisma.hrmsProfileCorrectionRequest.count({ where: { workspaceId } });
    const requestNumber = `PCR-${new Date().getUTCFullYear()}-${String(seq + 1).padStart(4, '0')}`;

    const created = await this.prisma.hrmsProfileCorrectionRequest.create({
      data: {
        workspaceId,
        requestNumber,
        employeeId: me.id,
        section,
        requestedChangesJson: isSensitive ? Prisma.DbNull : (dto.requestedChanges as Prisma.InputJsonValue),
        encryptedPayload: null,
        reason: dto.reason.trim(),
        status: 'PENDING',
      },
    });

    if (isSensitive) {
      await this.prisma.hrmsProfileCorrectionRequest.update({
        where: { id: created.id },
        data: {
          encryptedPayload: this.secretBox.seal(
            JSON.stringify(dto.requestedChanges),
            `hrms:${workspaceId}:profile_correction:${created.id}`,
          ),
        },
      });
    }

    if (this.approvalEngine) {
      try {
        const appReq = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `pcr:${created.id}`,
          module: 'HRMS',
          entityType: 'HRMS_PROFILE_CORRECTION',
          entityId: created.id,
          departmentId: me.departmentId || null,
          title: `Profile Correction (${section}) — ${me.fullName}`,
          remarks: dto.reason.trim(),
          idempotencyKey: `hrms_pcr:${created.id}`,
          pendingChange: { type: 'HRMS_PROFILE_CORRECTION', entityId: created.id, section },
          skipReadiness: true,
        });
        if (appReq?.id) {
          await this.prisma.hrmsProfileCorrectionRequest.update({
            where: { id: created.id },
            data: { approvalRequestId: appReq.id },
          });
        }
      } catch {
        // Direct HR review fallback
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: me.id,
      category: 'PROFILE',
      action: 'SELF_PROFILE_CORRECTION_SUBMITTED',
      resourceType: 'hrms_profile_correction_request',
      resourceId: created.id,
      summary: `Submitted ${requestNumber} (${section})`,
    });

    return {
      id: created.id,
      requestNumber: created.requestNumber,
      section: created.section,
      status: created.status,
      reason: created.reason,
      createdAt: created.createdAt,
    };
  }

  // ============================================================================
  // 2. My Attendance (Self-Only Records & Regularization)
  // ============================================================================

  async getMyAttendance(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'attendance');
    const me = await this.access.resolveActorEmployee(actorId, workspaceId);

    const wsTz = await this.getWorkspaceTz(workspaceId);
    const todayStart = new Date(`${formatDateKeyInTz(new Date(), wsTz)}T00:00:00.000Z`);
    const thirtyDaysAgo = new Date(todayStart.getTime() - 30 * 86_400_000);

    const [todayRecord, recentRecords, corrections, wsSettings] = await Promise.all([
      this.prisma.attendanceRecord.findFirst({
        where: {
          workspaceId,
          ...(me ? { employeeId: me.id } : { userId: actorId }),
          date: todayStart,
        },
      }),
      this.prisma.attendanceRecord.findMany({
        where: {
          workspaceId,
          ...(me ? { employeeId: me.id } : { userId: actorId }),
          date: { gte: thirtyDaysAgo },
        },
        orderBy: { date: 'desc' },
        take: 45,
      }),
      me
        ? this.prisma.hrmsWorkforceRequest.findMany({
            where: {
              workspaceId,
              employeeId: me.id,
              requestType: 'ATTENDANCE_REGULARIZATION',
            },
            orderBy: { createdAt: 'desc' },
            take: 25,
          })
        : Promise.resolve([]),
      this.prisma.workspaceSettings.findUnique({
        where: { workspaceId },
        select: { workStartTime: true, workEndTime: true, workingDays: true, attendanceRules: true },
      }),
    ]);

    return {
      todayRecord: todayRecord || null,
      recentRecords,
      corrections,
      scheduleHint: {
        workStartTime: wsSettings?.workStartTime || '09:00',
        workEndTime: wsSettings?.workEndTime || '18:00',
      },
    };
  }

  async submitMyAttendanceCorrection(actorId: string, workspaceId: string, dto: SubmitMyAttendanceCorrectionDto) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'attendance', {
      write: true,
      requiredAnyPermissions: [PermissionKey.ATTENDANCE_CREATE],
    });
    return this.attendanceService.submitCorrection(actorId, workspaceId, {
      targetDate: dto.targetDate,
      requestedCheckInAt: dto.requestedCheckInAt,
      requestedCheckOutAt: dto.requestedCheckOutAt,
      requestedStatus: dto.requestedStatus,
      correctionCategory: dto.correctionCategory,
      reason: dto.reason,
      proofUrl: dto.proofUrl,
      attachmentAssetId: dto.attachmentAssetId,
    } as any);
  }

  // ============================================================================
  // 3. My Shifts & Work Schedule (Strict Self-Only Schedule)
  // ============================================================================

  async getMyShifts(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'shifts');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const wsTz = await this.getWorkspaceTz(workspaceId);
    const now = new Date();
    const todayUtc = new Date(`${formatDateKeyInTz(now, wsTz)}T00:00:00.000Z`);
    const weekAgo = new Date(todayUtc.getTime() - 7 * 86_400_000);
    const threeWeeksAhead = new Date(todayUtc.getTime() + 21 * 86_400_000);

    const [assignments, rosterEntries, openShifts] = await Promise.all([
      this.prisma.hrmsShiftAssignment.findMany({
        where: {
          workspaceId,
          isActive: true,
          OR: [
            { employeeId: me.id },
            ...(me.departmentId ? [{ scopeType: 'DEPARTMENT', departmentId: me.departmentId }] : []),
            ...(me.branchId ? [{ scopeType: 'BRANCH', branchId: me.branchId }] : []),
          ],
        },
        include: {
          shift: {
            select: {
              id: true,
              name: true,
              code: true,
              shiftType: true,
              startTime: true,
              endTime: true,
              breakMinutes: true,
              isOvernight: true,
            },
          },
        },
        orderBy: { effectiveFrom: 'desc' },
      }),
      this.prisma.hrmsShiftRosterEntry.findMany({
        where: {
          workspaceId,
          employeeId: me.id,
          publishState: 'PUBLISHED',
          date: { gte: weekAgo, lte: threeWeeksAhead },
        },
        include: {
          shift: {
            select: {
              id: true,
              name: true,
              code: true,
              shiftType: true,
              startTime: true,
              endTime: true,
              breakMinutes: true,
            },
          },
        },
        orderBy: { date: 'asc' },
      }),
      typeof (this.prisma as any).hrmsOpenShift?.findMany === 'function'
        ? (this.prisma as any).hrmsOpenShift
            .findMany({
              where: {
                workspaceId,
                status: 'OPEN',
                date: { gte: todayUtc },
              },
              include: {
                shift: { select: { id: true, name: true, code: true, startTime: true, endTime: true } },
              },
              orderBy: { date: 'asc' },
              take: 20,
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    return {
      assignments,
      rosterEntries,
      openShifts: (openShifts || []).filter((s: any) => (s.slotsFilled || 0) < (s.slotsRequired || 1)),
    };
  }

  // ============================================================================
  // 4. My Holidays (Applicable Company & Regional Calendars)
  // ============================================================================

  async getMyHolidays(actorId: string, workspaceId: string) {
    const { secCtx } = await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'holidays');
    const me = await this.access.resolveActorEmployee(actorId, workspaceId);
    const currentYear = new Date().getUTCFullYear();

    const wsSettings = await this.prisma.workspaceSettings.findUnique({
      where: { workspaceId },
      select: { weeklyHolidays: true, workingDays: true },
    });

    if (!secCtx.enabledModules.includes('hrms')) {
      return {
        calendars: [],
        holidays: [],
        weeklyHolidays: wsSettings?.weeklyHolidays ? JSON.parse(wsSettings.weeklyHolidays) : [6, 7],
        workingDays: wsSettings?.workingDays ? JSON.parse(wsSettings.workingDays) : [1, 2, 3, 4, 5],
      };
    }

    const empLocationRow = me?.id
      ? await this.prisma.employee.findUnique({ where: { id: me.id }, select: { workLocation: true } })
      : null;

    const calendars = await this.prisma.hrmsHolidayCalendar.findMany({
      where: {
        workspaceId,
        isActive: true,
        deletedAt: null,
        year: { in: [currentYear, currentYear + 1] },
        OR: [
          { scopeType: 'WORKSPACE' },
          ...(me?.branchId ? [{ scopeType: 'BRANCH', branchId: me.branchId }] : []),
          ...(me?.departmentId ? [{ scopeType: 'DEPARTMENT', departmentId: me.departmentId }] : []),
          ...(empLocationRow?.workLocation
            ? [{ scopeType: 'LOCATION', workLocation: empLocationRow.workLocation }]
            : []),
        ],
      },
      include: {
        holidays: { orderBy: { date: 'asc' } },
      },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });

    const holidays = calendars
      .flatMap((c) =>
        c.holidays.map((h) => ({
          id: h.id,
          name: h.name,
          date: h.date,
          holidayType: h.holidayType,
          isPaid: h.isPaid,
          isOptional: h.isOptional,
          description: h.description,
          calendarName: c.name,
        })),
      )
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    return {
      calendars: calendars.map((c) => ({
        id: c.id,
        name: c.name,
        year: c.year,
        scopeType: c.scopeType,
        weeklyOffDays: c.weeklyOffDays,
      })),
      holidays,
      weeklyHolidays: wsSettings?.weeklyHolidays ? JSON.parse(wsSettings.weeklyHolidays) : [6, 7],
    };
  }

  // ============================================================================
  // 5. My Leave (Balances, History & Applications — Reusing Existing Engines)
  // ============================================================================

  async getMyLeave(actorId: string, workspaceId: string) {
    const { secCtx, isOwner, permSet } = await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'leave');
    const me = await this.access.resolveActorEmployee(actorId, workspaceId);
    const hasHrmsLeave =
      secCtx.enabledModules.includes('hrms') &&
      secCtx.featureEntitlements?.features?.includes('hrms_leave') !== false &&
      (isOwner || permSet.has(PermissionKey.HRMS_LEAVE_VIEW) || permSet.has(PermissionKey.HRMS_LEAVE_APPLY));

    const requests = await this.prisma.leaveRequest.findMany({
      where: {
        workspaceId,
        OR: [{ userId: actorId }, ...(me ? [{ employeeId: me.id }] : [])],
      },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
      take: 60,
    });

    if (!hasHrmsLeave || !me) {
      return {
        mode: 'STANDARD_LEAVE',
        leaveTypes: [
          { code: 'CASUAL', name: 'Casual Leave' },
          { code: 'SICK', name: 'Sick Leave' },
          { code: 'EARNED', name: 'Earned / Annual Leave' },
          { code: 'UNPAID', name: 'Unpaid Leave' },
        ],
        balances: [],
        ledger: [],
        requests,
        canApply: Boolean(isOwner || permSet.has(PermissionKey.LEAVE_CREATE) || permSet.has(PermissionKey.HRMS_LEAVE_APPLY)),
      };
    }

    const currentYear = new Date().getUTCFullYear();
    const [leaveTypes, balances, ledger] = await Promise.all([
      this.prisma.hrmsLeaveType.findMany({
        where: { workspaceId, isActive: true, deletedAt: null },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.hrmsLeaveBalance.findMany({
        where: { workspaceId, employeeId: me.id, year: currentYear },
        include: { leaveType: { select: { id: true, code: true, name: true, color: true, isPaid: true } } },
        orderBy: { leaveType: { sortOrder: 'asc' } },
      }),
      this.prisma.hrmsLeaveLedger.findMany({
        where: { workspaceId, employeeId: me.id, year: currentYear },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
    ]);

    return {
      mode: 'HRMS_LEAVE',
      leaveTypes,
      balances,
      ledger,
      requests,
      canApply: Boolean(
        isOwner || permSet.has(PermissionKey.HRMS_LEAVE_APPLY) || permSet.has(PermissionKey.LEAVE_CREATE),
      ),
    };
  }

  async applyMyLeave(actorId: string, workspaceId: string, dto: ApplyMyLeaveDto) {
    const { secCtx, isOwner, permSet } = await this.access.assertWorkplaceSelfServiceAccess(
      actorId,
      workspaceId,
      'leave',
      {
        write: true,
        requiredAnyPermissions: [PermissionKey.HRMS_LEAVE_APPLY, PermissionKey.LEAVE_CREATE],
      },
    );

    const hrmsLeaveActive =
      secCtx.enabledModules.includes('hrms') &&
      secCtx.featureEntitlements?.features?.includes('hrms_leave') !== false &&
      (isOwner || permSet.has(PermissionKey.HRMS_LEAVE_APPLY));

    if (hrmsLeaveActive) {
      return this.hrmsLeaveService.applyLeave(
        actorId,
        workspaceId,
        {
          leaveTypeId: dto.leaveTypeId,
          leaveType: dto.leaveType,
          startDate: dto.startDate,
          endDate: dto.endDate,
          durationMode: dto.durationMode || (dto.isHalfDay ? 'HALF_DAY' : 'FULL_DAY'),
          halfDaySlot: dto.halfDaySlot,
          startTime: dto.startTime,
          endTime: dto.endTime,
          reason: dto.reason,
        },
        { workplaceSelfService: true },
      );
    }

    return this.leaveService.createLeaveRequest(actorId, workspaceId, {
      leaveType: dto.leaveType || 'CASUAL',
      startDate: dto.startDate,
      endDate: dto.endDate,
      isHalfDay: dto.isHalfDay,
      halfDaySlot: dto.halfDaySlot as any,
      reason: dto.reason || 'Personal leave request',
      isEmergency: dto.isEmergency,
    } as any);
  }

  async cancelMyLeave(actorId: string, workspaceId: string, leaveId: string, reason?: string) {
    const { secCtx, isOwner, permSet } = await this.access.assertWorkplaceSelfServiceAccess(
      actorId,
      workspaceId,
      'leave',
      {
        write: true,
        requiredAnyPermissions: [
          PermissionKey.HRMS_LEAVE_APPLY,
          PermissionKey.LEAVE_CREATE,
          PermissionKey.LEAVE_EDIT,
        ],
      },
    );

    const hrmsLeaveActive =
      secCtx.enabledModules.includes('hrms') &&
      secCtx.featureEntitlements?.features?.includes('hrms_leave') !== false &&
      (isOwner || permSet.has(PermissionKey.HRMS_LEAVE_APPLY));

    if (hrmsLeaveActive) {
      return this.hrmsLeaveService.cancelLeave(actorId, workspaceId, leaveId, reason, {
        workplaceSelfService: true,
      });
    }

    const me = await this.access.resolveActorEmployee(actorId, workspaceId);
    const leave = await this.prisma.leaveRequest.findFirst({ where: { id: leaveId, workspaceId } });
    if (!leave) throw new NotFoundException({ code: 'LEAVE_NOT_FOUND', message: 'Leave request not found.' });
    if (leave.userId !== actorId && (!me || leave.employeeId !== me.id)) {
      throw new ForbiddenException({ code: 'LEAVE_OWNERSHIP_DENIED', message: 'You can only cancel your own leave requests.' });
    }
    return this.leaveService.cancelLeaveRequest(actorId, workspaceId, leaveId);
  }

  // ============================================================================
  // 6. My Payslips & Own Tax Declarations (Strict Own & Published Isolation)
  // ============================================================================

  async listMyPayslips(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'payslips');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const rows = await this.prisma.hrmsPayslip.findMany({
      where: { workspaceId, employeeId: me.id, isPublished: true },
      include: {
        payrollRun: { select: { id: true, runNumber: true, runType: true, status: true } },
      },
      orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });

    return {
      items: rows.map((p) => ({
        id: p.id,
        payslipNumber: p.payslipNumber,
        payrollRunId: p.payrollRunId,
        runNumber: p.payrollRun?.runNumber || '',
        runType: p.payrollRun?.runType || 'REGULAR',
        runStatus: p.payrollRun?.status || 'FINALIZED',
        isReversed: p.payrollRun?.status === 'REVERSED',
        periodKey: p.periodKey,
        periodStart: p.periodStart,
        periodEnd: p.periodEnd,
        payDate: p.payDate,
        currency: p.currency,
        grossPay: p.grossPay?.toString?.() ?? '0.00',
        totalDeductions: p.totalDeductions?.toString?.() ?? '0.00',
        netPay: p.netPay?.toString?.() ?? '0.00',
        isPublished: p.isPublished,
        publishedAt: p.publishedAt,
      })),
    };
  }

  async getMyPayslipDetail(actorId: string, workspaceId: string, payslipId: string, reqMeta?: { ipAddress?: string | null; userAgent?: string | null }) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'payslips');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const payslip = await this.prisma.hrmsPayslip.findFirst({
      where: { id: payslipId, workspaceId, employeeId: me.id, isPublished: true },
      include: {
        payrollRun: { select: { id: true, runNumber: true, runType: true, status: true } },
      },
    });
    if (!payslip) {
      throw new NotFoundException({ code: 'PAYSLIP_NOT_FOUND', message: 'Published payslip not found for your account.' });
    }

    const snapshot = this.payrollRuns.openPayrollJson<any>(workspaceId, 'payslip', payslip.id, payslip.snapshotEncrypted);
    const integrityVerified = snapshot ? computeSnapshotHash(snapshot) === payslip.snapshotHash : false;

    await this.prisma.hrmsPayslipAccessLog.create({
      data: {
        workspaceId,
        payslipId: payslip.id,
        employeeId: me.id,
        actorId,
        action: 'VIEW_SELF_PAYSLIP',
        ipAddress: reqMeta?.ipAddress || null,
        userAgent: reqMeta?.userAgent || null,
      },
    });

    return {
      id: payslip.id,
      payslipNumber: payslip.payslipNumber,
      payrollRunId: payslip.payrollRunId,
      runNumber: payslip.payrollRun?.runNumber || snapshot?.runNumber || '',
      runType: payslip.payrollRun?.runType || snapshot?.runType || 'REGULAR',
      runStatus: payslip.payrollRun?.status || 'FINALIZED',
      isReversed: payslip.payrollRun?.status === 'REVERSED',
      periodKey: payslip.periodKey,
      periodStart: payslip.periodStart,
      periodEnd: payslip.periodEnd,
      payDate: payslip.payDate,
      currency: payslip.currency,
      grossPay: payslip.grossPay?.toString?.() ?? '0.00',
      totalDeductions: payslip.totalDeductions?.toString?.() ?? '0.00',
      netPay: payslip.netPay?.toString?.() ?? '0.00',
      snapshotHash: payslip.snapshotHash,
      integrityVerified,
      publishedAt: payslip.publishedAt,
      snapshot,
    };
  }

  async downloadMyPayslipPdf(actorId: string, workspaceId: string, payslipId: string, reqMeta?: { ipAddress?: string | null; userAgent?: string | null }) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'payslips');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);
    return this.payrollPdf.generateSelfPayslipPdfForEmployee(actorId, workspaceId, me.id, payslipId, reqMeta);
  }

  async listMyTaxDeclarations(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'payslips');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    return this.prisma.hrmsTaxDeclaration.findMany({
      where: { workspaceId, employeeId: me.id },
      orderBy: [{ fiscalYear: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async upsertMyTaxDeclaration(actorId: string, workspaceId: string, dto: UpsertMyTaxDeclarationDto) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'payslips', { write: true });
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const existing = await this.prisma.hrmsTaxDeclaration.findFirst({
      where: { workspaceId, employeeId: me.id, fiscalYear: dto.fiscalYear.trim() },
    });

    const computedTotal =
      typeof dto.totalDeclaredAmount === 'number'
        ? dto.totalDeclaredAmount
        : Object.values(dto.declarations || {}).reduce<number>((sum, val) => sum + (Number(val) || 0), 0);

    if (existing) {
      if (existing.status === 'VERIFIED') {
        throw new BadRequestException({
          code: 'TAX_DECLARATION_LOCKED',
          message: 'Verified tax declarations cannot be altered without HR unlocking.',
        });
      }
      return this.prisma.hrmsTaxDeclaration.update({
        where: { id: existing.id },
        data: {
          taxRegime: dto.taxRegime,
          declarationsJson: dto.declarations as Prisma.InputJsonValue,
          totalDeclaredAmount: computedTotal,
          status: 'SUBMITTED',
        },
      });
    }

    return this.prisma.hrmsTaxDeclaration.create({
      data: {
        workspaceId,
        employeeId: me.id,
        fiscalYear: dto.fiscalYear.trim(),
        taxRegime: dto.taxRegime,
        declarationsJson: dto.declarations as Prisma.InputJsonValue,
        totalDeclaredAmount: computedTotal,
        status: 'SUBMITTED',
      },
    });
  }

  // ============================================================================
  // 7. My Expenses, Loans & Benefit Enrollments (Strict Self-Only Isolation)
  // ============================================================================

  async listMyExpenses(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'expenses');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    await this.hrmsExpensesService.ensureDefaultExpenseCategories(workspaceId).catch(() => null);

    const [categories, claims, benefits, loans] = await Promise.all([
      this.prisma.hrmsExpenseCategory.findMany({
        where: { workspaceId, isActive: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.hrmsExpenseClaim.findMany({
        where: { workspaceId, employeeId: me.id },
        include: { category: { select: { id: true, code: true, name: true } } },
        orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
        take: 100,
      }),
      this.prisma.hrmsEmployeeBenefitEnrollment.findMany({
        where: { workspaceId, employeeId: me.id },
        include: {
          benefitPlan: {
            select: {
              id: true,
              name: true,
              benefitType: true,
              providerName: true,
              currency: true,
              coverageAmount: true,
            },
          },
        },
        orderBy: { effectiveFrom: 'desc' },
      }),
      this.prisma.hrmsLoanAdvance.findMany({
        where: { workspaceId, employeeId: me.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    ]);

    return { categories, claims, benefits, loans };
  }

  async createMyExpenseClaim(actorId: string, workspaceId: string, dto: CreateMyExpenseClaimDto) {
    return this.hrmsExpensesService.createExpenseClaim(
      actorId,
      workspaceId,
      {
        categoryId: dto.categoryId,
        title: dto.title,
        amount: dto.amount,
        expenseDate: dto.expenseDate,
        description: dto.description || (dto.merchant ? `Merchant: ${dto.merchant}` : undefined),
        payoutMode: dto.payoutMode,
        idempotencyKey: dto.idempotencyKey,
      },
      undefined,
      { workplaceSelfService: true },
    );
  }

  // ============================================================================
  // 8. My Assigned Assets (Self-Only Hardware/Equipment + Acknowledgment)
  // ============================================================================

  async listMyAssets(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'assets');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const assignments = await this.prisma.hrmsAssetAssignment.findMany({
      where: { workspaceId, employeeId: me.id },
      include: {
        asset: {
          select: {
            id: true,
            assetTag: true,
            name: true,
            category: true,
            brand: true,
            model: true,
            serialNumber: true,
            condition: true,
            status: true,
          },
        },
      },
      orderBy: { assignedAt: 'desc' },
      take: 60,
    });

    return { items: assignments };
  }

  async acknowledgeMyAsset(actorId: string, workspaceId: string, assignmentId: string, note?: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'assets', { write: true });
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const assignment = await this.prisma.hrmsAssetAssignment.findFirst({
      where: { id: assignmentId, workspaceId, employeeId: me.id, returnedAt: null },
      include: { asset: { select: { id: true, assetTag: true, name: true } } },
    });
    if (!assignment) {
      throw new NotFoundException({ code: 'ASSET_ASSIGNMENT_NOT_FOUND', message: 'Assigned asset record not found for your account.' });
    }

    const updated = await this.prisma.hrmsAssetAssignment.update({
      where: { id: assignment.id },
      data: {
        acknowledgedAt: new Date(),
        ...(note?.trim() ? { damageNotes: note.trim() } : {}),
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: me.id,
      category: 'ASSET',
      action: 'SELF_ASSET_ACKNOWLEDGED',
      resourceType: 'hrms_asset_assignment',
      resourceId: assignment.id,
      summary: `Acknowledged receipt of asset ${assignment.asset.assetTag} (${assignment.asset.name})`,
    });

    return updated;
  }

  // ============================================================================
  // 9. My Employee Documents (Strictly Non-Confidential Self Documents)
  // ============================================================================

  async listMyDocuments(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'documents');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const docs = await this.prisma.hrmsEmployeeDocument.findMany({
      where: {
        workspaceId,
        employeeId: me.id,
        deletedAt: null,
        isConfidential: false,
        visibility: 'EMPLOYEE_AND_HR',
        status: { not: 'ARCHIVED' },
      },
      include: {
        versions: { orderBy: { versionNumber: 'desc' }, take: 5 },
      },
      orderBy: [{ requiresAcknowledgment: 'desc' }, { updatedAt: 'desc' }],
      take: 100,
    });

    return {
      items: docs.map((d) => ({
        id: d.id,
        title: d.title,
        category: d.category,
        description: d.description,
        documentNumber: d.documentNumber,
        issueDate: d.issueDate,
        expiryDate: d.expiryDate,
        currentVersion: d.currentVersion,
        requiresAcknowledgment: d.requiresAcknowledgment,
        acknowledgedAt: d.acknowledgedAt,
        status: d.status,
        hasDownload: Boolean(d.currentAssetId || d.generatedContent || d.versions[0]?.assetId),
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      })),
    };
  }

  async downloadMyDocument(actorId: string, workspaceId: string, documentId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'documents');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const doc = await this.prisma.hrmsEmployeeDocument.findFirst({
      where: {
        id: documentId,
        workspaceId,
        employeeId: me.id,
        deletedAt: null,
        isConfidential: false,
        visibility: 'EMPLOYEE_AND_HR',
      },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    if (!doc) {
      throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Non-confidential document not found for your account.' });
    }

    const latestVersion = doc.versions[0];
    let buffer: Buffer;
    let fileName = latestVersion?.fileName || `${doc.title}.txt`;
    let mimeType = latestVersion?.mimeType || 'application/octet-stream';

    if (latestVersion?.assetId && this.storage) {
      const asset = await this.storage.getAssetById(latestVersion.assetId);
      this.storage.assertWorkspaceIsolation(asset.workspaceId, workspaceId);
      buffer = await this.storage.downloadObject({
        providerKey: asset.providerKey,
        storageKey: asset.storageKey,
        bucketName: asset.bucketName,
      });
      fileName = asset.originalFileName || fileName;
      mimeType = asset.mimeType || mimeType;
    } else if (doc.generatedContent) {
      buffer = Buffer.from(doc.generatedContent, 'utf8');
      fileName = `${doc.title.replace(/[^a-zA-Z0-9._-]+/g, '_')}.txt`;
      mimeType = 'text/plain; charset=utf-8';
    } else {
      throw new NotFoundException({ code: 'DOCUMENT_FILE_MISSING', message: 'No downloadable file attached to this document.' });
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: me.id,
      documentId: doc.id,
      category: 'DOCUMENT',
      action: 'SELF_DOCUMENT_DOWNLOADED',
      resourceType: 'hrms_document',
      resourceId: doc.id,
      summary: `Downloaded own employee document "${doc.title}"`,
    });

    return { buffer, fileName, mimeType };
  }

  async acknowledgeMyDocument(actorId: string, workspaceId: string, documentId: string, note?: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'documents', { write: true });
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const doc = await this.prisma.hrmsEmployeeDocument.findFirst({
      where: {
        id: documentId,
        workspaceId,
        employeeId: me.id,
        deletedAt: null,
        isConfidential: false,
        visibility: 'EMPLOYEE_AND_HR',
      },
    });
    if (!doc) {
      throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found for your account.' });
    }

    const updated = await this.prisma.hrmsEmployeeDocument.update({
      where: { id: doc.id },
      data: {
        acknowledgedAt: new Date(),
        acknowledgedByUserId: actorId,
        acknowledgmentNote: note?.trim() || null,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: me.id,
      documentId: doc.id,
      category: 'DOCUMENT',
      action: 'SELF_DOCUMENT_ACKNOWLEDGED',
      resourceType: 'hrms_document',
      resourceId: doc.id,
      summary: `Acknowledged own employee document "${doc.title}"`,
    });

    return updated;
  }

  // ============================================================================
  // 10. Company Policies & Acknowledgments (Separated from Confidential Records)
  // ============================================================================

  async listMyPolicies(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'policies');
    const me = await this.access.resolveActorEmployee(actorId, workspaceId);
    const now = new Date();

    const policies = await this.prisma.hrmsWorkforcePolicy.findMany({
      where: {
        workspaceId,
        status: 'ACTIVE',
        effectiveFrom: { lte: now },
        AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] }],
        OR: [
          { scopeType: 'WORKSPACE' },
          ...(me?.departmentId ? [{ scopeType: 'DEPARTMENT', scopeTargetId: me.departmentId }] : []),
          ...(me?.branchId ? [{ scopeType: 'BRANCH', scopeTargetId: me.branchId }] : []),
          ...(me ? [{ scopeType: 'EMPLOYEE', scopeTargetId: me.id }] : []),
        ],
      },
      select: {
        id: true,
        policyGroupId: true,
        code: true,
        title: true,
        category: true,
        version: true,
        summary: true,
        content: true,
        requiresAcknowledgment: true,
        effectiveFrom: true,
        effectiveTo: true,
        publishedAt: true,
      },
      orderBy: [{ requiresAcknowledgment: 'desc' }, { updatedAt: 'desc' }],
    });

    const acks = me
      ? await this.prisma.hrmsPolicyAcknowledgment.findMany({
          where: { workspaceId, employeeId: me.id, policyId: { in: policies.map((p) => p.id) } },
          select: { policyId: true, acknowledgedAt: true, note: true },
        })
      : [];
    const ackMap = new Map(acks.map((a) => [a.policyId, a]));

    return {
      items: policies.map((p) => ({
        ...p,
        myAcknowledgment: ackMap.get(p.id) || null,
      })),
    };
  }

  async acknowledgeMyPolicy(actorId: string, workspaceId: string, policyId: string, note?: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'policies', { write: true });
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const policy = await this.prisma.hrmsWorkforcePolicy.findFirst({
      where: {
        id: policyId,
        workspaceId,
        status: 'ACTIVE',
        OR: [
          { scopeType: 'WORKSPACE' },
          ...(me.departmentId ? [{ scopeType: 'DEPARTMENT', scopeTargetId: me.departmentId }] : []),
          ...(me.branchId ? [{ scopeType: 'BRANCH', scopeTargetId: me.branchId }] : []),
          { scopeType: 'EMPLOYEE', scopeTargetId: me.id },
        ],
      },
    });
    if (!policy) {
      throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Published policy not found or not applicable to you.' });
    }

    const ack = await this.prisma.hrmsPolicyAcknowledgment.upsert({
      where: { policyId_employeeId: { policyId: policy.id, employeeId: me.id } },
      create: {
        workspaceId,
        policyId: policy.id,
        policyVersion: policy.version,
        employeeId: me.id,
        userId: actorId,
        note: note?.trim() || null,
      },
      update: {
        policyVersion: policy.version,
        acknowledgedAt: new Date(),
        note: note?.trim() || null,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: me.id,
      category: 'POLICY',
      action: 'SELF_POLICY_ACKNOWLEDGED',
      resourceType: 'hrms_workforce_policy',
      resourceId: policy.id,
      summary: `Acknowledged company policy "${policy.title}" (v${policy.version})`,
    });

    return ack;
  }

  // ============================================================================
  // 11. HR Helpdesk (Own Tickets Only; Internal Notes Stripped)
  // ============================================================================

  async listMyHelpdeskTickets(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'helpdesk');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const rows = await this.prisma.hrmsHelpdeskTicket.findMany({
      where: { workspaceId, employeeId: me.id },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });

    return {
      items: rows.map((t) => ({
        id: t.id,
        ticketNumber: t.ticketNumber,
        category: t.category,
        subject: t.subject,
        description: t.description,
        priority: t.priority,
        status: t.status,
        slaDueAt: t.slaDueAt,
        resolvedAt: t.resolvedAt,
        resolutionNotes: t.resolutionNotes,
        messages: Array.isArray(t.messagesJson)
          ? (t.messagesJson as any[]).filter((m) => !m?.isInternalNote)
          : [],
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      })),
    };
  }

  async createMyHelpdeskTicket(actorId: string, workspaceId: string, dto: CreateMyHelpdeskTicketDto) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'helpdesk', {
      write: true,
      requiredAnyPermissions: [PermissionKey.HRMS_HELPDESK_SUBMIT, PermissionKey.HRMS_HELPDESK_MANAGE],
    });
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const seq = await this.prisma.hrmsHelpdeskTicket.count({ where: { workspaceId } });
    const ticketNumber = `HRD-${new Date().getUTCFullYear()}-${String(seq + 1).padStart(4, '0')}`;
    const slaHours = dto.priority === 'URGENT' ? 8 : dto.priority === 'HIGH' ? 24 : 48;

    const ticket = await this.prisma.hrmsHelpdeskTicket.create({
      data: {
        workspaceId,
        ticketNumber,
        employeeId: me.id,
        category: dto.category,
        subject: dto.subject.trim(),
        description: dto.description.trim(),
        priority: dto.priority || 'MEDIUM',
        status: 'OPEN',
        slaDueAt: new Date(Date.now() + slaHours * 3600_000),
        messagesJson: [
          {
            id: `msg_${Date.now()}`,
            authorUserId: actorId,
            authorName: me.fullName,
            body: dto.description.trim(),
            isInternalNote: false,
            createdAt: new Date().toISOString(),
          },
        ] as Prisma.InputJsonValue,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: me.id,
      category: 'HELPDESK',
      action: 'SELF_HELPDESK_CREATED',
      resourceType: 'hrms_helpdesk_ticket',
      resourceId: ticket.id,
      summary: `Created HR helpdesk ticket ${ticket.ticketNumber}: ${ticket.subject}`,
    });

    return {
      ...ticket,
      messages: Array.isArray(ticket.messagesJson) ? ticket.messagesJson : [],
    };
  }

  async replyMyHelpdeskTicket(actorId: string, workspaceId: string, ticketId: string, dto: ReplyMyHelpdeskTicketDto) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'helpdesk', {
      write: true,
      requiredAnyPermissions: [PermissionKey.HRMS_HELPDESK_SUBMIT, PermissionKey.HRMS_HELPDESK_MANAGE],
    });
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const ticket = await this.prisma.hrmsHelpdeskTicket.findFirst({
      where: { id: ticketId, workspaceId, employeeId: me.id },
    });
    if (!ticket) {
      throw new NotFoundException({ code: 'HELPDESK_TICKET_NOT_FOUND', message: 'Helpdesk ticket not found for your account.' });
    }

    const existingMsgs = Array.isArray(ticket.messagesJson) ? (ticket.messagesJson as any[]) : [];
    const nextMsgs = [
      ...existingMsgs,
      {
        id: `msg_${Date.now()}`,
        authorUserId: actorId,
        authorName: me.fullName,
        body: dto.message.trim(),
        isInternalNote: false,
        createdAt: new Date().toISOString(),
      },
    ];

    const updated = await this.prisma.hrmsHelpdeskTicket.update({
      where: { id: ticket.id },
      data: {
        messagesJson: nextMsgs as Prisma.InputJsonValue,
        ...(ticket.status === 'WAITING_ON_EMPLOYEE' ? { status: 'IN_PROGRESS' } : {}),
      },
    });

    return {
      id: updated.id,
      ticketNumber: updated.ticketNumber,
      status: updated.status,
      messages: nextMsgs.filter((m) => !m?.isInternalNote),
    };
  }

  // ============================================================================
  // 12. Confidential Grievance Submission (Own / Anonymous; Never Investigation Notes)
  // ============================================================================

  async listMyGrievances(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'grievances');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const rows = await this.prisma.hrmsGrievance.findMany({
      where: {
        workspaceId,
        complainantEmployeeId: me.id,
        isAnonymous: false,
      },
      select: {
        id: true,
        caseNumber: true,
        category: true,
        severity: true,
        status: true,
        escalationLevel: true,
        isAnonymous: true,
        descriptionEncrypted: true,
        resolutionSummaryEncrypted: true,
        resolvedAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });

    return {
      items: rows.map((g) => ({
        id: g.id,
        caseNumber: g.caseNumber,
        category: g.category,
        severity: g.severity,
        status: g.status,
        escalationLevel: g.escalationLevel,
        isAnonymous: g.isAnonymous,
        description: this.openGrievanceField(workspaceId, g.id, 'description', g.descriptionEncrypted),
        resolutionSummary: this.openGrievanceField(workspaceId, g.id, 'resolution', g.resolutionSummaryEncrypted),
        resolvedAt: g.resolvedAt,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      })),
    };
  }

  async createMyGrievance(actorId: string, workspaceId: string, dto: CreateMyGrievanceDto) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'grievances', {
      write: true,
      requiredAnyPermissions: [PermissionKey.HRMS_GRIEVANCES_SUBMIT],
    });
    const me = await this.access.resolveActorEmployee(actorId, workspaceId);
    if (!dto.isAnonymous && !me) {
      throw new NotFoundException({
        code: 'EMPLOYEE_PROFILE_NOT_LINKED',
        message: 'Named grievances require a linked employee record. You may submit anonymously.',
      });
    }

    const seq = await this.prisma.hrmsGrievance.count({ where: { workspaceId } });
    const caseNumber = `GRV-${new Date().getUTCFullYear()}-${String(seq + 1).padStart(4, '0')}`;

    const placeholder = await this.prisma.hrmsGrievance.create({
      data: {
        workspaceId,
        caseNumber,
        complainantEmployeeId: dto.isAnonymous ? null : me!.id,
        isAnonymous: Boolean(dto.isAnonymous),
        category: dto.category.trim(),
        severity: dto.severity || 'MEDIUM',
        descriptionEncrypted: 'PENDING_SEAL',
        status: 'SUBMITTED',
        escalationLevel: 1,
      },
    });

    const sealed = await this.prisma.hrmsGrievance.update({
      where: { id: placeholder.id },
      data: {
        descriptionEncrypted: this.secretBox.seal(
          dto.description.trim(),
          `hrms:${workspaceId}:grievance:${placeholder.id}:description`,
        ),
      },
    });

    await this.audit.log({
      workspaceId,
      actorId: dto.isAnonymous ? undefined : actorId,
      employeeId: dto.isAnonymous ? undefined : me?.id,
      category: 'GRIEVANCE',
      action: 'SELF_GRIEVANCE_SUBMITTED',
      resourceType: 'hrms_grievance',
      resourceId: sealed.id,
      summary: `Confidential grievance ${sealed.caseNumber} filed via My Workplace (${sealed.isAnonymous ? 'Anonymous' : 'Named'})`,
    });

    return {
      id: sealed.id,
      caseNumber: sealed.caseNumber,
      category: sealed.category,
      severity: sealed.severity,
      status: sealed.status,
      isAnonymous: sealed.isAnonymous,
      createdAt: sealed.createdAt,
    };
  }

  // ============================================================================
  // 13. My Onboarding Checklist (Own Plan & Employee-Role Task Completion Only)
  // ============================================================================

  async listMyOnboarding(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'onboarding');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const plans = await this.prisma.hrmsOnboardingPlan.findMany({
      where: { workspaceId, employeeId: me.id },
      include: {
        template: { select: { id: true, name: true } },
        tasks: { orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] },
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      items: plans.map((p) => ({
        id: p.id,
        status: p.status,
        startDate: p.startDate,
        targetCompletionDate: p.targetCompletionDate,
        completedAt: p.completedAt,
        progressPct: p.progressPct,
        probationStatus: p.probationStatus,
        probationEndDate: p.probationEndDate,
        templateName: p.template?.name || 'Employee Onboarding',
        tasks: p.tasks.map((t) => ({
          id: t.id,
          title: t.title,
          description: t.description,
          phase: t.phase,
          assigneeRole: t.assigneeRole,
          dueDate: t.dueDate,
          status: t.status,
          completedAt: t.completedAt,
          notes: t.notes,
          canEmployeeToggle:
            ['EMPLOYEE', 'SELF'].includes(String(t.assigneeRole || '').toUpperCase()) ||
            t.assignedToUserId === actorId,
        })),
      })),
    };
  }

  async completeMyOnboardingTask(actorId: string, workspaceId: string, taskId: string, dto: CompleteMyOnboardingTaskDto) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'onboarding', { write: true });
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const task = await this.prisma.hrmsOnboardingTask.findFirst({
      where: { id: taskId, workspaceId, employeeId: me.id },
    });
    if (!task) {
      throw new NotFoundException({ code: 'ONBOARDING_TASK_NOT_FOUND', message: 'Onboarding task not found for your account.' });
    }
    const isEmployeeTask =
      ['EMPLOYEE', 'SELF'].includes(String(task.assigneeRole || '').toUpperCase()) ||
      task.assignedToUserId === actorId;
    if (!isEmployeeTask) {
      throw new ForbiddenException({
        code: 'ONBOARDING_TASK_ROLE_RESTRICTED',
        message: `This onboarding task is assigned to ${task.assigneeRole} and cannot be signed off by the employee.`,
      });
    }

    const nextStatus = dto.status || 'COMPLETED';
    const result = await this.prisma.$transaction(async (tx) => {
      const updatedTask = await tx.hrmsOnboardingTask.update({
        where: { id: task.id },
        data: {
          status: nextStatus,
          completedAt: nextStatus === 'COMPLETED' ? new Date() : null,
          completedById: nextStatus === 'COMPLETED' ? actorId : null,
          ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
        },
      });

      const allTasks = await tx.hrmsOnboardingTask.findMany({
        where: { workspaceId, planId: task.planId },
        select: { status: true },
      });
      const total = allTasks.length || 1;
      const done = allTasks.filter((t) => t.status === 'COMPLETED' || t.status === 'SKIPPED').length;
      const progressPct = Math.round((done / total) * 100);

      await tx.hrmsOnboardingPlan.update({
        where: { id: task.planId },
        data: {
          progressPct,
          status: progressPct >= 100 ? 'COMPLETED' : 'IN_PROGRESS',
          ...(progressPct >= 100 ? { completedAt: new Date() } : {}),
        },
      });

      return { task: updatedTask, progressPct };
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: me.id,
      category: 'ONBOARDING',
      action: 'SELF_ONBOARDING_TASK_UPDATED',
      resourceType: 'hrms_onboarding_task',
      resourceId: task.id,
      summary: `Updated onboarding task "${task.title}" to ${nextStatus}`,
    });

    return result;
  }

  // ============================================================================
  // 14. My Training & Skills (Own Enrollments & Self-Skills Only)
  // ============================================================================

  async listMyTraining(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'training');
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const [enrollments, skills, skillCatalog, certifications] = await Promise.all([
      this.prisma.hrmsTrainingEnrollment.findMany({
        where: { workspaceId, employeeId: me.id },
        include: {
          program: {
            select: {
              id: true,
              code: true,
              title: true,
              description: true,
              category: true,
              deliveryMode: true,
              provider: true,
              durationHours: true,
              isMandatory: true,
            },
          },
        },
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
      }),
      this.prisma.hrmsEmployeeSkill.findMany({
        where: { workspaceId, employeeId: me.id },
        include: { skill: { select: { id: true, name: true, category: true } } },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.hrmsSkill.findMany({
        where: { workspaceId },
        select: { id: true, name: true, category: true },
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.hrmsEmployeeCertification.findMany({
        where: { workspaceId, employeeId: me.id },
        orderBy: { expiryDate: 'asc' },
      }),
    ]);

    return {
      enrollments: enrollments.map((e) => ({
        ...e,
        score: e.score?.toString?.() ?? null,
        program: e.program
          ? { ...e.program, durationHours: e.program.durationHours?.toString?.() ?? '1' }
          : null,
      })),
      skills,
      skillCatalog,
      certifications,
    };
  }

  async updateMyTrainingProgress(
    actorId: string,
    workspaceId: string,
    enrollmentId: string,
    dto: UpdateMyTrainingProgressDto,
  ) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'training', { write: true });
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    const enr = await this.prisma.hrmsTrainingEnrollment.findFirst({
      where: { id: enrollmentId, workspaceId, employeeId: me.id },
    });
    if (!enr) {
      throw new NotFoundException({ code: 'ENROLLMENT_NOT_FOUND', message: 'Training enrollment not found for your account.' });
    }

    const nextPct =
      dto.status === 'COMPLETED'
        ? 100
        : typeof dto.progressPercent === 'number'
          ? Math.max(0, Math.min(100, Math.round(dto.progressPercent)))
          : enr.progressPct;

    return this.prisma.hrmsTrainingEnrollment.update({
      where: { id: enr.id },
      data: {
        status: dto.status,
        progressPct: nextPct,
        ...(typeof dto.score === 'number' ? { score: dto.score } : {}),
        ...(dto.status === 'COMPLETED' ? { completedAt: new Date() } : {}),
      },
    });
  }

  async upsertMySkill(actorId: string, workspaceId: string, dto: UpdateMySkillDto) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'training', { write: true });
    const me = await this.requireLinkedEmployee(actorId, workspaceId);

    let skillId = dto.skillId;
    if (!skillId && dto.skillName?.trim()) {
      const existingSkill = await this.prisma.hrmsSkill.findFirst({
        where: { workspaceId, name: { equals: dto.skillName.trim(), mode: 'insensitive' } },
      });
      if (existingSkill) {
        skillId = existingSkill.id;
      } else {
        const createdSkill = await this.prisma.hrmsSkill.create({
          data: {
            workspaceId,
            code: `SK-${Date.now().toString(36).toUpperCase()}`,
            name: dto.skillName.trim(),
            category: 'GENERAL',
          },
        });
        skillId = createdSkill.id;
      }
    }

    if (!skillId) {
      throw new BadRequestException({ code: 'SKILL_REQUIRED', message: 'Provide skillId or skillName.' });
    }

    const validSkill = await this.prisma.hrmsSkill.findFirst({ where: { id: skillId, workspaceId } });
    if (!validSkill) {
      throw new NotFoundException({ code: 'SKILL_NOT_FOUND', message: 'Skill does not exist in this workspace.' });
    }

    return this.prisma.hrmsEmployeeSkill.upsert({
      where: { employeeId_skillId: { employeeId: me.id, skillId: validSkill.id } },
      create: {
        workspaceId,
        employeeId: me.id,
        skillId: validSkill.id,
        selfLevel: Math.max(1, Math.min(5, Math.round(dto.proficiencyLevel))),
      },
      update: {
        selfLevel: Math.max(1, Math.min(5, Math.round(dto.proficiencyLevel))),
      },
      include: { skill: { select: { id: true, name: true, category: true } } },
    });
  }

  // ============================================================================
  // 15. Unified Request Center & Approval Progress
  // ============================================================================

  private async computeUnifiedRequestsSummary(
    actorId: string,
    workspaceId: string,
    employeeId: string | null,
    features: Record<MyWorkplaceFeatureKey, boolean>,
    permSet: Set<string>,
    isOwner: boolean,
  ) {
    const canSeeApprovals = isOwner || permSet.has(PermissionKey.APPROVAL_READ) || permSet.has(PermissionKey.APPROVAL_SUBMIT);
    const canSeeWorkforceReqs =
      features.shifts ||
      features.attendance ||
      isOwner ||
      permSet.has(PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY) ||
      permSet.has(PermissionKey.ATTENDANCE_CREATE);

    const [leaves, workforceReqs, corrections, expenses, tickets, approvals] = await Promise.all([
      features.leave
        ? this.prisma.leaveRequest.findMany({
            where: { workspaceId, OR: [{ userId: actorId }, ...(employeeId ? [{ employeeId }] : [])] },
            orderBy: { createdAt: 'desc' },
            take: 40,
          })
        : Promise.resolve([]),
      canSeeWorkforceReqs
        ? this.prisma.hrmsWorkforceRequest.findMany({
            where: { workspaceId, OR: [{ userId: actorId }, ...(employeeId ? [{ employeeId }] : [])] },
            orderBy: { createdAt: 'desc' },
            take: 40,
          })
        : Promise.resolve([]),
      features.profile && employeeId
        ? this.prisma.hrmsProfileCorrectionRequest.findMany({
            where: { workspaceId, employeeId },
            orderBy: { createdAt: 'desc' },
            take: 25,
          })
        : Promise.resolve([]),
      features.expenses && employeeId
        ? this.prisma.hrmsExpenseClaim.findMany({
            where: { workspaceId, employeeId },
            include: { category: { select: { name: true } } },
            orderBy: { createdAt: 'desc' },
            take: 30,
          })
        : Promise.resolve([]),
      features.helpdesk && employeeId
        ? this.prisma.hrmsHelpdeskTicket.findMany({
            where: { workspaceId, employeeId },
            orderBy: { createdAt: 'desc' },
            take: 30,
          })
        : Promise.resolve([]),
      canSeeApprovals
        ? this.prisma.approvalRequest.findMany({
            where: { workspaceId, requestedById: actorId },
            include: {
              stages: {
                select: { sequence: true, name: true, status: true, completedAt: true },
                orderBy: { sequence: 'asc' },
              },
            },
            orderBy: { requestedAt: 'desc' },
            take: 40,
          })
        : Promise.resolve([]),
    ]);

    const approvalById = new Map<string, any>(approvals.map((a) => [a.id, a]));
    const linkedApprovalIds = new Set<string>();

    const items: Array<Record<string, unknown>> = [];

    for (const l of leaves) {
      if (l.approvalRequestId) linkedApprovalIds.add(l.approvalRequestId);
      const app = l.approvalRequestId ? approvalById.get(l.approvalRequestId) : null;
      items.push({
        id: l.id,
        source: 'LEAVE',
        category: 'Leave Application',
        title: `${l.leaveType || 'Leave'} (${new Date(l.startDate).toISOString().slice(0, 10)} → ${new Date(l.endDate).toISOString().slice(0, 10)})`,
        status: l.status,
        targetDate: l.startDate,
        reason: l.reason,
        reviewComment: (l as any).reviewComment || null,
        approvalStages: app?.stages || [],
        canWithdraw: ['PENDING', 'APPROVED'].includes(l.status),
        createdAt: l.createdAt,
        updatedAt: l.updatedAt,
      });
    }

    for (const w of workforceReqs) {
      if (w.approvalRequestId) linkedApprovalIds.add(w.approvalRequestId);
      const app = w.approvalRequestId ? approvalById.get(w.approvalRequestId) : null;
      items.push({
        id: w.id,
        source: w.requestType === 'ATTENDANCE_REGULARIZATION' ? 'ATTENDANCE_CORRECTION' : 'WORKFORCE_REQUEST',
        requestType: w.requestType,
        category: w.requestType.replace(/_/g, ' '),
        title: w.title,
        status: w.status,
        targetDate: w.targetDate,
        reason: w.reason,
        reviewComment: w.reviewComment,
        approvalStages: app?.stages || [],
        canWithdraw: w.status === 'PENDING',
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      });
    }

    for (const c of corrections) {
      if (c.approvalRequestId) linkedApprovalIds.add(c.approvalRequestId);
      const app = c.approvalRequestId ? approvalById.get(c.approvalRequestId) : null;
      items.push({
        id: c.id,
        source: 'PROFILE_CORRECTION',
        category: 'Profile Correction',
        title: `${c.requestNumber} (${c.section})`,
        status: c.status,
        reason: c.reason,
        reviewComment: c.reviewNotes,
        approvalStages: app?.stages || [],
        canWithdraw: false,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      });
    }

    for (const e of expenses) {
      if (e.approvalRequestId) linkedApprovalIds.add(e.approvalRequestId);
      const app = e.approvalRequestId ? approvalById.get(e.approvalRequestId) : null;
      items.push({
        id: e.id,
        source: 'EXPENSE',
        category: 'Expense Claim',
        title: `${e.claimNumber} · ${e.title} (${e.currency} ${e.amount?.toString?.() ?? '0'})`,
        status: e.status,
        targetDate: e.expenseDate,
        reason: e.description,
        reviewComment: e.reviewComment,
        approvalStages: app?.stages || [],
        canWithdraw: false,
        createdAt: e.createdAt,
        updatedAt: e.updatedAt,
      });
    }

    for (const t of tickets) {
      items.push({
        id: t.id,
        source: t.category === 'LETTER_REQUEST' ? 'DOCUMENT_REQUEST' : 'HELPDESK',
        category: t.category === 'LETTER_REQUEST' ? 'Document / Letter Request' : 'HR Helpdesk',
        title: `${t.ticketNumber} · ${t.subject}`,
        status: t.status,
        reason: t.description,
        reviewComment: t.resolutionNotes,
        approvalStages: [],
        canWithdraw: false,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      });
    }

    for (const a of approvals) {
      if (linkedApprovalIds.has(a.id)) continue;
      items.push({
        id: a.id,
        source: 'APPROVAL',
        category: `${a.module || 'Workflow'} Approval`,
        title: a.title || a.entityType || 'Approval Request',
        status: a.status,
        reason: a.notes,
        reviewComment: null,
        approvalStages: (a as any).stages || [],
        canWithdraw: false,
        createdAt: a.requestedAt,
        updatedAt: a.resolvedAt || a.requestedAt,
      });
    }

    items.sort((a, b) => new Date(String(b.createdAt)).getTime() - new Date(String(a.createdAt)).getTime());

    const pendingApprovals =
      isOwner ||
      permSet.has(PermissionKey.APPROVAL_DECIDE) ||
      permSet.has(PermissionKey.LEAVE_APPROVE) ||
      permSet.has(PermissionKey.HRMS_LEAVE_APPROVE) ||
      permSet.has(PermissionKey.HRMS_WORKFORCE_REQUEST_APPROVE) ||
      permSet.has(PermissionKey.HRMS_EXPENSES_APPROVE)
        ? await this.prisma.approvalRequest.findMany({
            where: {
              workspaceId,
              status: { in: ['PENDING', 'IN_REVIEW'] },
              requestedById: { not: actorId },
            },
            select: {
              id: true,
              title: true,
              module: true,
              entityType: true,
              status: true,
              requestedAt: true,
              requester: { select: { id: true, displayName: true } },
            },
            orderBy: { requestedAt: 'desc' },
            take: 15,
          })
        : [];

    const counts = {
      total: items.length,
      pending: items.filter((i) => ['PENDING', 'IN_REVIEW', 'OPEN', 'IN_PROGRESS', 'PENDING_APPROVAL', 'WAITING_ON_EMPLOYEE'].includes(String(i.status))).length,
      approved: items.filter((i) => ['APPROVED', 'RESOLVED', 'CLOSED', 'REIMBURSED'].includes(String(i.status))).length,
      rejected: items.filter((i) => ['REJECTED', 'CANCELLED'].includes(String(i.status))).length,
      awaitingMyApprovalCount: pendingApprovals.length,
    };

    return { items, counts, pendingApprovals };
  }

  async getMyRequests(actorId: string, workspaceId: string, filters?: { source?: string; status?: string }) {
    const { features, permSet, isOwner } = await this.access.assertWorkplaceSelfServiceAccess(
      actorId,
      workspaceId,
      'requests',
    );
    const me = await this.access.resolveActorEmployee(actorId, workspaceId);
    const summary = await this.computeUnifiedRequestsSummary(actorId, workspaceId, me?.id || null, features, permSet, isOwner);

    let filtered = summary.items;
    if (filters?.source && filters.source !== 'ALL') {
      const target = filters.source.toUpperCase();
      filtered = filtered.filter((i) => String(i.source) === target);
    }
    if (filters?.status && filters.status !== 'ALL') {
      const target = filters.status.toUpperCase();
      filtered = filtered.filter((i) => String(i.status) === target);
    }

    return {
      items: filtered,
      counts: summary.counts,
      pendingApprovals: summary.pendingApprovals,
      canSubmit: {
        leave: Boolean(features.leave && (isOwner || permSet.has(PermissionKey.HRMS_LEAVE_APPLY) || permSet.has(PermissionKey.LEAVE_CREATE))),
        attendanceCorrection: Boolean(features.attendance && (isOwner || permSet.has(PermissionKey.ATTENDANCE_CREATE))),
        workforceRequest: Boolean(
          isOwner || permSet.has(PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY) || permSet.has(PermissionKey.ATTENDANCE_CREATE),
        ),
        profileCorrection: Boolean(features.profile && (isOwner || permSet.has(PermissionKey.WORKPLACE_PROFILE_EDIT))),
        expense: Boolean(features.expenses && (isOwner || permSet.has(PermissionKey.HRMS_EXPENSES_APPLY))),
        helpdesk: Boolean(features.helpdesk && (isOwner || permSet.has(PermissionKey.HRMS_HELPDESK_SUBMIT))),
      },
    };
  }

  async submitMyWorkforceRequest(actorId: string, workspaceId: string, dto: SubmitMyWorkforceRequestDto) {
    const { secCtx, isOwner, permSet } = await this.access.assertWorkplaceSelfServiceAccess(
      actorId,
      workspaceId,
      'requests',
      {
        write: true,
        requiredAnyPermissions: [PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY, PermissionKey.ATTENDANCE_CREATE],
      },
    );

    const hrmsActive =
      secCtx.enabledModules.includes('hrms') &&
      (isOwner || permSet.has(PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY));

    if (!hrmsActive && dto.requestType === 'ATTENDANCE_REGULARIZATION') {
      const wsTz = dto.targetDate ? 'UTC' : await this.getWorkspaceTz(workspaceId);
      return this.attendanceService.submitCorrection(actorId, workspaceId, {
        targetDate: dto.targetDate || formatDateKeyInTz(new Date(), wsTz),
        reason: dto.reason || dto.title || 'Attendance regularization',
      } as any);
    }

    if (!secCtx.enabledModules.includes('hrms')) {
      throw new ForbiddenException({
        code: 'HRMS_WORKFORCE_MODULE_REQUIRED',
        message: 'Workforce shift, overtime, WFH, and on-duty requests require the HRMS module.',
      });
    }

    return this.hrmsShiftsService.createWorkforceRequest(
      actorId,
      workspaceId,
      {
        requestType: dto.requestType,
        title: dto.title,
        targetDate: dto.targetDate,
        endDate: dto.endDate,
        shiftId: dto.shiftId,
        openShiftId: dto.openShiftId,
        workMode: dto.workMode,
        requestedMinutes: dto.requestedMinutes,
        reason: dto.reason,
      },
      { workplaceSelfService: true },
    );
  }

  async withdrawMyWorkforceRequest(actorId: string, workspaceId: string, requestId: string, note?: string) {
    return this.hrmsShiftsService.withdrawWorkforceRequest(actorId, workspaceId, requestId, note, {
      workplaceSelfService: true,
    });
  }

  // ============================================================================
  // 16. My Personal Reports (Strict Actor-Only Metrics & Own Saved Reports)
  // ============================================================================

  async getMyPersonalReports(actorId: string, workspaceId: string) {
    await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'reports');
    const me = await this.access.resolveActorEmployee(actorId, workspaceId);

    const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000);

    const [savedReports, assignedTotal, completedTasks, overdueTasks, timeLogsAgg, attendanceDays] =
      await Promise.all([
        this.prisma.reportDefinition
          .findMany({
            where: { workspaceId, ownerId: actorId },
            select: { id: true, name: true, category: true, reportType: true, updatedAt: true },
            orderBy: { updatedAt: 'desc' },
            take: 25,
          })
          .catch(() => []),
        this.prisma.task
          .count({
            where: { workspaceId, deletedAt: null, isArchived: false, assignments: { some: { userId: actorId } } },
          })
          .catch(() => 0),
        this.prisma.task
          .count({
            where: {
              workspaceId,
              deletedAt: null,
              assignments: { some: { userId: actorId } },
              status: { category: 'DONE' },
            },
          })
          .catch(() => 0),
        this.prisma.task
          .count({
            where: {
              workspaceId,
              deletedAt: null,
              isArchived: false,
              assignments: { some: { userId: actorId } },
              dueDate: { lt: new Date() },
              status: { category: { not: 'DONE' } },
            },
          })
          .catch(() => 0),
        this.prisma.timeEntry
          .aggregate({
            where: { workspaceId, userId: actorId, deletedAt: null, startedAt: { gte: thirtyDaysAgo } },
            _sum: { durationSeconds: true },
          })
          .catch(() => ({ _sum: { durationSeconds: 0 } })),
        this.prisma.attendanceRecord
          .count({
            where: {
              workspaceId,
              ...(me ? { employeeId: me.id } : { userId: actorId }),
              date: { gte: thirtyDaysAgo },
              status: { in: ['PRESENT', 'LATE', 'HALF_DAY', 'ON_DUTY', 'REMOTE'] },
            },
          })
          .catch(() => 0),
      ]);

    const loggedHours30d = Number((((timeLogsAgg as any)?._sum?.durationSeconds || 0) / 3600).toFixed(1));

    return {
      personalSummary: {
        assignedTasks: assignedTotal,
        completedTasks,
        overdueTasks,
        completionRatePct: assignedTotal > 0 ? Math.round((completedTasks / assignedTotal) * 100) : 0,
        loggedHoursLast30Days: loggedHours30d,
        attendancePresentDaysLast30Days: attendanceDays,
      },
      savedReports,
    };
  }
}
