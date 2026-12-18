import { isLocalRuntime } from '../../../config/runtime-mode';
import { Injectable, Logger, NotFoundException, ForbiddenException, Optional, Inject } from '@nestjs/common';
import { maskFieldActivity } from '../../custom-fields/custom-field-visibility';
import { sanitizeCsvCell } from '../../hrms/constants/hrms.constants';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { OutboxService } from '../../events/services/outbox.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import {
  isTaskEligibleForReadScope,
  resolveEffectivePermissionScope,
  resolveTaskReadContext,
} from '../../tasks/services/task-read-policy.helper';
import {
  ActivityCategory,
  ActivityDatePreset,
  ActivityQueryDto,
  ActivitySource,
  ExportActivityDto,
} from '../dto/activity-query.dto';
import { v4 as uuidv4 } from 'uuid';

export interface ActivityActor {
  id: string;
  displayName: string;
  email?: string;
  phoneNumber?: string;
  avatarUrl?: string | null;
}

export interface ActivityFeedItem {
  id: string;
  workspaceId: string;
  actor: ActivityActor;
  activityType: string;
  category: ActivityCategory;
  title: string;
  description: string;
  entityType: 'task' | 'project' | 'department' | 'client' | 'approval' | 'automation' | 'setting' | 'comment';
  entityId: string;
  entityTitle?: string;
  projectId?: string;
  projectName?: string;
  taskId?: string;
  taskTitle?: string;
  taskKey?: string;
  departmentId?: string;
  departmentName?: string;
  clientId?: string;
  clientName?: string;
  fieldChanged?: string | null;
  previousValue?: string | null;
  newValue?: string | null;
  activitySource: ActivitySource;
  visibility: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
  attachments?: Array<{ name: string; url?: string; type?: string; size?: number }>;
  proof?: {
    type?: string;
    url?: string;
    notes?: string;
    status?: string;
  };
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface ActivityDetailResponse {
  activity: ActivityFeedItem;
  relatedActivities: ActivityFeedItem[];
  automationRun?: {
    automationId: string;
    automationName: string;
    trigger: string;
    status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
    executedAt: string;
    details?: string;
  } | null;
}

@Injectable()
export class ActivityFeedService {
  private readonly logger = new Logger(ActivityFeedService.name);

  // In-memory ring buffer for dev fallback and fast real-time access
  private static devActivities: ActivityFeedItem[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly projectAccess?: ProjectAccessService,
  ) {
    if (ActivityFeedService.devActivities.length === 0) {
      this.seedDevActivities();
    }
  }

  /**
   * Helper to categorize activityTypes into standard ActivityCategory
   */
  public mapCategory(activityType: string): ActivityCategory {
    const type = activityType.toLowerCase();

    if (type.includes('comment')) return ActivityCategory.COMMENTS;
    if (type.includes('proof')) return ActivityCategory.PROOF;
    if (type.includes('checklist')) return ActivityCategory.CHECKLISTS;
    if (type.includes('approval')) return ActivityCategory.APPROVALS;
    if (type.includes('attachment') || type.includes('file')) return ActivityCategory.ATTACHMENTS;
    if (type.includes('reminder')) return ActivityCategory.REMINDERS;
    if (type.includes('due_date') || type.includes('deadline')) return ActivityCategory.DUE_DATE;
    if (type.includes('time') || type.includes('timer')) return ActivityCategory.TIME_TRACKING;
    if (type.includes('automation')) return ActivityCategory.AUTOMATIONS;
    if (type.includes('client')) return ActivityCategory.CLIENTS;
    if (type.includes('department')) return ActivityCategory.DEPARTMENTS;
    if (type.includes('setting')) return ActivityCategory.SETTINGS;
    if (type.includes('archived') || type.includes('deleted') || type.includes('trash')) return ActivityCategory.ARCHIVED;
    if (type.includes('assignee') || type.includes('assigned')) return ActivityCategory.ASSIGNED;
    if (type.includes('completed') || type.includes('closed') || type.includes('reopened')) return ActivityCategory.COMPLETED;
    if (type.startsWith('project.') || type.includes('project')) return ActivityCategory.PROJECTS;
    if (type.includes('priority')) return ActivityCategory.PRIORITY;
    if (type.includes('status')) return ActivityCategory.STATUS;
    if (type.includes('created') || type.includes('duplicated')) return ActivityCategory.CREATED;

    return ActivityCategory.CREATED;
  }

  /**
   * Map quick tabs to active categories
   */
  private matchQuickTab(item: ActivityFeedItem, quickTab?: string): boolean {
    if (!quickTab || quickTab === 'ALL') return true;
    switch (quickTab) {
      case 'CREATED':
        return item.category === ActivityCategory.CREATED || item.activityType.includes('created');
      case 'STATUS':
        return item.category === ActivityCategory.STATUS || item.activityType.includes('status');
      case 'COMMENTS':
        return item.category === ActivityCategory.COMMENTS;
      case 'COMPLETED':
        return item.category === ActivityCategory.COMPLETED;
      case 'ASSIGNED':
        return item.category === ActivityCategory.ASSIGNED;
      case 'PRIORITY':
        return item.category === ActivityCategory.PRIORITY;
      case 'AUTOMATIONS':
        return item.category === ActivityCategory.AUTOMATIONS;
      default:
        return item.category === quickTab;
    }
  }

  /**
   * Filter item by date preset
   */
  private matchDateRange(
    itemDate: Date,
    preset?: string,
    dateFrom?: string,
    dateTo?: string,
  ): boolean {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);
    const sevenDaysAgo = new Date(startOfToday.getTime() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(startOfToday.getTime() - 30 * 24 * 60 * 60 * 1000);

    if (preset === ActivityDatePreset.TODAY) {
      return itemDate >= startOfToday;
    }
    if (preset === ActivityDatePreset.YESTERDAY) {
      return itemDate >= startOfYesterday && itemDate < startOfToday;
    }
    if (preset === ActivityDatePreset.LAST_7_DAYS) {
      return itemDate >= sevenDaysAgo;
    }
    if (preset === ActivityDatePreset.LAST_30_DAYS) {
      return itemDate >= thirtyDaysAgo;
    }
    if (preset === ActivityDatePreset.CUSTOM || dateFrom || dateTo) {
      if (dateFrom && itemDate < new Date(dateFrom)) return false;
      if (dateTo && itemDate > new Date(dateTo)) return false;
      return true;
    }

    return true;
  }

