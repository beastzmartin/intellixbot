import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  HRMS_ROLE_PRESETS,
  computeDocumentExpiryStatus,
  defaultDocumentPermissions,
  defaultFieldPermissions,
} from '../constants/hrms.constants';
import { UpdateHrmsSettingsDto } from '../dto/hrms.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';

@Injectable()
export class HrmsSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
  ) {}

  /** Returns live HRMS Dashboard KPIs, headcount breakdown, probation/expiry alerts, and seat utilization. */
  async getDashboard(actorId: string, workspaceId: string) {
    const { state, scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_VIEW, {
      allowSelfServiceWhenRestricted: true,
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    const empWhere: Prisma.EmployeeWhereInput = {
      workspaceId,
      deletedAt: null,
      ...(visibleIds !== null ? { id: { in: visibleIds } } : {}),
    };

    const now = new Date();
    const in30Days = new Date(now.getTime() + 30 * 86_400_000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000);

    const [employees, departments, branches, documents, recentAudit, unlinkedMembersCount, onLeaveTodayCount, pendingLeaveRequestsCount, pendingWorkforceRequestsCount, activePoliciesCount] = await Promise.all([
      this.prisma.employee.findMany({
        where: empWhere,
        select: {
          id: true,
          employeeCode: true,
          fullName: true,
          designation: true,
          status: true,
          employmentType: true,
          userId: true,
          joiningDate: true,
          probationEndDate: true,
          archivedAt: true,
          departmentId: true,
          department: { select: { id: true, name: true, color: true } },
          branch: { select: { id: true, name: true } },
        },
      }),
      this.prisma.department.count({ where: { workspaceId, deletedAt: null, status: 'ACTIVE' } }),
      this.prisma.hrmsBranch.count({ where: { workspaceId, deletedAt: null, status: 'ACTIVE' } }),
      this.prisma.hrmsEmployeeDocument.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          status: { notIn: ['ARCHIVED', 'SUPERSEDED'] },
          ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}),
        },
        select: {
          id: true,
          title: true,
          category: true,
          expiryDate: true,
          reminderDaysBefore: true,
          status: true,
          requiresAcknowledgment: true,
          acknowledgedAt: true,
          employee: { select: { id: true, employeeCode: true, fullName: true } },
        },
      }),
      this.prisma.hrmsAuditLog.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
      }),
      this.prisma.workspaceMembership.count({
        where: {
          workspaceId,
          status: 'ACTIVE',
          memberType: { notIn: ['GUEST', 'EXTERNAL_CLIENT'] },
          employee: null,
        },
      }),
      this.prisma.leaveRequest.count({
        where: {
          workspaceId,
          status: 'APPROVED',
          startDate: { lte: now },
          endDate: { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) },
        },
      }),
      this.prisma.leaveRequest.count({ where: { workspaceId, status: 'PENDING' } }),
      this.prisma.hrmsWorkforceRequest.count({ where: { workspaceId, status: 'PENDING' } }),
      this.prisma.hrmsWorkforcePolicy.count({ where: { workspaceId, status: 'ACTIVE' } }),
    ]);

    const nonArchived = employees.filter((e) => !e.archivedAt);
    const statusCounts: Record<string, number> = {};
    const typeCounts: Record<string, number> = {};
    const deptCounts = new Map<string, { id: string; name: string; color: string | null; count: number }>();

    for (const e of nonArchived) {
      statusCounts[e.status] = (statusCounts[e.status] || 0) + 1;
      typeCounts[e.employmentType] = (typeCounts[e.employmentType] || 0) + 1;
      const deptKey = e.department?.id || 'unassigned';
      const existing = deptCounts.get(deptKey) || {
        id: deptKey,
        name: e.department?.name || 'Unassigned',
        color: e.department?.color || null,
        count: 0,
      };
      existing.count++;
      deptCounts.set(deptKey, existing);
    }

    const recentJoiners = nonArchived
      .filter((e) => e.joiningDate && e.joiningDate >= thirtyDaysAgo)
      .sort((a, b) => (b.joiningDate?.getTime() || 0) - (a.joiningDate?.getTime() || 0))
      .slice(0, 6);

    const probationEndingSoon = nonArchived
      .filter((e) => e.status === 'PROBATION' && e.probationEndDate && e.probationEndDate <= in30Days)
      .sort((a, b) => (a.probationEndDate?.getTime() || 0) - (b.probationEndDate?.getTime() || 0))
      .slice(0, 8);

    const expiringDocuments = documents
      .map((d) => ({
        ...d,
        computedStatus: computeDocumentExpiryStatus(d.expiryDate, d.reminderDaysBefore, d.status, now),
        daysUntilExpiry: d.expiryDate ? Math.ceil((d.expiryDate.getTime() - now.getTime()) / 86_400_000) : null,
      }))
      .filter((d) => d.computedStatus === 'EXPIRED' || d.computedStatus === 'EXPIRING_SOON')
      .sort((a, b) => (a.daysUntilExpiry ?? 9999) - (b.daysUntilExpiry ?? 9999))
      .slice(0, 8);

    const pendingAcknowledgmentsCount = documents.filter((d) => d.requiresAcknowledgment && !d.acknowledgedAt).length;

    return {
      subscription: state,
      summary: {
        totalHeadcount: nonArchived.length,
        activeCount: statusCounts.ACTIVE || 0,
        probationCount: statusCounts.PROBATION || 0,
        internshipCount: statusCounts.INTERNSHIP || 0,
        contractualCount: statusCounts.CONTRACTUAL || 0,
        archivedCount: employees.length - nonArchived.length,
        withLoginAccount: nonArchived.filter((e) => Boolean(e.userId)).length,
        withoutLoginAccount: nonArchived.filter((e) => !e.userId).length,
        unlinkedWorkspaceMembers: unlinkedMembersCount,
        departmentsCount: departments,
        branchesCount: branches,
        expiringDocumentsCount: expiringDocuments.length,
        pendingAcknowledgmentsCount,
        onLeaveTodayCount,
        pendingLeaveRequestsCount,
        pendingWorkforceRequestsCount,
        activePoliciesCount,
      },
      statusBreakdown: Object.entries(statusCounts).map(([status, count]) => ({ status, count })),
      employmentTypeBreakdown: Object.entries(typeCounts).map(([type, count]) => ({ type, count })),
      departmentBreakdown: [...deptCounts.values()].sort((a, b) => b.count - a.count),
      recentJoiners,
      probationEndingSoon,
      expiringDocuments,
      recentAudit,
    };
  }

  /** Returns workspace HR settings, configurable HR role presets, and live workspace HR roles. */
  async getSettings(actorId: string, workspaceId: string) {
    const { state } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_VIEW, {
      allowSelfServiceWhenRestricted: true,
    });

    const [row, roles, customForms, policyExceptions] = await Promise.all([
      this.prisma.hrmsWorkspaceSettings.findUnique({ where: { workspaceId } }),
      this.prisma.role.findMany({
        where: {
          scope: 'WORKSPACE',
          OR: [{ workspaceId: null, isSystemRole: true }, { workspaceId }],
        },
        select: { id: true, key: true, name: true, description: true, isSystemRole: true },
        orderBy: [{ isSystemRole: 'desc' }, { name: 'asc' }],
      }),
      this.prisma.hrmsCustomForm
        ?.findMany({ where: { workspaceId }, orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }] })
        .catch(() => []) ?? Promise.resolve([]),
      this.prisma.hrmsPolicyException
        ?.findMany({
          where: { workspaceId },
          include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
          orderBy: [{ status: 'asc' }, { effectiveFrom: 'desc' }],
        })
        .catch(() => []) ?? Promise.resolve([]),
    ]);

    return {
      subscription: state,
      settings: {
        employeeCodePrefix: row?.employeeCodePrefix || 'EMP-',
        employeeCodePadding: row?.employeeCodePadding ?? 4,
        defaultProbationDays: row?.defaultProbationDays ?? 90,
        documentExpiryReminderDays: (row?.documentExpiryReminderDays as number[] | null) || [30, 14, 7],
        requireAcknowledgmentContracts: row?.requireAcknowledgmentContracts ?? true,
        autoLinkMembersByContact: row?.autoLinkMembersByContact ?? true,
        careersPortalEnabled: row?.careersPortalEnabled ?? false,
        employeeRetentionMonths: row?.employeeRetentionMonths ?? 84,
        fieldPermissions: (row?.fieldPermissions as Record<string, unknown> | null) || defaultFieldPermissions(),
        documentPermissions: (row?.documentPermissions as Record<string, unknown> | null) || defaultDocumentPermissions(),
        workspaceFeatureToggles: (row?.workspaceFeatureToggles as Record<string, boolean> | null) || {
          selfServiceProfileEdit: true,
          leave: true,
          shifts: true,
          policies: true,
          payroll: true,
          expenses: true,
          payslips: true,
          recruitment: true,
          onboarding: true,
          performance: true,
          learning: true,
          assets: true,
          helpdesk: true,
          offboarding: true,
          analytics: true,
          automation: true,
        },
        numberingFormats: (row?.numberingFormats as Record<string, unknown> | null) || {
          employeePrefix: row?.employeeCodePrefix || 'EMP-',
          requisitionPrefix: 'REQ-',
          offerPrefix: 'OFR-',
          expensePrefix: 'EXP-',
          payslipPrefix: 'PS-',
          helpdeskPrefix: 'HRD-',
          grievancePrefix: 'GRV-',
          offboardingPrefix: 'OFF-',
          correctionPrefix: 'COR-',
          transferPrefix: 'TRF-',
        },
        notificationPreferences: (row?.notificationPreferences as Record<string, unknown> | null) || {
          probationReminderDays: [14, 7, 1],
          documentExpiryReminderDays: (row?.documentExpiryReminderDays as number[] | null) || [30, 14, 7],
          celebrationBirthdaysEnabled: true,
          celebrationAnniversariesEnabled: true,
          approvalReminderHours: 48,
          onboardingOverdueReminders: true,
          performanceDeadlineReminders: true,
          recurringTrainingReminders: true,
          assetReturnReminders: true,
          policyAckReminders: true,
          channels: ['IN_APP', 'EMAIL'],
        },
        approvalWorkflowConfig: (row?.approvalWorkflowConfig as Record<string, unknown> | null) || {
          leaveRequireApproval: true,
          profileCorrectionRequireHrApproval: true,
          teamTransferRequireHrApproval: true,
          probationRequireApproval: true,
          requisitionRequireApproval: true,
          expenseRequireManagerApproval: true,
        },
        retentionAndExportPolicy: (row?.retentionAndExportPolicy as Record<string, unknown> | null) || {
          employeeRetentionMonths: row?.employeeRetentionMonths ?? 84,
          auditRetentionMonths: 84,
          maskConfidentialByDefault: true,
          allowNonAdminDirectoryExport: false,
          requireReasonOnConfidentialReveal: false,
          suppressSmallCohortSalaryStatsBelow: 3,
        },
      },
      rolePresets: HRMS_ROLE_PRESETS,
      workspaceRoles: roles,
      customForms,
      policyExceptions,
    };
  }

  async updateSettings(actorId: string, workspaceId: string, dto: UpdateHrmsSettingsDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_SETTINGS_MANAGE, {
      write: true,
    });

    await this.prisma.hrmsWorkspaceSettings.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        employeeCodePrefix: dto.employeeCodePrefix?.trim() || 'EMP-',
        employeeCodePadding: dto.employeeCodePadding ?? 4,
        defaultProbationDays: dto.defaultProbationDays ?? 90,
        documentExpiryReminderDays: (dto.documentExpiryReminderDays ?? [30, 14, 7]) as Prisma.InputJsonValue,
        requireAcknowledgmentContracts: dto.requireAcknowledgmentContracts ?? true,
        autoLinkMembersByContact: dto.autoLinkMembersByContact ?? true,
        fieldPermissions: (dto.fieldPermissions ?? defaultFieldPermissions()) as Prisma.InputJsonValue,
        documentPermissions: (dto.documentPermissions ?? defaultDocumentPermissions()) as Prisma.InputJsonValue,
        careersPortalEnabled: dto.careersPortalEnabled ?? false,
        employeeRetentionMonths: dto.employeeRetentionMonths ?? 84,
        ...(dto.workspaceFeatureToggles !== undefined
          ? { workspaceFeatureToggles: dto.workspaceFeatureToggles as Prisma.InputJsonValue }
          : {}),
        ...(dto.numberingFormats !== undefined ? { numberingFormats: dto.numberingFormats as Prisma.InputJsonValue } : {}),
        ...(dto.notificationPreferences !== undefined
          ? { notificationPreferences: dto.notificationPreferences as Prisma.InputJsonValue }
          : {}),
        ...(dto.approvalWorkflowConfig !== undefined
          ? { approvalWorkflowConfig: dto.approvalWorkflowConfig as Prisma.InputJsonValue }
          : {}),
        ...(dto.retentionAndExportPolicy !== undefined
          ? { retentionAndExportPolicy: dto.retentionAndExportPolicy as Prisma.InputJsonValue }
          : {}),
        updatedById: actorId,
      },
      update: {
        ...(dto.employeeCodePrefix !== undefined ? { employeeCodePrefix: dto.employeeCodePrefix.trim() || 'EMP-' } : {}),
        ...(dto.employeeCodePadding !== undefined ? { employeeCodePadding: dto.employeeCodePadding } : {}),
        ...(dto.defaultProbationDays !== undefined ? { defaultProbationDays: dto.defaultProbationDays } : {}),
        ...(dto.documentExpiryReminderDays !== undefined
          ? { documentExpiryReminderDays: dto.documentExpiryReminderDays as Prisma.InputJsonValue }
          : {}),
        ...(dto.requireAcknowledgmentContracts !== undefined
          ? { requireAcknowledgmentContracts: dto.requireAcknowledgmentContracts }
          : {}),
        ...(dto.autoLinkMembersByContact !== undefined ? { autoLinkMembersByContact: dto.autoLinkMembersByContact } : {}),
        ...(dto.fieldPermissions !== undefined ? { fieldPermissions: dto.fieldPermissions as Prisma.InputJsonValue } : {}),
        ...(dto.documentPermissions !== undefined
          ? { documentPermissions: dto.documentPermissions as Prisma.InputJsonValue }
          : {}),
        ...(dto.careersPortalEnabled !== undefined ? { careersPortalEnabled: dto.careersPortalEnabled } : {}),
        ...(dto.employeeRetentionMonths !== undefined ? { employeeRetentionMonths: dto.employeeRetentionMonths } : {}),
        ...(dto.workspaceFeatureToggles !== undefined
          ? { workspaceFeatureToggles: dto.workspaceFeatureToggles as Prisma.InputJsonValue }
          : {}),
        ...(dto.numberingFormats !== undefined ? { numberingFormats: dto.numberingFormats as Prisma.InputJsonValue } : {}),
        ...(dto.notificationPreferences !== undefined
          ? { notificationPreferences: dto.notificationPreferences as Prisma.InputJsonValue }
          : {}),
        ...(dto.approvalWorkflowConfig !== undefined
          ? { approvalWorkflowConfig: dto.approvalWorkflowConfig as Prisma.InputJsonValue }
          : {}),
        ...(dto.retentionAndExportPolicy !== undefined
          ? { retentionAndExportPolicy: dto.retentionAndExportPolicy as Prisma.InputJsonValue }
          : {}),
        updatedById: actorId,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'SETTINGS',
      action: 'HR_SETTINGS_UPDATED',
      resourceType: 'hrms_settings',
      resourceId: workspaceId,
      summary: 'Updated workspace HRMS settings & field/document permission policies',
      metadata: { updatedKeys: Object.keys(dto) },
    });

    return this.getSettings(actorId, workspaceId);
  }
}
