import { isFullAccessRole } from '../../rbac/constants/team-access.constant';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService, UserWorkspaceSecurityContext } from '../../rbac/services/authorization.service';
import {
  DashboardPerspectiveKey,
  resolveDashboardsForContext,
} from '../constants/dashboard-registry.constant';
import {
  computeProjectHealth,
  deduplicateById,
  resolveWorkspaceTimeBoundaries,
} from '../helpers/dashboard-metrics.helper';
import { ActionCenterQueryDto, SnoozeActionItemDto } from '../dto/dashboard.dto';
import { DashboardTelemetryService } from './dashboard-telemetry.service';

export type ActionPriorityCategory =
  | 'CRITICAL'
  | 'HIGH_PRIORITY'
  | 'DUE_TODAY'
  | 'UPCOMING'
  | 'AWAITING_ACTION'
  | 'INFORMATIONAL';

export interface SmartActionItem {
  actionKey: string;
  sourceModule:
    | 'TASKS'
    | 'APPROVALS'
    | 'CHECKLISTS'
    | 'PROJECTS'
    | 'MILESTONES'
    | 'CLIENT_PORTAL'
    | 'HR_LEAVE'
    | 'HR_ATTENDANCE'
    | 'WORKLOAD'
    | 'INVITATIONS'
    | 'AUTOMATIONS'
    | 'WORKSPACE';
  sourceResourceId: string;
  title: string;
  description: string;
  category: ActionPriorityCategory;
  priorityScore: number;
  reason: string;
  reasons: string[];
  deadline: string | null;
  status: string;
  destinationHref: string;
  availableActions: Array<'OPEN' | 'COMPLETE_TASK' | 'CHECK_IN' | 'APPROVE_LEAVE' | 'REJECT_LEAVE' | 'SNOOZE' | 'DISMISS'>;
  workspaceId: string;
  resourceScope: string;
  canDismiss: boolean;
  snoozedUntil?: string | null;
}