  /**
   * Record a new activity event across modules
   */
  async recordActivity(params: {
    workspaceId: string;
    actor: ActivityActor;
    activityType: string;
    category?: ActivityCategory;
    title: string;
    description: string;
    entityType: 'task' | 'project' | 'department' | 'client' | 'approval' | 'automation' | 'setting' | 'comment';
    entityId: string;
    entityTitle?: string;
    projectId?: string;
    projectName?: string;
    taskId?: string;
    taskTitle?: string;
    taskKey?: string;
    departmentId?: string;
    departmentName?: string;
    clientId?: string;
    clientName?: string;
    fieldChanged?: string | null;
    previousValue?: string | null;
    newValue?: string | null;
    activitySource?: ActivitySource;
    visibility?: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
    attachments?: Array<{ name: string; url?: string; type?: string; size?: number }>;
    proof?: { type?: string; url?: string; notes?: string; status?: string };
    metadata?: Record<string, any>;
    createdAt?: string;
  }): Promise<ActivityFeedItem> {
    const category = params.category || this.mapCategory(params.activityType);
    const activitySource = params.activitySource || ActivitySource.WEB;
    const visibility = params.visibility || 'INTERNAL_ONLY';
    const createdAt = params.createdAt || new Date().toISOString();

    const activityItem: ActivityFeedItem = {
      id: `act_${uuidv4().replace(/-/g, '').substring(0, 16)}`,
      workspaceId: params.workspaceId,
      actor: params.actor,
      activityType: params.activityType,
      category,
      title: params.title,
      description: params.description,
      entityType: params.entityType,
      entityId: params.entityId,
      entityTitle: params.entityTitle,
      projectId: params.projectId,
      projectName: params.projectName,
      taskId: params.taskId,
      taskTitle: params.taskTitle,
      taskKey: params.taskKey,
      departmentId: params.departmentId,
      departmentName: params.departmentName,
      clientId: params.clientId,
      clientName: params.clientName,
      fieldChanged: params.fieldChanged || null,
      previousValue: params.previousValue || null,
      newValue: params.newValue || null,
      activitySource,
      visibility,
      attachments: params.attachments,
      proof: params.proof,
      metadata: params.metadata,
      createdAt,
    };

    // Prepend to in-memory store (keeping max 1000 items)
    ActivityFeedService.devActivities.unshift(activityItem);
    if (ActivityFeedService.devActivities.length > 1000) {
      ActivityFeedService.devActivities.pop();
    }

    // Attempt to persist to database if Prisma is operational
    try {
      if (params.entityType === 'task' && params.taskId) {
        await this.prisma.taskActivity.create({
          data: {
            workspaceId: params.workspaceId,
            taskId: params.taskId,
            actorId: params.actor.id,
            activityType: params.activityType,
            changedField: params.fieldChanged || null,
            previousValue: params.previousValue || null,
            newValue: params.newValue || null,
            metadata: params.metadata ? JSON.stringify(params.metadata) : null,
          },
        });
      } else if (params.entityType === 'project' && params.projectId) {
        await this.prisma.projectActivity.create({
          data: {
            workspaceId: params.workspaceId,
            projectId: params.projectId,
            actorId: params.actor.id,
            activityType: params.activityType,
            entityType: 'project',
            entityId: params.entityId,
            fieldChanged: params.fieldChanged || null,
            previousValue: params.previousValue || null,
            newValue: params.newValue || null,
            visibility,
            metadata: params.metadata ? JSON.stringify(params.metadata) : null,
          },
        });
      }
    } catch (err: any) {
      this.logger.debug(`Database activity logging skipped in dev-fallback mode: ${err.message}`);
    }

    // Broadcast domain event to workspace channel for realtime WebSockets
    if (this.outbox) {
      try {
        await this.outbox.recordEvent({
          eventType: 'activity.created',
          resourceType: params.entityType,
          resourceId: params.entityId,
          resourceVersion: 1,
          workspaceId: params.workspaceId,
          actorId: params.actor.id,
          data: activityItem,
        });
      } catch (err: any) {
        this.logger.debug(`Realtime outbox recording failed: ${err.message}`);
      }
    }

    return activityItem;
  }

  private buildDevStoreActivityItems(workspaceId: string): ActivityFeedItem[] {
    if (!this.devStore) return [];
    const items: ActivityFeedItem[] = [];
    for (const [taskId, acts] of this.devStore.taskActivities.entries()) {
      const task = this.devStore.tasks.get(taskId);
      if (task && task.workspaceId !== workspaceId) continue;
      for (const ta of acts || []) {
        if (ta.workspaceId && ta.workspaceId !== workspaceId) continue;
        const actor = this.devStore.findUserSummary(ta.actorId);
        const proj = task?.projectId ? this.devStore.projects.get(task.projectId) : null;
        items.push({
          id: ta.id,
          workspaceId,
          actor: {
            id: ta.actorId,
            displayName: actor?.displayName || 'Workspace Member',
            phoneNumber: actor?.phoneNumber || undefined,
            avatarUrl: actor?.avatarUrl || null,
          },
          activityType: ta.activityType,
          category: this.mapCategory(ta.activityType),
          title: `${actor?.displayName || 'Member'} ${String(ta.activityType || '').replace('task.', '').replace(/\./g, ' ')}`,
          description: ta.newValue
            ? `Updated to "${ta.newValue}"`
            : `Updated task ${task?.title || ''}`,
          entityType: 'task',
          entityId: taskId,
          entityTitle: task?.title,
          taskId,
          taskTitle: task?.title,
          taskKey: task?.taskKey,
          projectId: task?.projectId || undefined,
          projectName: proj?.name,
          fieldChanged: ta.changedField || null,
          previousValue: ta.previousValue || null,
          newValue: ta.newValue || null,
          activitySource: ActivitySource.WEB,
          visibility: 'INTERNAL_ONLY',
          createdAt: new Date(ta.createdAt || Date.now()).toISOString(),
        });
      }
    }
    return items;
  }