@Injectable()
export class SmartActionCenterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly telemetry?: DashboardTelemetryService,
  ) {}

  async getActionCenter(
    userId: string,
    workspaceId: string,
    query: ActionCenterQueryDto = {},
  ) {
    const secCtx = await this.authz.resolveUserSecurityContext(userId, workspaceId);
    const resolved = resolveDashboardsForContext({
      workspaceId: secCtx.workspaceId,
      workspaceType: secCtx.workspaceType,
      isOwner: secCtx.isOwner,
      isExternalClientOnly:
        secCtx.memberType === 'EXTERNAL_CLIENT' ||
        (!secCtx.membershipId && (secCtx.clientAccess || []).length > 0),
      membershipStatus: secCtx.membershipStatus,
      memberType: secCtx.memberType,
      roleKey: secCtx.role?.key || null,
      enabledModules: secCtx.enabledModules,
      memberModuleAccess: secCtx.memberModuleAccess,
      effectivePermissions: secCtx.effectivePermissions,
      permissionScopes: secCtx.permissionScopes,
      departmentIds: secCtx.departmentIds,
      managedDepartmentIds: secCtx.managedDepartmentIds,
      managedTeamScope: secCtx.managedTeamScope,
      projectAccess: secCtx.projectAccess,
      clientAccess: secCtx.clientAccess,
    });

    const perspective = (
      query.perspective ? query.perspective.toUpperCase() : resolved.activeDashboard
    ) as DashboardPerspectiveKey;

    if (!resolved.eligibleDashboards.some((d) => d.key === perspective)) {
      this.telemetry?.recordAuthDenial('ACTION_CENTER_PERSPECTIVE_FORBIDDEN', workspaceId, userId);
      throw new ForbiddenException({
        code: 'DASHBOARD_PERSPECTIVE_FORBIDDEN',
        message: `You are not authorized for Action Center perspective '${perspective}'.`,
      });
    }

    // Validate filter scope explicitly so scoped users cannot probe unauthorized projects/departments
    if (query.departmentId && !secCtx.isOwner && (secCtx.permissionScopes?.['task.read'] || '') !== 'ALL') {
      const allowed = new Set([...secCtx.departmentIds, ...secCtx.managedDepartmentIds]);
      if (!allowed.has(query.departmentId)) {
        this.telemetry?.recordAuthDenial('FILTER_SCOPE_FORBIDDEN', workspaceId, userId);
        throw new ForbiddenException({
          code: 'FILTER_SCOPE_FORBIDDEN',
          message: 'Requested department filter is outside your authorized scope.',
        });
      }
    }
    if (query.projectId && !secCtx.isOwner && (secCtx.permissionScopes?.['project.read'] || '') !== 'ALL') {
      const allowedProj = new Set([
        ...(secCtx.projectAccess || []).map((p) => p.projectId),
        ...(secCtx.clientAccess || []).map((c) => c.projectId),
        ...(secCtx.guestAccess?.scopedProjectIds || []),
      ]);
      if (!allowedProj.has(query.projectId)) {
        this.telemetry?.recordAuthDenial('FILTER_SCOPE_FORBIDDEN', workspaceId, userId);
        throw new ForbiddenException({
          code: 'FILTER_SCOPE_FORBIDDEN',
          message: 'Requested project filter is outside your authorized scope.',
        });
      }
    }

    const boundaries = resolveWorkspaceTimeBoundaries(secCtx.timezone || 'UTC');
    const rawItems = await this.collectPerspectiveItems(userId, secCtx, perspective, query, boundaries);
    const deduped = this.deduplicateAndRank(rawItems);

    const statesMap = await this.loadUserActionStates(userId, workspaceId);
    const includeSnoozed = query.includeSnoozed === '1' || query.includeSnoozed === 'true';
    const nowMs = Date.now();

    const activeItems: SmartActionItem[] = [];
    let snoozedCount = 0;

    for (const item of deduped) {
      const st = statesMap.get(item.actionKey);
      if (st?.state === 'DISMISSED' && item.canDismiss) {
        continue;
      }
      if (st?.state === 'SNOOZED' && st.snoozedUntil) {
        const untilMs = new Date(st.snoozedUntil).getTime();
        if (untilMs > nowMs) {
          snoozedCount++;
          if (!includeSnoozed) continue;
          item.snoozedUntil = new Date(st.snoozedUntil).toISOString();
        }
      }
      if (query.category && item.category !== query.category.toUpperCase()) {
        continue;
      }
      activeItems.push(item);
    }

    const countsByCategory: Record<ActionPriorityCategory, number> = {
      CRITICAL: 0,
      HIGH_PRIORITY: 0,
      DUE_TODAY: 0,
      UPCOMING: 0,
      AWAITING_ACTION: 0,
      INFORMATIONAL: 0,
    };
    for (const it of activeItems) {
      countsByCategory[it.category]++;
    }

    return {
      workspaceId,
      perspective,
      totalCount: activeItems.length,
      snoozedCount,
      countsByCategory,
      items: activeItems.slice(0, 40),
      generatedAt: new Date().toISOString(),
    };
  }

  async snoozeActionItem(
    userId: string,
    workspaceId: string,
    actionKey: string,
    dto: SnoozeActionItemDto,
  ) {
    await this.authz.assertPermission(userId, 'workspace.read', { workspaceId });

    let snoozedUntil: Date;
    if (dto.until) {
      snoozedUntil = new Date(dto.until);
      if (Number.isNaN(snoozedUntil.getTime()) || snoozedUntil.getTime() <= Date.now()) {
        throw new BadRequestException({
          code: 'INVALID_SNOOZE_UNTIL',
          message: 'Snooze until timestamp must be a valid future ISO datetime.',
        });
      }
    } else {
      const mins = Math.min(43200, Math.max(5, Number(dto.minutes || 120)));
      snoozedUntil = new Date(Date.now() + mins * 60_000);
    }

    try {
      if (typeof (this.prisma as any).userActionCenterState?.upsert === 'function') {
        await (this.prisma as any).userActionCenterState.upsert({
          where: { userId_workspaceId_actionKey: { userId, workspaceId, actionKey } },
          create: { userId, workspaceId, actionKey, state: 'SNOOZED', snoozedUntil },
          update: { state: 'SNOOZED', snoozedUntil, dismissedAt: null },
        });
      }
    } catch (err) {
      if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
    }

    if (this.devStore?.isDevModeActive()) {
      this.devStore.actionCenterStates.set(`${userId}:${workspaceId}:${actionKey}`, {
        userId,
        workspaceId,
        actionKey,
        state: 'SNOOZED',
        snoozedUntil: snoozedUntil.toISOString(),
        dismissedAt: null,
      });
    }

    this.telemetry?.recordActionCenterMutation();
    return { success: true, actionKey, state: 'SNOOZED', snoozedUntil: snoozedUntil.toISOString() };
  }

  async dismissActionItem(
    userId: string,
    workspaceId: string,
    actionKey: string,
    categoryHint?: string,
  ) {
    await this.authz.assertPermission(userId, 'workspace.read', { workspaceId });

    if (categoryHint && ['CRITICAL'].includes(categoryHint.toUpperCase())) {
      throw new BadRequestException({
        code: 'ACTION_DISMISS_FORBIDDEN',
        message: 'Critical required items cannot be dismissed — complete or resolve the underlying item, or snooze temporarily.',
      });
    }

    // Also block dismissing core required items by key prefix
    if (actionKey.startsWith('critical:') || actionKey.startsWith('overdue_urgent:')) {
      throw new BadRequestException({
        code: 'ACTION_DISMISS_FORBIDDEN',
        message: 'Critical required items cannot be dismissed permanently.',
      });
    }

    const now = new Date();
    try {
      if (typeof (this.prisma as any).userActionCenterState?.upsert === 'function') {
        await (this.prisma as any).userActionCenterState.upsert({
          where: { userId_workspaceId_actionKey: { userId, workspaceId, actionKey } },
          create: { userId, workspaceId, actionKey, state: 'DISMISSED', dismissedAt: now },
          update: { state: 'DISMISSED', dismissedAt: now, snoozedUntil: null },
        });
      }
    } catch (err) {
      if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
    }

    if (this.devStore?.isDevModeActive()) {
      this.devStore.actionCenterStates.set(`${userId}:${workspaceId}:${actionKey}`, {
        userId,
        workspaceId,
        actionKey,
        state: 'DISMISSED',
        snoozedUntil: null,
        dismissedAt: now.toISOString(),
      });
    }

    this.telemetry?.recordActionCenterMutation();
    return { success: true, actionKey, state: 'DISMISSED', dismissedAt: now.toISOString() };
  }

  async restoreActionStates(userId: string, workspaceId: string, actionKey?: string) {
    await this.authz.assertPermission(userId, 'workspace.read', { workspaceId });

    try {
      if (typeof (this.prisma as any).userActionCenterState?.deleteMany === 'function') {
        await (this.prisma as any).userActionCenterState.deleteMany({
          where: {
            userId,
            workspaceId,
            ...(actionKey ? { actionKey } : {}),
          },
        });
      }
    } catch (err) {
      if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
    }

    if (this.devStore?.isDevModeActive()) {
      const prefix = `${userId}:${workspaceId}:`;
      for (const k of this.devStore.actionCenterStates.keys()) {
        if (actionKey ? k === `${prefix}${actionKey}` : k.startsWith(prefix)) {
          this.devStore.actionCenterStates.delete(k);
        }
      }
    }

    return { success: true };
  }

  private async loadUserActionStates(userId: string, workspaceId: string) {
    const map = new Map<string, any>();
    try {
      if (typeof (this.prisma as any).userActionCenterState?.findMany === 'function') {
        const rows = await (this.prisma as any).userActionCenterState.findMany({
          where: { userId, workspaceId },
        });
        for (const r of rows) map.set(r.actionKey, r);
      }
    } catch (err) {
      if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
    }

    if (this.devStore?.isDevModeActive()) {
      const prefix = `${userId}:${workspaceId}:`;
      for (const [k, v] of this.devStore.actionCenterStates.entries()) {
        if (k.startsWith(prefix) && !map.has(v.actionKey)) {
          map.set(v.actionKey, v);
        }
      }
    }
    return map;
  }

  private deduplicateAndRank(items: SmartActionItem[]): SmartActionItem[] {
    const merged = new Map<string, SmartActionItem>();
    for (const item of items) {
      const existing = merged.get(item.actionKey);
      if (!existing) {
        merged.set(item.actionKey, {
          ...item,
          reasons: item.reasons?.length ? [...item.reasons] : [item.reason],
        });
        continue;
      }

      // Preserve the higher priority signal while collecting secondary explainable reasons
      const combinedReasons = Array.from(
        new Set([...existing.reasons, item.reason, ...(item.reasons || [])]),
      );
      if (item.priorityScore > existing.priorityScore) {
        merged.set(item.actionKey, {
          ...item,
          reasons: combinedReasons,
          availableActions: Array.from(
            new Set([...existing.availableActions, ...item.availableActions]),
          ),
        });
      } else {
        existing.reasons = combinedReasons;
        existing.availableActions = Array.from(
          new Set([...existing.availableActions, ...item.availableActions]),
        );
      }
    }

    return Array.from(merged.values()).sort((a, b) => {
      if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
      if (a.deadline && b.deadline) {
        return new Date(a.deadline).getTime() - new Date(b.deadline).getTime();
      }
      if (a.deadline) return -1;
      if (b.deadline) return 1;
      return a.title.localeCompare(b.title);
    });
  }

  private async collectPerspectiveItems(
    userId: string,
    secCtx: UserWorkspaceSecurityContext,
    perspective: DashboardPerspectiveKey,
    query: ActionCenterQueryDto,
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
  ): Promise<SmartActionItem[]> {
    const wsId = secCtx.workspaceId;
    const modSet = new Set((secCtx.enabledModules || []).map((m) => m.toLowerCase()));
    const permSet = new Set(secCtx.effectivePermissions || []);
    const hasMod = (m: string) => modSet.has(m.toLowerCase()) && secCtx.memberModuleAccess?.[m] !== false;
    const hasPerm = (p: string) => secCtx.isOwner || permSet.has(p);

    const items: SmartActionItem[] = [];
    const now = new Date();
    const nowMs = now.getTime();
    const in48hMs = nowMs + 48 * 3600_000;

    // 1. CLIENT PORTAL PERSPECTIVE
    if (perspective === 'CLIENT_PORTAL') {
      try {
        const clientAccess = secCtx.clientAccess || [];
        const projectIds = query.projectId
          ? clientAccess.map((c) => c.projectId).filter((pid) => pid === query.projectId)
          : clientAccess.map((c) => c.projectId);
        const clientIds = clientAccess.map((c) => c.clientId);

        if (projectIds.length > 0) {
          const [approvals, clientTasks, milestones] = await Promise.all([
            this.prisma.clientApproval.findMany({
              where: {
                projectId: { in: projectIds },
                status: { in: ['AWAITING_CLIENT_APPROVAL', 'CHANGES_REQUESTED'] },
                OR: [{ clientId: null }, ...(clientIds.length ? [{ clientId: { in: clientIds } }] : [])],
              },
              take: 25,
            }),
            this.prisma.task.findMany({
              where: {
                projectId: { in: projectIds },
                deletedAt: null,
                isArchived: false,
                visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
                status: { category: { notIn: ['DONE', 'CANCELLED'] } },
                OR: [{ isClientRequest: true }, { requiresClientApproval: true }],
              },
              select: { id: true, taskKey: true, title: true, dueDate: true, priority: true, projectId: true },
              take: 20,
            }),
            this.prisma.milestone.findMany({
              where: {
                projectId: { in: projectIds },
                visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
                status: { not: 'COMPLETED' },
                targetDate: { lte: new Date(nowMs + 7 * 86400_000) },
              },
              take: 10,
            }),
          ]);

          for (const a of approvals) {
            items.push({
              actionKey: `client_approval:${a.id}`,
              sourceModule: 'CLIENT_PORTAL',
              sourceResourceId: a.id,
              title: a.title || 'Deliverable Review Required',
              description: 'Deliverable submitted for your client approval decision.',
              category: a.status === 'AWAITING_CLIENT_APPROVAL' ? 'AWAITING_ACTION' : 'HIGH_PRIORITY',
              priorityScore: a.status === 'AWAITING_CLIENT_APPROVAL' ? 130 : 100,
              reason: a.status === 'AWAITING_CLIENT_APPROVAL' ? 'Awaiting client sign-off' : 'Revision cycle open',
              reasons: [a.status === 'AWAITING_CLIENT_APPROVAL' ? 'Awaiting client sign-off' : 'Revision cycle open'],
              deadline: null,
              status: a.status,
              destinationHref: '/client-portal?tab=approvals',
              availableActions: ['OPEN', 'SNOOZE'],
              workspaceId: wsId,
              resourceScope: 'CLIENT_PROJECTS',
              canDismiss: false,
            });
          }

          for (const t of clientTasks) {
            const isOverdue = t.dueDate && new Date(t.dueDate).getTime() < nowMs;
            items.push({
              actionKey: `task:${t.id}`,
              sourceModule: 'CLIENT_PORTAL',
              sourceResourceId: t.id,
              title: `${t.taskKey ? `[${t.taskKey}] ` : ''}${t.title}`,
              description: 'Shared deliverable/request item requiring client review or follow-up.',
              category: isOverdue ? 'CRITICAL' : 'AWAITING_ACTION',
              priorityScore: isOverdue ? 145 : 95,
              reason: isOverdue ? 'Shared deliverable past due' : 'Pending client action/feedback',
              reasons: [isOverdue ? 'Shared deliverable past due' : 'Pending client action/feedback'],
              deadline: t.dueDate ? new Date(t.dueDate).toISOString() : null,
              status: t.priority || 'OPEN',
              destinationHref: '/client-portal?tab=deliverables',
              availableActions: ['OPEN', 'SNOOZE'],
              workspaceId: wsId,
              resourceScope: 'CLIENT_PROJECTS',
              canDismiss: !isOverdue,
            });
          }

          for (const m of milestones) {
            items.push({
              actionKey: `milestone:${m.id}`,
              sourceModule: 'MILESTONES',
              sourceResourceId: m.id,
              title: `Milestone: ${m.title}`,
              description: 'Upcoming shared project milestone.',
              category: 'UPCOMING',
              priorityScore: 65,
              reason: 'Shared milestone due within 7 days',
              reasons: ['Shared milestone due within 7 days'],
              deadline: m.targetDate ? new Date(m.targetDate).toISOString() : null,
              status: m.status,
              destinationHref: '/client-portal?tab=milestones',
              availableActions: ['OPEN', 'SNOOZE'],
              workspaceId: wsId,
              resourceScope: 'CLIENT_PROJECTS',
              canDismiss: true,
            });
          }
        }
      } catch (err) {
        if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
      }
      return items;
    }

    // 2. HR ATTENDANCE PERSPECTIVE
    if (perspective === 'HR_ATTENDANCE_OVERVIEW') {
      const hrData = await this.loadHrActionSources(wsId, query.departmentId, boundaries);
      for (const lv of hrData.pendingLeaves) {
        items.push({
          actionKey: `leave:${lv.id}`,
          sourceModule: 'HR_LEAVE',
          sourceResourceId: lv.id,
          title: `Leave Request: ${lv.employee?.fullName || 'Employee'} (${lv.leaveType})`,
          description: `${lv.totalDays || 1} day(s) starting ${new Date(lv.startDate).toLocaleDateString()}`,
          category: 'AWAITING_ACTION',
          priorityScore: 125,
          reason: 'Pending HR leave approval',
          reasons: ['Pending HR leave approval'],
          deadline: lv.startDate ? new Date(lv.startDate).toISOString() : null,
          status: lv.status,
          destinationHref: '/attendance/leave',
          availableActions: hasPerm('leave.approve')
            ? ['OPEN', 'APPROVE_LEAVE', 'REJECT_LEAVE', 'SNOOZE']
            : ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: 'WORKSPACE',
          canDismiss: false,
        });
      }
      for (const exc of hrData.exceptions) {
        items.push({
          actionKey: `att_exception:${exc.employeeId}:${boundaries.todayKey}`,
          sourceModule: 'HR_ATTENDANCE',
          sourceResourceId: exc.employeeId,
          title: `Attendance Exception: ${exc.fullName}`,
          description: exc.detail,
          category: exc.severity === 'CRITICAL' ? 'CRITICAL' : 'AWAITING_ACTION',
          priorityScore: exc.severity === 'CRITICAL' ? 140 : 105,
          reason: exc.reason,
          reasons: [exc.reason],
          deadline: boundaries.endOfTodayUtc.toISOString(),
          status: exc.status,
          destinationHref: '/attendance',
          availableActions: ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: 'WORKSPACE',
          canDismiss: false,
        });
      }
      items.push({
        actionKey: 'config:biometric_device_module_unavailable',
        sourceModule: 'HR_ATTENDANCE',
        sourceResourceId: 'biometric_devices',
        title: 'Biometric Device Hardware Sync Not Configured',
        description: 'Connect an authorized biometric hardware adapter before enabling device polling alerts.',
        category: 'INFORMATIONAL',
        priorityScore: 25,
        reason: 'Hardware registry dependency unavailable',
        reasons: ['Hardware registry dependency unavailable'],
        deadline: null,
        status: 'UNAVAILABLE',
        destinationHref: '/attendance/devices',
        availableActions: ['OPEN', 'DISMISS'],
        workspaceId: wsId,
        resourceScope: 'WORKSPACE',
        canDismiss: true,
      });
      return items;
    }

    // 3. TASK-CENTRIC ITEMS (Scoped cleanly per perspective!)
    const tasks = await this.loadScopedTasksForActionCenter(userId, secCtx, perspective, query);
    const canComplete = secCtx.isOwner || secCtx.workspaceType === 'PERSONAL' || hasPerm('task.update');

    for (const t of tasks) {
      const cat = (t.status?.category || '').toUpperCase();
      if (cat === 'DONE' || cat === 'CANCELLED') continue;

      const prio = (t.priority || 'NONE').toUpperCase();
      const appr = (t.approvalStatus || '').toUpperCase();
      const dueMs = t.dueDate ? new Date(t.dueDate).getTime() : null;
      const isOverdue = Boolean(dueMs && dueMs < nowMs);
      const isDueToday = Boolean(
        dueMs &&
          dueMs >= boundaries.startOfTodayUtc.getTime() &&
          dueMs <= boundaries.endOfTodayUtc.getTime(),
      );
      const isUpcoming = Boolean(dueMs && dueMs > boundaries.endOfTodayUtc.getTime() && dueMs <= in48hMs);
      const isReturned = ['CHANGES_REQUESTED', 'REJECTED'].includes(appr);
      const needsProof = Boolean(t.requiresCompletionProof && !t.completionProofSubmittedAt);
      const isUnassigned = (t.assignments || []).length === 0 && !t.primaryAssigneeId;

      if (isReturned) {
        items.push({
          actionKey: `task:${t.id}`,
          sourceModule: 'TASKS',
          sourceResourceId: t.id,
          title: `${t.taskKey ? `[${t.taskKey}] ` : ''}${t.title}`,
          description: t.project?.name ? `Project: ${t.project.name}` : 'Returned submission requires revision',
          category: 'CRITICAL',
          priorityScore: 175,
          reason: 'Corrections requested / returned submission',
          reasons: ['Corrections requested / returned submission'],
          deadline: t.dueDate ? new Date(t.dueDate).toISOString() : null,
          status: appr,
          destinationHref: `/tasks/${t.id}`,
          availableActions: canComplete ? ['OPEN', 'COMPLETE_TASK', 'SNOOZE'] : ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: perspective,
          canDismiss: false,
        });
      }

      if (isOverdue) {
        const overdueDays = Math.max(1, Math.floor((nowMs - (dueMs || nowMs)) / 86400_000));
        const prioBoost = prio === 'URGENT' ? 40 : prio === 'HIGH' ? 20 : 0;
        items.push({
          actionKey: `task:${t.id}`,
          sourceModule: 'TASKS',
          sourceResourceId: t.id,
          title: `${t.taskKey ? `[${t.taskKey}] ` : ''}${t.title}`,
          description: t.project?.name ? `Project: ${t.project.name}` : 'Workspace task past deadline',
          category: 'CRITICAL',
          priorityScore: 150 + prioBoost + Math.min(overdueDays * 3, 25),
          reason: `Overdue by ${overdueDays} day${overdueDays === 1 ? '' : 's'}${prio !== 'NONE' ? ` · ${prio} priority` : ''}`,
          reasons: [`Overdue deadline`],
          deadline: t.dueDate ? new Date(t.dueDate).toISOString() : null,
          status: t.status?.name || 'Overdue',
          destinationHref: `/tasks/${t.id}`,
          availableActions: canComplete ? ['OPEN', 'COMPLETE_TASK', 'SNOOZE'] : ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: perspective,
          canDismiss: false,
        });
      } else if (isDueToday) {
        items.push({
          actionKey: `task:${t.id}`,
          sourceModule: 'TASKS',
          sourceResourceId: t.id,
          title: `${t.taskKey ? `[${t.taskKey}] ` : ''}${t.title}`,
          description: t.project?.name ? `Project: ${t.project.name}` : 'Due before end of today',
          category: 'DUE_TODAY',
          priorityScore: prio === 'URGENT' ? 115 : prio === 'HIGH' ? 98 : 88,
          reason: `Due today${prio !== 'NONE' ? ` · ${prio} priority` : ''}`,
          reasons: ['Due today'],
          deadline: t.dueDate ? new Date(t.dueDate).toISOString() : null,
          status: t.status?.name || 'Due Today',
          destinationHref: `/tasks/${t.id}`,
          availableActions: canComplete ? ['OPEN', 'COMPLETE_TASK', 'SNOOZE'] : ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: perspective,
          canDismiss: false,
        });
      } else if (['URGENT', 'HIGH'].includes(prio)) {
        items.push({
          actionKey: `task:${t.id}`,
          sourceModule: 'TASKS',
          sourceResourceId: t.id,
          title: `${t.taskKey ? `[${t.taskKey}] ` : ''}${t.title}`,
          description: t.project?.name ? `Project: ${t.project.name}` : 'High-priority open work',
          category: 'HIGH_PRIORITY',
          priorityScore: prio === 'URGENT' ? 96 : 82,
          reason: `${prio} priority task in progress`,
          reasons: [`${prio} priority`],
          deadline: t.dueDate ? new Date(t.dueDate).toISOString() : null,
          status: t.status?.name || prio,
          destinationHref: `/tasks/${t.id}`,
          availableActions: canComplete ? ['OPEN', 'COMPLETE_TASK', 'SNOOZE'] : ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: perspective,
          canDismiss: true,
        });
      } else if (isUpcoming) {
        items.push({
          actionKey: `task:${t.id}`,
          sourceModule: 'TASKS',
          sourceResourceId: t.id,
          title: `${t.taskKey ? `[${t.taskKey}] ` : ''}${t.title}`,
          description: 'Deadline within the next 48 hours.',
          category: 'UPCOMING',
          priorityScore: 58,
          reason: 'Upcoming deadline (< 48h)',
          reasons: ['Upcoming deadline'],
          deadline: t.dueDate ? new Date(t.dueDate).toISOString() : null,
          status: t.status?.name || 'Open',
          destinationHref: `/tasks/${t.id}`,
          availableActions: canComplete ? ['OPEN', 'COMPLETE_TASK', 'SNOOZE'] : ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: perspective,
          canDismiss: true,
        });
      }

      if (needsProof && (perspective === 'MY_WORK' || perspective === 'PERSONAL_OVERVIEW')) {
        items.push({
          actionKey: `task:${t.id}`,
          sourceModule: 'CHECKLISTS',
          sourceResourceId: t.id,
          title: `${t.taskKey ? `[${t.taskKey}] ` : ''}${t.title}`,
          description: 'Required completion proof is not yet uploaded.',
          category: 'AWAITING_ACTION',
          priorityScore: 78,
          reason: 'Missing required completion proof',
          reasons: ['Missing completion proof'],
          deadline: t.dueDate ? new Date(t.dueDate).toISOString() : null,
          status: 'PROOF_REQUIRED',
          destinationHref: `/tasks/${t.id}`,
          availableActions: ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: perspective,
          canDismiss: false,
        });
      }

      if (
        isUnassigned &&
        ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW'].includes(
          perspective,
        )
      ) {
        items.push({
          actionKey: `task:${t.id}`,
          sourceModule: 'TASKS',
          sourceResourceId: t.id,
          title: `${t.taskKey ? `[${t.taskKey}] ` : ''}${t.title}`,
          description: 'Task has no owner or assignee allocated.',
          category: 'AWAITING_ACTION',
          priorityScore: 76,
          reason: 'Unassigned task needing allocation',
          reasons: ['Unassigned task'],
          deadline: t.dueDate ? new Date(t.dueDate).toISOString() : null,
          status: 'UNASSIGNED',
          destinationHref: `/tasks/${t.id}`,
          availableActions: ['OPEN', 'SNOOZE', 'DISMISS'],
          workspaceId: wsId,
          resourceScope: perspective,
          canDismiss: true,
        });
      }
    }

    // 4. INTERNAL APPROVALS & PROOF SUBMISSIONS (Managers, Dept Heads, PMs, Owners, Admins)
    if (
      hasMod('approvals') &&
      hasPerm('approval.read') &&
      ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'PROJECT_MANAGER_OVERVIEW'].includes(
        perspective,
      )
    ) {
      const apprRows = await this.loadPendingApprovalsForActionCenter(secCtx, query);
      for (const a of apprRows) {
        const ageHours = Math.round((nowMs - new Date(a.requestedAt || now).getTime()) / 3600_000);
        const isEscalated = ageHours >= 24 || a.priority === 'URGENT';
        items.push({
          actionKey: `approval:${a.id}`,
          sourceModule: 'APPROVALS',
          sourceResourceId: a.id,
          title: `Approval: ${a.title || a.task?.title || a.entityType || 'Submission'}`,
          description: `Pending review for ${ageHours}h`,
          category: isEscalated ? 'CRITICAL' : 'AWAITING_ACTION',
          priorityScore: isEscalated ? 145 : 122,
          reason: ageHours >= 24 ? `Escalated approval pending ${ageHours}h` : 'Pending approval decision',
          reasons: ['Approval awaiting review'],
          deadline: a.dueAt ? new Date(a.dueAt).toISOString() : null,
          status: a.status,
          destinationHref: '/approvals',
          availableActions: ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: perspective,
          canDismiss: false,
        });
      }
    }

    // 5. PROJECT DELAYS & UPCOMING MILESTONES (PM, Owner, Admin)
    if (
      hasMod('projects') &&
      ['PROJECT_MANAGER_OVERVIEW', 'OWNER_OVERVIEW', 'ADMIN_OVERVIEW'].includes(perspective)
    ) {
      const projData = await this.loadProjectsAndMilestonesForActionCenter(secCtx, query, nowMs);
      for (const p of projData.delayedProjects) {
        items.push({
          actionKey: `project:${p.id}`,
          sourceModule: 'PROJECTS',
          sourceResourceId: p.id,
          title: `Project ${p.health === 'DELAYED' ? 'Delayed' : 'At Risk'}: ${p.name}`,
          description: `${p.overdueTasks} overdue task(s) · ${p.progress}% progress`,
          category: p.health === 'DELAYED' ? 'CRITICAL' : 'HIGH_PRIORITY',
          priorityScore: p.health === 'DELAYED' ? 148 : 94,
          reason: p.health === 'DELAYED' ? 'Project passed due deadline' : 'Overdue deliverables impacting schedule',
          reasons: [p.health === 'DELAYED' ? 'Project delayed' : 'Project at risk'],
          deadline: p.dueDate ? new Date(p.dueDate).toISOString() : null,
          status: p.health,
          destinationHref: `/projects/${p.id}`,
          availableActions: ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: perspective,
          canDismiss: false,
        });
      }
      for (const m of projData.milestones) {
        items.push({
          actionKey: `milestone:${m.id}`,
          sourceModule: 'MILESTONES',
          sourceResourceId: m.id,
          title: `Milestone Due: ${m.title}`,
          description: 'Scheduled project milestone target approaching.',
          category: 'UPCOMING',
          priorityScore: 68,
          reason: 'Milestone target within 7 days',
          reasons: ['Milestone approaching'],
          deadline: m.targetDate ? new Date(m.targetDate).toISOString() : null,
          status: m.status,
          destinationHref: m.projectId ? `/projects/${m.projectId}` : '/projects',
          availableActions: ['OPEN', 'SNOOZE', 'DISMISS'],
          workspaceId: wsId,
          resourceScope: perspective,
          canDismiss: true,
        });
      }
    }

    // 6. OWNER & ADMIN GOVERNANCE (Pending Invites & Automation Failures)
    if (['OWNER_OVERVIEW', 'ADMIN_OVERVIEW'].includes(perspective)) {
      const gov = await this.loadGovernanceSignals(wsId, boundaries);
      if (gov.pendingInvites > 0) {
        items.push({
          actionKey: `invitations:pending:${wsId}`,
          sourceModule: 'INVITATIONS',
          sourceResourceId: wsId,
          title: `${gov.pendingInvites} Pending Member Invitation${gov.pendingInvites === 1 ? '' : 's'}`,
          description: 'Workspace invitations awaiting acceptance or resend.',
          category: 'INFORMATIONAL',
          priorityScore: 40,
          reason: 'Pending workspace invitations',
          reasons: ['Pending invitations'],
          deadline: null,
          status: 'PENDING',
          destinationHref: '/people',
          availableActions: ['OPEN', 'DISMISS'],
          workspaceId: wsId,
          resourceScope: 'WORKSPACE',
          canDismiss: true,
        });
      }
      if (gov.failedAutomations > 0) {
        items.push({
          actionKey: `automations:failed:${wsId}`,
          sourceModule: 'AUTOMATIONS',
          sourceResourceId: wsId,
          title: `${gov.failedAutomations} Recent Automation Failure${gov.failedAutomations === 1 ? '' : 's'}`,
          description: 'Workflow rules encountered execution errors this week.',
          category: 'CRITICAL',
          priorityScore: 155,
          reason: 'Failed workflow automation runs',
          reasons: ['Automation failure'],
          deadline: null,
          status: 'FAILED',
          destinationHref: '/automations',
          availableActions: ['OPEN', 'SNOOZE'],
          workspaceId: wsId,
          resourceScope: 'WORKSPACE',
          canDismiss: false,
        });
      }
    }

    // 7. PERSONAL ATTENDANCE REMINDER FOR MY_WORK WHEN SHIFT IS ACTIVE AND UN-PUNCHED
    if (
      perspective === 'MY_WORK' &&
      secCtx.employeeId &&
      hasMod('attendance') &&
      hasPerm('attendance.create')
    ) {
      const checkedInToday = await this.hasCheckedInToday(wsId, userId, boundaries);
      if (!checkedInToday) {
        items.push({
          actionKey: `att_self_checkin:${boundaries.todayKey}`,
          sourceModule: 'HR_ATTENDANCE',
          sourceResourceId: wsId,
          title: 'Daily Check-In Pending',
          description: 'You have not recorded your daily attendance check-in yet.',
          category: 'DUE_TODAY',
          priorityScore: 86,
          reason: 'Daily attendance check-in pending',
          reasons: ['Attendance check-in pending'],
          deadline: boundaries.endOfTodayUtc.toISOString(),
          status: 'NOT_CHECKED_IN',
          destinationHref: '/attendance',
          availableActions: ['CHECK_IN', 'OPEN', 'SNOOZE', 'DISMISS'],
          workspaceId: wsId,
          resourceScope: 'OWN',
          canDismiss: true,
        });
      }
    }

    return items;
  }

  private async loadScopedTasksForActionCenter(
    userId: string,
    secCtx: UserWorkspaceSecurityContext,
    perspective: DashboardPerspectiveKey,
    query: ActionCenterQueryDto,
  ) {
    const wsId = secCtx.workspaceId;
    const isPersonalOrMyWork = ['PERSONAL_OVERVIEW', 'MY_WORK'].includes(perspective);
    const isTeamOrDept = ['MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW'].includes(perspective);

    try {
      const where: any = {
        workspaceId: wsId,
        deletedAt: null,
        isArchived: false,
        status: { category: { notIn: ['DONE', 'CANCELLED'] } },
        ...(query.projectId ? { projectId: query.projectId } : {}),
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      };

      if (isPersonalOrMyWork) {
        where.OR = [
          { assignments: { some: { userId } } },
          { primaryAssigneeId: userId },
          ...(secCtx.workspaceType === 'PERSONAL' ? [{ ownerId: userId }] : []),
        ];
      } else if (isTeamOrDept) {
        const scopedUsers = Array.from(new Set([userId, ...(secCtx.managedTeamScope || [])]));
        const deptIds = query.departmentId
          ? [query.departmentId]
          : secCtx.managedDepartmentIds.length > 0
            ? secCtx.managedDepartmentIds
            : secCtx.departmentIds;
        where.OR = [
          { assignments: { some: { userId: { in: scopedUsers } } } },
          { primaryAssigneeId: { in: scopedUsers } },
          ...(deptIds.length > 0 ? [{ departmentId: { in: deptIds } }] : []),
        ];
      } else if (perspective === 'PROJECT_MANAGER_OVERVIEW' && !secCtx.isOwner) {
        const pmProjectIds = (secCtx.projectAccess || [])
          .filter((p) => ['OWNER', 'MANAGER', 'PROJECT_MANAGER'].includes((p.role || '').toUpperCase()))
          .map((p) => p.projectId);
        if (pmProjectIds.length === 0) return [];
        where.projectId = query.projectId || { in: pmProjectIds };
      }

      return await this.prisma.task.findMany({
        where,
        include: {
          status: { select: { id: true, name: true, category: true } },
          project: { select: { id: true, name: true } },
          assignments: { select: { userId: true } },
        },
        take: 150,
      });
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        return Array.from(this.devStore.tasks.values()).filter((t) => {
          if (t.workspaceId !== wsId || t.deletedAt || t.isArchived) return false;
          if (query.projectId && t.projectId !== query.projectId) return false;
          if (query.departmentId && t.departmentId !== query.departmentId) return false;
          if (isPersonalOrMyWork) {
            return (
              t.ownerId === userId ||
              t.primaryAssigneeId === userId ||
              (t.assignments || []).some((a: any) => a.userId === userId)
            );
          }
          return true;
        });
      }
      throw err;
    }
  }

  private async loadPendingApprovalsForActionCenter(
    secCtx: UserWorkspaceSecurityContext,
    query: ActionCenterQueryDto,
  ) {
    try {
      return await this.prisma.approvalRequest.findMany({
        where: {
          workspaceId: secCtx.workspaceId,
          module: { not: 'IDEA' },
          status: { in: ['PENDING', 'IN_REVIEW'] },
          // An action is only an action for the people it waits for
          stages: { some: { status: 'ACTIVE', approvers: { some: { userId: secCtx.userId, status: 'PENDING' } } } },
          ...(query.projectId ? { projectId: query.projectId } : {}),
          ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        },
        include: { task: { select: { id: true, title: true } } },
        orderBy: { requestedAt: 'asc' },
        take: 25,
      });
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        return Array.from(this.devStore.approvals.values()).filter(
          (a) => a.workspaceId === secCtx.workspaceId && ['PENDING', 'IN_REVIEW'].includes(a.status),
        );
      }
      return [];
    }
  }

  private async loadProjectsAndMilestonesForActionCenter(
    secCtx: UserWorkspaceSecurityContext,
    query: ActionCenterQueryDto,
    nowMs: number,
  ) {
    const delayedProjects: any[] = [];
    let milestones: any[] = [];
    try {
      const projects = await this.prisma.project.findMany({
        where: {
          workspaceId: secCtx.workspaceId,
          deletedAt: null,
          status: { notIn: ['ARCHIVED', 'COMPLETED'] },
          ...(query.projectId ? { id: query.projectId } : {}),
          ...(secCtx.isOwner || isFullAccessRole(secCtx.role?.key)
            ? {}
            : { AND: [{ id: { in: (secCtx.projectAccess || []).map((p) => p.projectId) } }] }),
        },
        take: 30,
      });
      const projIds = projects.map((p) => p.id);
      const tasks =
        projIds.length > 0
          ? await this.prisma.task.findMany({
            where: { projectId: { in: projIds }, deletedAt: null, isArchived: false },
            select: { projectId: true, dueDate: true, status: { select: { category: true } } },
          })
          : [];
      for (const p of projects) {
        const pt = tasks.filter((t) => t.projectId === p.id);
        const overdueTasks = pt.filter(
          (t) => !['DONE', 'CANCELLED'].includes(t.status?.category || '') && t.dueDate && new Date(t.dueDate).getTime() < nowMs,
        ).length;
        const health = computeProjectHealth(p, { overdueTasks, totalTasks: pt.length });
        if (health === 'DELAYED' || health === 'AT_RISK') {
          delayedProjects.push({ ...p, overdueTasks, health });
        }
      }
      if (projIds.length > 0) {
        milestones = await this.prisma.milestone.findMany({
          where: {
            projectId: { in: projIds },
            status: { not: 'COMPLETED' },
            targetDate: { lte: new Date(nowMs + 7 * 86400_000) },
          },
          orderBy: { targetDate: 'asc' },
          take: 15,
        });
      }
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const projects = this.devStore.getWorkspaceProjects(secCtx.workspaceId);
        for (const p of projects) {
          const health = computeProjectHealth(p, { overdueTasks: 0, totalTasks: p.taskCount || 0 });
          if (health === 'DELAYED' || health === 'AT_RISK') {
            delayedProjects.push({ ...p, overdueTasks: 0, health });
          }
        }
      }
    }
    return { delayedProjects, milestones };
  }

  private async loadHrActionSources(
    wsId: string,
    departmentId: string | undefined,
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
  ) {
    const exceptions: Array<{
      employeeId: string;
      fullName: string;
      detail: string;
      reason: string;
      severity: 'CRITICAL' | 'WARNING';
      status: string;
    }> = [];
    let pendingLeaves: any[] = [];
    try {
      const [leaves, records] = await Promise.all([
        this.prisma.leaveRequest.findMany({
          where: { workspaceId: wsId, status: 'PENDING' },
          include: { employee: { select: { id: true, fullName: true } } },
          take: 20,
        }),
        this.prisma.attendanceRecord.findMany({
          where: {
            workspaceId: wsId,
            date: { gte: boundaries.startOfTodayUtc, lte: boundaries.endOfTodayUtc },
            status: { in: ['LATE', 'ABSENT'] },
          },
          include: { employee: { select: { id: true, fullName: true } } },
          take: 20,
        }),
      ]);
      pendingLeaves = leaves;
      for (const r of records) {
        exceptions.push({
          employeeId: r.employeeId,
          fullName: r.employee?.fullName || 'Employee',
          detail: r.status === 'LATE' ? 'Late arrival flagged today' : 'Marked absent for shift',
          reason: r.status === 'LATE' ? 'Late check-in' : 'Shift absence',
          severity: r.status === 'ABSENT' ? 'CRITICAL' : 'WARNING',
          status: r.status,
        });
      }
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        pendingLeaves = Array.from(this.devStore.leaveRequests.values()).filter(
          (l) => l.workspaceId === wsId && l.status === 'PENDING',
        );
      }
    }
    return { pendingLeaves, exceptions };
  }

  private async loadGovernanceSignals(
    wsId: string,
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
  ) {
    try {
      const [pendingInvites, failedAutomations] = await Promise.all([
        this.prisma.invitation.count({ where: { workspaceId: wsId, status: 'PENDING' } }),
        this.prisma.automationExecution.count({
          where: {
            workspaceId: wsId,
            status: 'FAILED',
            createdAt: { gte: boundaries.startOfWeekUtc },
          },
        }),
      ]);
      return { pendingInvites, failedAutomations };
    } catch {
      const pendingInvites = this.devStore
        ? Array.from(this.devStore.invitations.values()).filter(
            (i) => i.workspaceId === wsId && i.status === 'PENDING',
          ).length
        : 0;
      return { pendingInvites, failedAutomations: 0 };
    }
  }

  private async hasCheckedInToday(
    wsId: string,
    userId: string,
    boundaries: ReturnType<typeof resolveWorkspaceTimeBoundaries>,
  ): Promise<boolean> {
    try {
      const rec = await this.prisma.attendanceRecord.findFirst({
        where: {
          workspaceId: wsId,
          userId,
          date: { gte: boundaries.startOfTodayUtc, lte: boundaries.endOfTodayUtc },
        },
        select: { checkInAt: true },
      });
      return Boolean(rec?.checkInAt);
    } catch {
      if (this.devStore?.isDevModeActive()) {
        return Boolean(
          this.devStore.attendanceRecords.get(`${wsId}:${userId}:${boundaries.todayKey}`)?.checkInAt,
        );
      }
      return false;
    }
  }
}