  private async filterAuthorizedActivityItems<T extends ActivityFeedItem & { _task?: any }>(
    userId: string,
    workspaceId: string,
    isClientOnly: boolean,
    items: T[],
  ): Promise<T[]> {
    if (items.length === 0) return [];

    if (isClientOnly) {
      const clientLinks = await (this.prisma as any).projectClient
        ?.findMany?.({
          where: {
            workspaceId,
            userId,
            status: 'ACTIVE',
            client: { status: 'ACTIVE', deletedAt: null },
            project: { deletedAt: null, status: { not: 'ARCHIVED' }, clientPortalEnabled: true },
          },
          select: { projectId: true, clientId: true },
        })
        ?.catch?.(() => []) ?? [];
      const allowedProj = new Set(clientLinks.map((c: any) => c.projectId));
      const clientIds = new Set(clientLinks.map((c: any) => c.clientId));
      return items.filter((item) => {
        if (!item.projectId || !allowedProj.has(item.projectId)) return false;
        if (item.visibility === 'CLIENT_VISIBLE') return true;
        if (item.visibility === 'SELECTED_CLIENTS') {
          return Boolean(item.clientId && clientIds.has(item.clientId));
        }
        return false;
      });
    }

    const [taskCtx, canSettings, canClients, deptViewScope] = await Promise.all([
      resolveTaskReadContext(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        workspaceId,
      ),
      this.authz.can(userId, PermissionKey.SETTINGS_READ, { workspaceId }).catch(() => false),
      this.authz.can(userId, PermissionKey.CLIENT_READ, { workspaceId }).catch(() => false),
      resolveEffectivePermissionScope(this.authz, userId, PermissionKey.DEPARTMENT_VIEW, workspaceId),
    ]);

    return items.filter((item) => {
      if (item.workspaceId !== workspaceId) return false;

      // Enforce task + project isolation cleanly whenever the activity touches a task or project
      if (item.taskId || item.entityType === 'task' || item.entityType === 'comment') {
        const taskObj =
          item._task ||
          (item.taskId && this.devStore?.isDevModeActive() ? this.devStore.tasks.get(item.taskId) : null);
        if (taskObj) {
          return isTaskEligibleForReadScope({
            task: taskObj,
            userId,
            readScope: taskCtx.readScope,
            myDeptSet: taskCtx.myDeptSet,
            teamReportUserSet: taskCtx.teamReportUserSet,
            accessibleProjectSet: taskCtx.accessibleProjectSet,
            inheritedHiddenTaskSet: taskCtx.inheritedHiddenTaskSet,
          });
        }
        // If no task record could be hydrated (e.g. deleted task or unmapped dev item), still enforce project & scope
        if (item.projectId && taskCtx.accessibleProjectSet && !taskCtx.accessibleProjectSet.has(item.projectId)) {
          return false;
        }
        if (taskCtx.readScope === PermissionScope.NO_ACCESS) return false;
        if (
          taskCtx.readScope === PermissionScope.OWN ||
          taskCtx.readScope === PermissionScope.ASSIGNED ||
          taskCtx.readScope === PermissionScope.DEPARTMENT ||
          taskCtx.readScope === PermissionScope.TEAM
        ) {
          if (item.actor?.id === userId) return true;
          if (taskCtx.readScope === PermissionScope.TEAM && item.actor?.id && taskCtx.teamReportUserSet.has(item.actor.id)) {
            return true;
          }
          if (
            (taskCtx.readScope === PermissionScope.DEPARTMENT || taskCtx.readScope === PermissionScope.TEAM) &&
            item.departmentId &&
            taskCtx.myDeptSet.has(item.departmentId)
          ) {
            return true;
          }
          return false;
        }
        return true;
      }

      if (item.projectId) {
        if (taskCtx.accessibleProjectSet && !taskCtx.accessibleProjectSet.has(item.projectId)) {
          return false;
        }
      }

      if (item.entityType === 'setting') return canSettings;
      if (item.entityType === 'client') return canClients;
      // Automations were removed (DEC-273); older entries stay hidden
      if (item.entityType === 'automation') return false;
      if (item.entityType === 'department') {
        if (deptViewScope === PermissionScope.NO_ACCESS || deptViewScope === PermissionScope.OWN || deptViewScope === PermissionScope.ASSIGNED) {
          return false;
        }
        if (
          (deptViewScope === PermissionScope.DEPARTMENT || deptViewScope === PermissionScope.TEAM) &&
          item.departmentId
        ) {
          return taskCtx.myDeptSet.has(item.departmentId);
        }
      }
      return true;
    });
  }

  /**
   * Get workspace activity feed with filtering, dynamic counts, and pagination
   */
  async getWorkspaceActivity(
    userId: string,
    workspaceId: string,
    query: ActivityQueryDto,
  ): Promise<{
    items: ActivityFeedItem[];
    total: number;
    hasMore: boolean;
    categoryCounts: Record<string, number>;
  }> {
    // 1. Verify access
    const { isClientOnly } = await this.assertWorkspaceAccess(userId, workspaceId);

    // 2. Fetch items (DB or dev-fallback)
    let rawItems: Array<ActivityFeedItem & { _task?: any }> = [];
    const devItemsFromStore =
      this.devStore?.isDevModeActive() && this.devStore.isDevEntityId(workspaceId)
        ? this.buildDevStoreActivityItems(workspaceId)
        : [];
    try {
      if (devItemsFromStore.length > 0 && this.devStore?.isDevModeActive()) {
        rawItems = [...devItemsFromStore, ...ActivityFeedService.devActivities].filter(
          (item, index, arr) =>
            item.workspaceId === workspaceId && arr.findIndex((x) => x.id === item.id) === index,
        );
      } else {
        const taskRows = await this.prisma.taskActivity.findMany({
          where: { workspaceId },
          include: {
            actor: { select: { id: true, displayName: true, phoneNumber: true } },
            task: {
              select: {
                id: true,
                taskKey: true,
                title: true,
                projectId: true,
                parentTaskId: true,
                createdBy: true,
                ownerId: true,
                departmentId: true,
                deletedAt: true,
                assignments: { select: { userId: true } },
                watchers: { select: { userId: true } },
                departments: { select: { departmentId: true } },
                parentTask: {
                  select: {
                    id: true,
                    projectId: true,
                    createdBy: true,
                    ownerId: true,
                    departmentId: true,
                    assignments: { select: { userId: true } },
                    watchers: { select: { userId: true } },
                    departments: { select: { departmentId: true } },
                  },
                },
                project: { select: { id: true, name: true } },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 400,
        });

        const dbTaskActivities = await maskFieldActivity(this.prisma, userId, workspaceId, taskRows);

        const dbProjectActivities = await this.prisma.projectActivity.findMany({
          where: { workspaceId },
          include: {
            actor: { select: { id: true, displayName: true, avatarUrl: true } },
            project: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 400,
        });

        // Normalize into ActivityFeedItem
        const normalizedTasks: Array<ActivityFeedItem & { _task?: any }> = dbTaskActivities.map((ta) => {
          const cat = this.mapCategory(ta.activityType);
          return {
            id: ta.id,
            workspaceId: ta.workspaceId,
            actor: {
              id: ta.actor.id,
              displayName: ta.actor.displayName || 'Team Member',
              phoneNumber: ta.actor.phoneNumber || undefined,
            },
            activityType: ta.activityType,
            category: cat,
            title: `${ta.actor.displayName || 'Member'} ${ta.activityType.replace('task.', '').replace(/\./g, ' ')}`,
            description: ta.newValue ? `Changed to "${ta.newValue}"` : `Updated task ${ta.task?.title || ''}`,
            entityType: 'task',
            entityId: ta.taskId,
            entityTitle: ta.task?.title,
            taskId: ta.taskId,
            taskTitle: ta.task?.title,
            taskKey: ta.task?.taskKey,
            projectId: ta.task?.projectId || undefined,
            projectName: ta.task?.project?.name,
            departmentId: ta.task?.departmentId || undefined,
            fieldChanged: ta.changedField,
            previousValue: ta.previousValue,
            newValue: ta.newValue,
            activitySource: ActivitySource.WEB,
            visibility: 'INTERNAL_ONLY',
            createdAt: ta.createdAt.toISOString(),
            _task: ta.task,
          };
        });

        const normalizedProjects: Array<ActivityFeedItem & { _task?: any }> = dbProjectActivities.map((pa) => {
          const cat = this.mapCategory(pa.activityType);
          return {
            id: pa.id,
            workspaceId: pa.workspaceId,
            actor: {
              id: pa.actor.id,
              displayName: pa.actor.displayName || 'Project Lead',
              avatarUrl: pa.actor.avatarUrl,
            },
            activityType: pa.activityType,
            category: cat,
            title: `${pa.actor.displayName || 'Member'} ${pa.activityType.replace(/\./g, ' ')}`,
            description: pa.newValue ? `Updated to "${pa.newValue}"` : `Project activity in ${pa.project?.name || ''}`,
            entityType: 'project',
            entityId: pa.projectId,
            entityTitle: pa.project?.name,
            projectId: pa.projectId,
            projectName: pa.project?.name,
            fieldChanged: pa.fieldChanged,
            previousValue: pa.previousValue,
            newValue: pa.newValue,
            activitySource: ActivitySource.WEB,
            visibility: (pa.visibility as any) || 'INTERNAL_ONLY',
            createdAt: pa.createdAt.toISOString(),
          };
        });

        rawItems = [...normalizedTasks, ...normalizedProjects]
          .filter((item, index, self) => index === self.findIndex((t) => t.id === item.id))
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err) && this.devStore?.isDevModeActive()) {
        rawItems = [...devItemsFromStore, ...ActivityFeedService.devActivities]
          .filter((item, index, self) => index === self.findIndex((t) => t.id === item.id))
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      } else {
        throw err;
      }
    }

    // Authorize BEFORE computing categoryCounts, totals, exports, or pagination
    const authorized = await this.filterAuthorizedActivityItems(
      userId,
      workspaceId,
      isClientOnly,
      rawItems,
    );
    const allItems: ActivityFeedItem[] = authorized.map(({ _task, ...clean }) => clean);

    // 3. Compute Category Counts before category filters
    const categoryCounts: Record<string, number> = {
      ALL: 0,
      CREATED: 0,
      STATUS: 0,
      COMMENTS: 0,
      COMPLETED: 0,
      ASSIGNED: 0,
      PRIORITY: 0,
      AUTOMATIONS: 0,
      PROJECTS: 0,
      DEPARTMENTS: 0,
      CHECKLISTS: 0,
      APPROVALS: 0,
      PROOF: 0,
      ATTACHMENTS: 0,
      REMINDERS: 0,
      DUE_DATE: 0,
      TIME_TRACKING: 0,
      CLIENTS: 0,
      ARCHIVED: 0,
      SETTINGS: 0,
    };

    // Calculate baseline counts matching other filters (search, date, project, etc.)
    for (const item of allItems) {
      if (item.workspaceId !== workspaceId) continue;

      // Check date
      if (!this.matchDateRange(new Date(item.createdAt), query.datePreset, query.dateFrom, query.dateTo)) {
        continue;
      }
      // Check search
      if (query.search) {
        const q = query.search.toLowerCase();
        const matches =
          item.title.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.actor.displayName.toLowerCase().includes(q) ||
          (item.taskTitle && item.taskTitle.toLowerCase().includes(q)) ||
          (item.projectName && item.projectName.toLowerCase().includes(q));
        if (!matches) continue;
      }
      // Check entity filters
      if (query.projectId && item.projectId !== query.projectId) continue;
      if (query.taskId && item.taskId !== query.taskId) continue;
      if (query.actorId && item.actor.id !== query.actorId) continue;
      if (query.departmentId && item.departmentId !== query.departmentId) continue;
      if (query.clientId && item.clientId !== query.clientId) continue;
      if (query.source && item.activitySource !== query.source) continue;

      categoryCounts.ALL++;
      if (categoryCounts[item.category] !== undefined) {
        categoryCounts[item.category]++;
      }
    }

    // 4. Apply Category / QuickTab Filter
    let filtered = allItems.filter((item) => {
      if (item.workspaceId !== workspaceId) return false;
      if (isClientOnly && item.visibility === 'INTERNAL_ONLY') return false;

      // Quick tab
      if (query.quickTab && !this.matchQuickTab(item, query.quickTab)) return false;

      // Advanced Category
      if (query.category && query.category !== 'ALL' && item.category !== query.category) {
        return false;
      }

      // Date Range
      if (!this.matchDateRange(new Date(item.createdAt), query.datePreset, query.dateFrom, query.dateTo)) {
        return false;
      }

      // Search Query
      if (query.search) {
        const q = query.search.toLowerCase();
        const matches =
          item.title.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.actor.displayName.toLowerCase().includes(q) ||
          (item.taskTitle && item.taskTitle.toLowerCase().includes(q)) ||
          (item.projectName && item.projectName.toLowerCase().includes(q)) ||
          (item.fieldChanged && item.fieldChanged.toLowerCase().includes(q));
        if (!matches) return false;
      }

      // Target filters
      if (query.actorId && item.actor.id !== query.actorId) return false;
      if (query.projectId && item.projectId !== query.projectId) return false;
      if (query.taskId && item.taskId !== query.taskId) return false;
      if (query.departmentId && item.departmentId !== query.departmentId) return false;
      if (query.clientId && item.clientId !== query.clientId) return false;
      if (query.source && item.activitySource !== query.source) return false;

      return true;
    });

    const total = filtered.length;
    const offset = query.offset || 0;
    const limit = query.limit || 30;
    const paginatedItems = filtered.slice(offset, offset + limit);

    return {
      items: paginatedItems,
      total,
      hasMore: offset + limit < total,
      categoryCounts,
    };
  }

  /**
   * Get dynamic category counts alone
   */
  async getCategoryCounts(
    userId: string,
    workspaceId: string,
    query: Partial<ActivityQueryDto> = {},
  ): Promise<Record<string, number>> {
    const res = await this.getWorkspaceActivity(userId, workspaceId, {
      ...query,
      limit: 1,
      offset: 0,
    });
    return res.categoryCounts;
  }

  /**
   * Get single activity detail drawer payload with deep context and related activities
   */
  async getActivityDetails(
    userId: string,
    workspaceId: string,
    activityId: string,
  ): Promise<ActivityDetailResponse> {
    const { isClientOnly } = await this.assertWorkspaceAccess(userId, workspaceId);

    // Query authoritative feed items (DB + dev fallback when applicable) through the exact same access filter.
    const { items } = await this.getWorkspaceActivity(userId, workspaceId, {
      limit: 500,
      offset: 0,
    });
    let activity = items.find((a) => a.id === activityId);

    // If not within recent 400 window, inspect direct DB record by ID and enforce exact same authorization
    if (!activity && !(this.devStore?.isDevModeActive() && this.devStore.isDevEntityId(workspaceId))) {
      const [ta, pa] = await Promise.all([
        this.prisma.taskActivity
          .findFirst({
            where: { id: activityId, workspaceId },
            include: {
              actor: { select: { id: true, displayName: true, phoneNumber: true } },
              task: {
                select: {
                  id: true,
                  taskKey: true,
                  title: true,
                  projectId: true,
                  parentTaskId: true,
                  createdBy: true,
                  ownerId: true,
                  departmentId: true,
                  deletedAt: true,
                  assignments: { select: { userId: true } },
                  watchers: { select: { userId: true } },
                  departments: { select: { departmentId: true } },
                  parentTask: {
                    select: {
                      id: true,
                      projectId: true,
                      createdBy: true,
                      ownerId: true,
                      departmentId: true,
                      assignments: { select: { userId: true } },
                      watchers: { select: { userId: true } },
                      departments: { select: { departmentId: true } },
                    },
                  },
                  project: { select: { id: true, name: true } },
                },
              },
            },
          })
          .catch(() => null),
        this.prisma.projectActivity
          .findFirst({
            where: { id: activityId, workspaceId },
            include: {
              actor: { select: { id: true, displayName: true, avatarUrl: true } },
              project: { select: { id: true, name: true } },
            },
          })
          .catch(() => null),
      ]);

      let candidate: (ActivityFeedItem & { _task?: any }) | null = null;
      if (ta) {
        const [masked] = await maskFieldActivity(this.prisma, userId, workspaceId, [ta]);
        candidate = {
          id: masked.id,
          workspaceId: masked.workspaceId,
          actor: {
            id: masked.actor.id,
            displayName: masked.actor.displayName || 'Team Member',
            phoneNumber: masked.actor.phoneNumber || undefined,
          },
          activityType: masked.activityType,
          category: this.mapCategory(masked.activityType),
          title: `${masked.actor.displayName || 'Member'} ${masked.activityType.replace('task.', '').replace(/\./g, ' ')}`,
          description: masked.newValue ? `Changed to "${masked.newValue}"` : `Updated task ${masked.task?.title || ''}`,
          entityType: 'task',
          entityId: masked.taskId,
          entityTitle: masked.task?.title,
          taskId: masked.taskId,
          taskTitle: masked.task?.title,
          taskKey: masked.task?.taskKey,
          projectId: masked.task?.projectId || undefined,
          projectName: masked.task?.project?.name,
          departmentId: masked.task?.departmentId || undefined,
          fieldChanged: masked.changedField,
          previousValue: masked.previousValue,
          newValue: masked.newValue,
          activitySource: ActivitySource.WEB,
          visibility: 'INTERNAL_ONLY',
          createdAt: masked.createdAt.toISOString(),
          _task: masked.task,
        };
      } else if (pa) {
        candidate = {
          id: pa.id,
          workspaceId: pa.workspaceId,
          actor: {
            id: pa.actor.id,
            displayName: pa.actor.displayName || 'Project Lead',
            avatarUrl: pa.actor.avatarUrl,
          },
          activityType: pa.activityType,
          category: this.mapCategory(pa.activityType),
          title: `${pa.actor.displayName || 'Member'} ${pa.activityType.replace(/\./g, ' ')}`,
          description: pa.newValue ? `Updated to "${pa.newValue}"` : `Project activity in ${pa.project?.name || ''}`,
          entityType: 'project',
          entityId: pa.projectId,
          entityTitle: pa.project?.name,
          projectId: pa.projectId,
          projectName: pa.project?.name,
          fieldChanged: pa.fieldChanged,
          previousValue: pa.previousValue,
          newValue: pa.newValue,
          activitySource: ActivitySource.WEB,
          visibility: (pa.visibility as any) || 'INTERNAL_ONLY',
          createdAt: pa.createdAt.toISOString(),
        };
      }

      if (candidate) {
        const authorized = await this.filterAuthorizedActivityItems(userId, workspaceId, isClientOnly, [candidate]);
        if (authorized.length === 0) {
          throw new ForbiddenException({
            code: 'ACTIVITY_ACCESS_DENIED',
            message: 'You do not have permission to view this activity record.',
          });
        }
        const { _task, ...clean } = authorized[0];
        activity = clean;
      }
    }

    if (!activity) {
      throw new NotFoundException({
        code: 'ACTIVITY_NOT_FOUND',
        message: 'Activity record not found.',
      });
    }

    const relatedActivities = items
      .filter(
        (a) =>
          a.id !== activity!.id &&
          ((activity!.taskId && a.taskId === activity!.taskId) ||
            (activity!.projectId && a.projectId === activity!.projectId)),
      )
      .slice(0, 5);

    // Mock automation details if generated by automation
    let automationRun = null;
    if (activity.activitySource === ActivitySource.AUTOMATION || activity.category === ActivityCategory.AUTOMATIONS) {
      automationRun = {
        automationId: activity.metadata?.automationId || 'auto_rule_status_trigger_01',
        automationName: activity.metadata?.ruleName || 'Auto-close subtasks when main task completes',
        trigger: 'EVENT_TASK_STATUS_CHANGED',
        status: 'SUCCESS' as const,
        executedAt: activity.createdAt,
        details: 'Triggered automatically based on workspace rules engine.',
      };
    }

    // Sanitize any sensitive credentials
    const sanitizedActivity = this.sanitizeActivity(activity);

    return {
      activity: sanitizedActivity,
      relatedActivities: relatedActivities.map((r) => this.sanitizeActivity(r)),
      automationRun,
    };
  }

  /**
   * Export activity history in CSV or JSON format
   */
  async exportActivity(
    userId: string,
    workspaceId: string,
    query: ExportActivityDto,
  ): Promise<{ data: string; contentType: string; filename: string }> {
    // PHX-008: reading the feed and taking a copy of it away are two rights. The activity history is part of the
    // workspace audit trail, whose export permission applies. Clients have none.
    await this.authz.assertPermission(userId, PermissionKey.AUDIT_EXPORT, { workspaceId });

    // Same rows as the feed: project, task and employee visibility are applied by getWorkspaceActivity.
    const { items: feedItems } = await this.getWorkspaceActivity(userId, workspaceId, {
      ...query,
      limit: 1000,
      offset: 0,
    });

    // PHX-008: contact details (actor email / phone) are not part of any export audience. No separate
    // contact-data entitlement exists in the permission registry yet, so the conservative policy is to
    // redact them for every export.
    const items: ActivityFeedItem[] = feedItems.map((item) => ({
      ...item,
      actor: { ...item.actor, email: undefined, phoneNumber: undefined },
    }));

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

    if (query.format === 'json') {
      return {
        data: JSON.stringify(items, null, 2),
        contentType: 'application/json',
        filename: `workspace-activity-${timestamp}.json`,
      };
    }

    // Explicit column allowlist. Every cell is text and goes through the workbook-safe sanitizer, which
    // neutralises formula markers (after leading whitespace or control characters) and applies CSV quoting.
    const columns: Array<{ header: string; value: (i: ActivityFeedItem) => unknown }> = [
      { header: 'Timestamp', value: (i) => i.createdAt },
      { header: 'Actor Name', value: (i) => i.actor.displayName },
      // Redacted column: kept for import compatibility, always blank under the current policy.
      { header: 'Actor Phone/Email', value: () => null },
      { header: 'Category', value: (i) => i.category },
      { header: 'Action Type', value: (i) => i.activityType },
      { header: 'Title', value: (i) => i.title },
      { header: 'Description', value: (i) => i.description },
      { header: 'Entity Type', value: (i) => i.entityType },
      { header: 'Entity ID', value: (i) => i.entityId },
      { header: 'Project Name', value: (i) => i.projectName },
      { header: 'Task Title', value: (i) => i.taskTitle },
      { header: 'Field Changed', value: (i) => i.fieldChanged },
      { header: 'Previous Value', value: (i) => i.previousValue },
      { header: 'New Value', value: (i) => i.newValue },
      { header: 'Source', value: (i) => i.activitySource },
    ];

    const headerLine = columns.map((c) => sanitizeCsvCell(c.header)).join(',');
    const rows = items.map((item) => columns.map((c) => sanitizeCsvCell(c.value(item))).join(','));
    const csvContent = [headerLine, ...rows].join('\r\n');

    return {
      data: csvContent,
      contentType: 'text/csv; charset=utf-8',
      filename: `workspace-activity-${timestamp}.csv`,
    };
  }

  /**
   * Enforce security: strip any tokens, password hashes or sensitive keys from metadata
   */
  private sanitizeActivity(item: ActivityFeedItem): ActivityFeedItem {
    if (!item.metadata) return item;
    const sanitizedMetadata = { ...item.metadata };
    const forbiddenKeys = ['password', 'token', 'secret', 'apiKey', 'authorization', 'hash'];
    for (const key of Object.keys(sanitizedMetadata)) {
      if (forbiddenKeys.some((f) => key.toLowerCase().includes(f))) {
        delete sanitizedMetadata[key];
      }
    }
    return { ...item, metadata: sanitizedMetadata };
  }

  /**
   * Verify workspace authorization
   */
  private async assertWorkspaceAccess(userId: string, workspaceId: string): Promise<{ isClientOnly: boolean }> {
    const isDevMode = isLocalRuntime();

    try {
      const membership = await this.prisma.workspaceMembership.findFirst({
        where: {
          workspaceId,
          userId,
          status: 'ACTIVE',
        },
      });
      if (membership) {
        await this.authz.assertPermission(userId, PermissionKey.ACTIVITY_VIEW, { workspaceId });
        return { isClientOnly: false };
      }

      // Check active client portal access in this workspace
      const clientContact = await this.prisma.clientContact.findFirst({
        where: {
          userId,
          status: 'ACTIVE',
          client: { workspaceId },
        },
        include: { client: { select: { workspaceId: true } } },
      });
      if (clientContact?.client?.workspaceId === workspaceId) {
        return { isClientOnly: true };
      }

      // Also check workspace ownership directly (e.g. Personal Workspace owner)
      const ws = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { ownerId: true },
      });
      if (ws?.ownerId === userId) {
        return { isClientOnly: false };
      }

      throw new ForbiddenException({
        code: 'WORKSPACE_ACCESS_DENIED',
        message: 'You do not have permission to view activity in this workspace.',
      });
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      const msg = String(err?.message || err || '');
      const isDbConnErr =
        isDevMode &&
        (msg.includes("Can't reach database server") ||
          msg.includes('ECONNREFUSED') ||
          msg.includes('Connection terminated'));
      if (isDbConnErr && (userId === 'admin_dev_id_001' || workspaceId.startsWith('ws_dev_') || workspaceId.startsWith('personal_ws_dev_') || workspaceId.startsWith('dev_ws_'))) {
        return { isClientOnly: false };
      }
      throw new ForbiddenException({
        code: 'WORKSPACE_ACCESS_DENIED',
        message: 'You do not have permission to view activity in this workspace.',
      });
    }
  }

  /**
   * Pre-seed realistic workspace activities across categories for dev fallback
   */
  private seedDevActivities(): void {
    const ws = 'ws_dev_admin_1';
    const now = new Date();

    const minutesAgo = (m: number) => new Date(now.getTime() - m * 60 * 1000).toISOString();
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 60 * 60 * 1000).toISOString();
    const daysAgo = (d: number, h: number = 2) => new Date(now.getTime() - (d * 24 + h) * 60 * 60 * 1000).toISOString();

    const actors = {
      admin: {
        id: 'admin_dev_id_001',
        displayName: 'System Administrator',
        phoneNumber: '+919876543210',
        avatarUrl: null,
      },
      sarah: {
        id: 'usr_dev_sarah_02',
        displayName: 'Sarah Jenkins',
        phoneNumber: '+919876543211',
        avatarUrl: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=120',
      },
      rahul: {
        id: 'usr_dev_rahul_03',
        displayName: 'Rahul Sharma',
        phoneNumber: '+919876543212',
        avatarUrl: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=120',
      },
      system: {
        id: 'system_bot_01',
        displayName: 'Automation Engine',
        phoneNumber: 'System',
        avatarUrl: null,
      },
      client: {
        id: 'usr_client_acme_01',
        displayName: 'David Miller (Acme Corp)',
        phoneNumber: '+14155552673',
        avatarUrl: null,
      },
    };

    ActivityFeedService.devActivities = [
      {
        id: 'act_001',
        workspaceId: ws,
        actor: actors.admin,
        activityType: 'task.status.changed',
        category: ActivityCategory.STATUS,
        title: 'System Administrator changed task status',
        description: 'Changed status from "In Progress" to "Completed"',
        entityType: 'task',
        entityId: 'task_001',
        entityTitle: 'Implement Activity Tracking Module',
        taskId: 'task_001',
        taskTitle: 'Implement Activity Tracking Module',
        taskKey: 'TSK-101',
        projectId: 'proj_dev_001',
        projectName: 'Platform Modernization',
        departmentId: 'dept_eng_01',
        departmentName: 'Engineering',
        fieldChanged: 'status',
        previousValue: 'IN_PROGRESS',
        newValue: 'COMPLETED',
        activitySource: ActivitySource.WEB,
        visibility: 'INTERNAL_ONLY',
        createdAt: minutesAgo(5),
      },
      {
        id: 'act_002',
        workspaceId: ws,
        actor: actors.sarah,
        activityType: 'task.comment.created',
        category: ActivityCategory.COMMENTS,
        title: 'Sarah Jenkins commented on a task',
        description: 'Left a comment: "All unit tests and integration tests have passed successfully!"',
        entityType: 'comment',
        entityId: 'comment_001',
        entityTitle: 'Sprint 24 Architecture Review',
        taskId: 'task_002',
        taskTitle: 'Sprint 24 Architecture Review',
        taskKey: 'TSK-102',
        projectId: 'proj_dev_001',
        projectName: 'Platform Modernization',
        departmentId: 'dept_eng_01',
        departmentName: 'Engineering',
        activitySource: ActivitySource.WEB,
        visibility: 'INTERNAL_ONLY',
        createdAt: minutesAgo(18),
      },
      {
        id: 'act_004',
        workspaceId: ws,
        actor: actors.rahul,
        activityType: 'task.checklist.proof.submitted',
        category: ActivityCategory.PROOF,
        title: 'Rahul Sharma submitted checklist proof',
        description: 'Submitted visual sign-off screenshot for "Database backup migration verified"',
        entityType: 'task',
        entityId: 'task_003',
        entityTitle: 'Production Migration Prep',
        taskId: 'task_003',
        taskTitle: 'Production Migration Prep',
        taskKey: 'TSK-103',
        projectId: 'proj_dev_002',
        projectName: 'Infrastructure Upgrades',
        departmentId: 'dept_devops_01',
        departmentName: 'DevOps & Cloud',
        proof: {
          type: 'IMAGE',
          url: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=400',
          notes: 'Backup completed at 04:00 AM with 0 checksum deviations.',
          status: 'PENDING_REVIEW',
        },
        activitySource: ActivitySource.MOBILE,
        visibility: 'INTERNAL_ONLY',
        createdAt: hoursAgo(1),
      },
      {
        id: 'act_005',
        workspaceId: ws,
        actor: actors.admin,
        activityType: 'approval.approved',
        category: ActivityCategory.APPROVALS,
        title: 'System Administrator approved request',
        description: 'Approved deliverable request: "Frontend Design System 2.0 Spec"',
        entityType: 'approval',
        entityId: 'appr_001',
        entityTitle: 'Frontend Design System 2.0 Spec',
        projectId: 'proj_dev_001',
        projectName: 'Platform Modernization',
        activitySource: ActivitySource.WEB,
        visibility: 'CLIENT_VISIBLE',
        createdAt: hoursAgo(3),
      },
      {
        id: 'act_006',
        workspaceId: ws,
        actor: actors.sarah,
        activityType: 'task.assignees.updated',
        category: ActivityCategory.ASSIGNED,
        title: 'Sarah Jenkins assigned team member',
        description: 'Assigned Rahul Sharma to task "Deploy API Gateway Rate Limiting"',
        entityType: 'task',
        entityId: 'task_004',
        entityTitle: 'Deploy API Gateway Rate Limiting',
        taskId: 'task_004',
        taskTitle: 'Deploy API Gateway Rate Limiting',
        taskKey: 'TSK-104',
        projectId: 'proj_dev_002',
        projectName: 'Infrastructure Upgrades',
        fieldChanged: 'assignee',
        newValue: 'Rahul Sharma',
        activitySource: ActivitySource.WEB,
        visibility: 'INTERNAL_ONLY',
        createdAt: hoursAgo(5),
      },
      {
        id: 'act_007',
        workspaceId: ws,
        actor: actors.rahul,
        activityType: 'time_tracking.stopped',
        category: ActivityCategory.TIME_TRACKING,
        title: 'Rahul Sharma logged work time',
        description: 'Logged 2h 45m of active time on "PostgreSQL Index Optimization"',
        entityType: 'task',
        entityId: 'task_005',
        entityTitle: 'PostgreSQL Index Optimization',
        taskId: 'task_005',
        taskTitle: 'PostgreSQL Index Optimization',
        taskKey: 'TSK-105',
        projectId: 'proj_dev_002',
        projectName: 'Infrastructure Upgrades',
        activitySource: ActivitySource.WEB,
        visibility: 'INTERNAL_ONLY',
        createdAt: hoursAgo(8),
      },
      {
        id: 'act_008',
        workspaceId: ws,
        actor: actors.admin,
        activityType: 'project.created',
        category: ActivityCategory.PROJECTS,
        title: 'System Administrator created a project',
        description: 'Created new project "Mobile App Redesign" with 4 milestone targets',
        entityType: 'project',
        entityId: 'proj_dev_003',
        entityTitle: 'Mobile App Redesign',
        projectId: 'proj_dev_003',
        projectName: 'Mobile App Redesign',
        activitySource: ActivitySource.WEB,
        visibility: 'INTERNAL_ONLY',
        createdAt: daysAgo(1, 1),
      },
      {
        id: 'act_009',
        workspaceId: ws,
        actor: actors.client,
        activityType: 'client.feedback.submitted',
        category: ActivityCategory.CLIENTS,
        title: 'David Miller submitted client feedback',
        description: 'Approved milestone 1 deliverables and requested revision on typography tokens',
        entityType: 'client',
        entityId: 'client_acme_01',
        entityTitle: 'Acme Corporation',
        clientId: 'client_acme_01',
        clientName: 'Acme Corporation',
        projectId: 'proj_dev_001',
        projectName: 'Platform Modernization',
        activitySource: ActivitySource.WEB,
        visibility: 'CLIENT_VISIBLE',
        createdAt: daysAgo(1, 4),
      },
      {
        id: 'act_010',
        workspaceId: ws,
        actor: actors.sarah,
        activityType: 'task.priority.changed',
        category: ActivityCategory.PRIORITY,
        title: 'Sarah Jenkins elevated task priority',
        description: 'Changed priority from "MEDIUM" to "URGENT"',
        entityType: 'task',
        entityId: 'task_006',
        entityTitle: 'Security Audit Remediation',
        taskId: 'task_006',
        taskTitle: 'Security Audit Remediation',
        taskKey: 'TSK-106',
        projectId: 'proj_dev_001',
        projectName: 'Platform Modernization',
        fieldChanged: 'priority',
        previousValue: 'MEDIUM',
        newValue: 'URGENT',
        activitySource: ActivitySource.WEB,
        visibility: 'INTERNAL_ONLY',
        createdAt: daysAgo(1, 7),
      },
      {
        id: 'act_011',
        workspaceId: ws,
        actor: actors.system,
        activityType: 'reminder.sent',
        category: ActivityCategory.REMINDERS,
        title: 'WhatsApp Reminder Dispatched',
        description: 'Dispatched automated reminder to 3 assignees for tasks due in 24 hours',
        entityType: 'task',
        entityId: 'task_007',
        entityTitle: 'Client Presentation Slides',
        taskId: 'task_007',
        taskTitle: 'Client Presentation Slides',
        taskKey: 'TSK-107',
        activitySource: ActivitySource.SYSTEM,
        visibility: 'INTERNAL_ONLY',
        createdAt: daysAgo(2, 3),
      },
      {
        id: 'act_012',
        workspaceId: ws,
        actor: actors.admin,
        activityType: 'task_settings.updated',
        category: ActivityCategory.SETTINGS,
        title: 'System Administrator updated task settings',
        description: 'Updated default workspace reminder cadence and enabled mandatory proof submission',
        entityType: 'setting',
        entityId: 'ws_settings_01',
        entityTitle: 'Workspace Task Policy',
        activitySource: ActivitySource.WEB,
        visibility: 'INTERNAL_ONLY',
        createdAt: daysAgo(3, 5),
      },
      {
        id: 'act_013',
        workspaceId: ws,
        actor: actors.sarah,
        activityType: 'task.due_date.changed',
        category: ActivityCategory.DUE_DATE,
        title: 'Sarah Jenkins extended deadline',
        description: 'Moved task deadline from Nov 28 to Dec 04, 2026',
        entityType: 'task',
        entityId: 'task_008',
        entityTitle: 'User Experience Polishing',
        taskId: 'task_008',
        taskTitle: 'User Experience Polishing',
        taskKey: 'TSK-108',
        projectId: 'proj_dev_001',
        projectName: 'Platform Modernization',
        fieldChanged: 'dueDate',
        previousValue: '2026-11-28',
        newValue: '2026-12-04',
        activitySource: ActivitySource.WEB,
        visibility: 'INTERNAL_ONLY',
        createdAt: daysAgo(4, 2),
      },
      {
        id: 'act_014',
        workspaceId: ws,
        actor: actors.rahul,
        activityType: 'task.attachment.uploaded',
        category: ActivityCategory.ATTACHMENTS,
        title: 'Rahul Sharma uploaded 2 files',
        description: 'Attached "api-spec-v2.pdf" and "load-test-report.xlsx"',
        entityType: 'task',
        entityId: 'task_009',
        entityTitle: 'API Gateway Benchmark',
        taskId: 'task_009',
        taskTitle: 'API Gateway Benchmark',
        taskKey: 'TSK-109',
        attachments: [
          { name: 'api-spec-v2.pdf', type: 'application/pdf', size: 1048576 },
          { name: 'load-test-report.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 524288 },
        ],
        activitySource: ActivitySource.WEB,
        visibility: 'INTERNAL_ONLY',
        createdAt: daysAgo(5, 6),
      },
      {
        id: 'act_015',
        workspaceId: ws,
        actor: actors.admin,
        activityType: 'department.created',
        category: ActivityCategory.DEPARTMENTS,
        title: 'System Administrator created a department',
        description: 'Created new department "Quality Assurance & Security" with code QA-01',
        entityType: 'department',
        entityId: 'dept_qa_01',
        entityTitle: 'Quality Assurance & Security',
        departmentId: 'dept_qa_01',
        departmentName: 'Quality Assurance & Security',
        activitySource: ActivitySource.WEB,
        visibility: 'INTERNAL_ONLY',
        createdAt: daysAgo(6, 4),
      },
      {
        id: 'act_016',
        workspaceId: ws,
        actor: actors.sarah,
        activityType: 'task.completed',
        category: ActivityCategory.COMPLETED,
        title: 'Sarah Jenkins completed a milestone task',
        description: 'Completed deliverable task "Customer Onboarding Walkthrough"',
        entityType: 'task',
        entityId: 'task_010',
        entityTitle: 'Customer Onboarding Walkthrough',
        taskId: 'task_010',
        taskTitle: 'Customer Onboarding Walkthrough',
        taskKey: 'TSK-110',
        projectId: 'proj_dev_001',
        projectName: 'Platform Modernization',
        fieldChanged: 'status',
        previousValue: 'IN_REVIEW',
        newValue: 'COMPLETED',
        activitySource: ActivitySource.WEB,
        visibility: 'CLIENT_VISIBLE',
        createdAt: daysAgo(7, 2),
      },
    ];
  }
}
