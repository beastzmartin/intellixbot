import { isLocalDevEnvironment } from '../../modules/auth/auth.constants';
import { PrismaService } from './prisma.service';
import { Optional, Injectable, Logger } from '@nestjs/common';
import { DEFAULT_STATUSES } from '../../modules/task-statuses/constants/default-statuses.constant';
import { PLATFORM_DEFAULT_TASK_POLICY } from '../../modules/task-settings/task-settings.constants';

export const DEV_ADMIN_USER_ID = 'admin_dev_id_001';
export const DEV_ORG_ID = 'org_dev_admin_1';
export const DEV_WORKSPACE_ID = 'ws_dev_admin_1';
export const DEV_PERSONAL_WORKSPACE_ID = 'personal_ws_dev_1';

/**
 * Shared in-memory development store used ONLY when `NODE_ENV !== 'production'`
 * AND PostgreSQL is unreachable (`ECONNREFUSED` / `P1001` / etc.).
 * Keeps Projects, Tasks, TaskLists, Statuses, Memberships, Departments, Labels,
 * Custom Fields, Drafts, Templates, and TaskSettings consistent across all backend
 * services without fabricating fake employees or dummy companies.
 */
@Injectable()
export class DevFallbackStore {
  private readonly logger = new Logger(DevFallbackStore.name);

  readonly workspaces = new Map<string, any>();
  readonly memberships = new Map<string, any>(); // id -> membership
  readonly projects = new Map<string, any>(); // projectId -> project
  readonly projectMembers = new Map<string, any[]>(); // projectId -> members[]
  readonly projectDepartments = new Map<string, any[]>(); // projectId -> links[]
  readonly taskGroups = new Map<string, any[]>(); // projectId -> groups[]
  readonly milestones = new Map<string, any[]>(); // projectId -> milestones[]
  readonly taskLists = new Map<string, any>(); // taskListId -> taskList
  readonly statuses = new Map<string, any[]>(); // workspaceId -> statuses[]
  readonly departments = new Map<string, any>(); // deptId -> dept
  readonly departmentMembers = new Map<string, any[]>(); // deptId -> members[]
  readonly labels = new Map<string, any[]>(); // workspaceId -> labels[]
  readonly customFields = new Map<string, any[]>(); // workspaceId -> customFields[]
  readonly tasks = new Map<string, any>(); // taskId -> task
  readonly taskDrafts = new Map<string, any>(); // `${wsId}:${userId}:${ctx}` -> draft
  readonly taskTemplates = new Map<string, any>(); // templateId -> template
  readonly clients = new Map<string, any[]>(); // workspaceId -> clients[]
  readonly taskPolicies = new Map<string, any>(); // workspaceId -> WorkspaceTaskPolicy
  readonly approvalRules = new Map<string, any[]>(); // workspaceId -> TaskApprovalRule[]
  readonly approvalWorkflows = new Map<string, any[]>(); // workspaceId -> ApprovalWorkflow[]
  readonly timeTrackingRules = new Map<string, any[]>(); // workspaceId -> rules[]
  readonly personalPrefs = new Map<string, any>(); // `${wsId}:${userId}` -> pref
  readonly reports = new Map<string, any>(); // reportId -> report
  readonly reportSchedules = new Map<string, any>(); // scheduleId -> schedule
  readonly ideas = new Map<string, any>(); // ideaId -> idea
  readonly workspaceStates = new Map<string, any>(); // `${userId}:${wsId}` -> state
  readonly invitations = new Map<string, any>(); // invitationId -> invitation
  readonly employees = new Map<string, any>(); // id -> employee
  readonly attendanceRecords = new Map<string, any>(); // `${wsId}:${userId}:${yyyy-mm-dd}` -> record
  readonly leaveRequests = new Map<string, any>(); // leaveId -> request
  readonly userDashboardLayouts = new Map<string, any>(); // `${userId}:${wsId}:${perspective}` -> layout
  readonly actionCenterStates = new Map<string, any>(); // `${userId}:${wsId}:${actionKey}` -> state
  readonly approvals = new Map<string, any>(); // approvalId -> approvalRequest
  readonly notifications = new Map<string, any>(); // notificationId -> notification
  readonly checklistSubmissions = new Map<string, any[]>(); // itemId -> submissions[]
  readonly recurrenceRules = new Map<string, any>(); // taskId -> recurrenceRule
  readonly taskReminders = new Map<string, any[]>(); // taskId -> reminders[]
  readonly taskDependencies = new Map<string, any[]>(); // workspaceId -> dependencies[]
  readonly taskRelationships = new Map<string, any[]>(); // taskId -> relationships[]
  readonly taskWatchers = new Map<string, any[]>(); // taskId -> watchers[]
  readonly taskComments = new Map<string, any[]>(); // taskId -> comments[]
  readonly taskAttachments = new Map<string, any[]>(); // taskId -> attachments[]
  readonly taskActivities = new Map<string, any[]>(); // taskId -> activities[]
  readonly savedViews = new Map<string, any>(); // viewId -> savedView
  readonly userTaskTablePreferences = new Map<string, any>(); // `${userId}:${workspaceId}:${contextKey}` -> pref
  readonly clientApprovals = new Map<string, any>(); // approvalId -> clientApproval
  readonly taskOccurrences = new Map<string, any[]>(); // ruleId -> TaskOccurrence[]
  readonly reminderDeliveryLogs = new Map<string, any[]>(); // taskId -> ReminderDeliveryLog[]
  readonly taskCompletionProofs = new Map<string, any[]>(); // taskId -> TaskCompletionProof[]
  readonly taskLocationVerifications = new Map<string, any[]>(); // taskId -> TaskLocationVerification[]
  readonly timeEntries = new Map<string, any[]>(); // taskId -> TimeEntry[]
  readonly platformIntegrations = new Map<string, any>(); // key -> PlatformIntegration
  readonly platformIntegrationLogs: any[] = []; // append-only in-memory audit log
  readonly storedFileAssets = new Map<string, any>(); // assetId -> StoredFileAsset
  readonly projectAttachments = new Map<string, any[]>(); // projectId -> ProjectAttachment[]

  private counters = new Map<string, number>();

  constructor(@Optional() private readonly prisma?: PrismaService) {
    this.seedMinimalDevOwnerContext();
  }

  private seedMinimalDevOwnerContext() {
    const now = new Date();
    const ownerUser = {
      id: DEV_ADMIN_USER_ID,
      displayName: 'Muzammil Khan',
      phoneNumber: '+919876543210',
      email: null,
      avatarUrl: null,
      status: 'ACTIVE',
      accountType: 'INTERNAL',
      timezone: 'Asia/Kolkata',
      deletedAt: null,
      lastActiveAt: now,
    };

    this.workspaces.set(DEV_WORKSPACE_ID, {
      id: DEV_WORKSPACE_ID,
      name: 'Default Workspace',
      slug: 'default-workspace',
      ownerId: DEV_ADMIN_USER_ID,
      timezone: 'Asia/Kolkata',
      timeFormat: '12H',
      status: 'ACTIVE',
      workspaceType: 'ORGANIZATION',
      organizationId: DEV_ORG_ID,
      deletedAt: null,
    });

    this.workspaces.set(DEV_PERSONAL_WORKSPACE_ID, {
      id: DEV_PERSONAL_WORKSPACE_ID,
      name: 'Personal Tasks',
      slug: 'personal-tasks',
      ownerId: DEV_ADMIN_USER_ID,
      timezone: 'Asia/Kolkata',
      timeFormat: '12H',
      status: 'ACTIVE',
      workspaceType: 'PERSONAL',
      organizationId: null,
      deletedAt: null,
    });

    const ownerRole = {
      id: 'role_owner_dev',
      name: 'Workspace Owner',
      key: 'OWNER',
      isSystemRole: true,
    };

    const adminEmp = {
      id: 'emp_dev_admin_1',
      workspaceId: DEV_WORKSPACE_ID,
      userId: DEV_ADMIN_USER_ID,
      membershipId: `mem_${DEV_WORKSPACE_ID}_${DEV_ADMIN_USER_ID}`,
      employeeCode: 'EMP-0001',
      fullName: ownerUser.displayName,
      phoneNumber: ownerUser.phoneNumber,
      email: null,
      avatarUrl: null,
      designation: 'Workspace Owner',
      employmentType: 'FULL_TIME',
      departmentId: null,
      department: null,
      reportingManagerId: null,
      status: 'ACTIVE',
      joiningDate: now,
      deletedAt: null,
    };
    this.employees.set(adminEmp.id, adminEmp);

    this.memberships.set(`mem_${DEV_WORKSPACE_ID}_${DEV_ADMIN_USER_ID}`, {
      id: `mem_${DEV_WORKSPACE_ID}_${DEV_ADMIN_USER_ID}`,
      workspaceId: DEV_WORKSPACE_ID,
      userId: DEV_ADMIN_USER_ID,
      roleId: ownerRole.id,
      status: 'ACTIVE',
      departmentId: null,
      designation: 'Workspace Owner',
      employmentType: 'FULL_TIME',
      employeeCode: 'EMP-0001',
      joinedAt: now,
      lastActiveAt: now,
      user: ownerUser,
      role: ownerRole,
      employee: adminEmp,
    });

    this.memberships.set(`mem_${DEV_PERSONAL_WORKSPACE_ID}_${DEV_ADMIN_USER_ID}`, {
      id: `mem_${DEV_PERSONAL_WORKSPACE_ID}_${DEV_ADMIN_USER_ID}`,
      workspaceId: DEV_PERSONAL_WORKSPACE_ID,
      userId: DEV_ADMIN_USER_ID,
      roleId: ownerRole.id,
      status: 'ACTIVE',
      departmentId: null,
      designation: 'Owner',
      employmentType: 'FULL_TIME',
      employeeCode: 'EMP-0001',
      joinedAt: now,
      lastActiveAt: now,
      user: ownerUser,
      role: ownerRole,
      employee: null,
    });

    this.ensureStatuses(DEV_WORKSPACE_ID);
    this.ensureStatuses(DEV_PERSONAL_WORKSPACE_ID);
    this.ensureInbox(DEV_WORKSPACE_ID, DEV_ADMIN_USER_ID);
    this.ensureInbox(DEV_PERSONAL_WORKSPACE_ID, DEV_ADMIN_USER_ID);
    this.ensurePolicy(DEV_WORKSPACE_ID);
    this.ensurePolicy(DEV_PERSONAL_WORKSPACE_ID);
  }

  nextId(prefix: string): string {
    const seq = (this.counters.get(prefix) || 0) + 1;
    this.counters.set(prefix, seq);
    return `dev_${prefix}_${Date.now()}_${seq}`;
  }

  isDevModeActive(): boolean {
    // Never mix: with a database connected, nothing may be read from or kept in memory
    return isLocalDevEnvironment() && this.prisma?.connected !== true;
  }

  isDevEntityId(id?: string | null): boolean {
    if (!id || !this.isDevModeActive()) return false;
    return (
      id.startsWith('dev_') ||
      id.startsWith('ws_dev_') ||
      id.startsWith('personal_ws_dev_') ||
      id.startsWith('admin_dev_') ||
      id.startsWith('org_dev_')
    );
  }

  isDatabaseConnectionError(err: any): boolean {
    if (!this.isDevModeActive() || !err) return false;
    const msg = String(err?.message || err || '');
    const code = String(err?.code || '');
    return (
      code === 'P1001' ||
      code === 'P1002' ||
      code === 'P1003' ||
      msg.includes("Can't reach database server") ||
      msg.includes('ECONNREFUSED') ||
      msg.includes('Connection terminated') ||
      msg.includes('connect ETIMEDOUT')
    );
  }

  ensureStatuses(workspaceId: string) {
    let list = this.statuses.get(workspaceId);
    if (!list) {
      const now = new Date();
      list = DEFAULT_STATUSES.map((s, idx) => ({
        id: `dev_status_${workspaceId}_${idx + 1}`,
        workspaceId,
        projectId: null,
        name: s.name,
        category: s.category,
        color: s.color,
        sortOrder: s.sortOrder,
        isDefault: s.isDefault,
        isSystem: s.isSystem,
        createdAt: now,
        updatedAt: now,
      }));
      this.statuses.set(workspaceId, list);
    }
    return list;
  }

  ensureInbox(workspaceId: string, userId: string) {
    for (const tl of this.taskLists.values()) {
      if (tl.workspaceId === workspaceId && tl.createdBy === userId && tl.isInbox && !tl.deletedAt) {
        return tl;
      }
    }
    const now = new Date();
    const inbox = {
      id: `dev_inbox_${workspaceId}_${userId}`,
      workspaceId,
      projectId: null,
      folderId: null,
      name: 'Inbox',
      icon: '📥',
      color: '#4f46e5',
      isInbox: true,
      createdBy: userId,
      status: 'ACTIVE',
      sortOrder: 0,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      _count: { tasks: 0 },
    };
    this.taskLists.set(inbox.id, inbox);
    return inbox;
  }

  ensurePolicy(workspaceId: string) {
    let p = this.taskPolicies.get(workspaceId);
    if (!p) {
      p = {
        id: `dev_policy_${workspaceId}`,
        workspaceId,
        ...PLATFORM_DEFAULT_TASK_POLICY,
        defaultReminderIntervals: JSON.stringify(PLATFORM_DEFAULT_TASK_POLICY.defaultReminderIntervals),
        reminderChannels: JSON.stringify(PLATFORM_DEFAULT_TASK_POLICY.reminderChannels),
        checklistAllowedProofTypes: JSON.stringify(PLATFORM_DEFAULT_TASK_POLICY.checklistAllowedProofTypes),
        workloadIncludedCategories: JSON.stringify(PLATFORM_DEFAULT_TASK_POLICY.workloadIncludedCategories),
        workloadIncludedStatusIds: JSON.stringify(PLATFORM_DEFAULT_TASK_POLICY.workloadIncludedStatusIds),
        workloadPriorityWeights: JSON.stringify(PLATFORM_DEFAULT_TASK_POLICY.workloadPriorityWeights),
        blockCompletionOnPendingAppr: PLATFORM_DEFAULT_TASK_POLICY.blockCompletionOnPendingApproval,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      this.taskPolicies.set(workspaceId, p);
    }
    return p;
  }

  getWorkspaceMembers(workspaceId: string) {
    const out: any[] = [];
    for (const m of this.memberships.values()) {
      if (m.workspaceId === workspaceId && m.status !== 'REMOVED') {
        const activeCount = Array.from(this.tasks.values()).filter(
          (t) =>
            !t.deletedAt &&
            t.workspaceId === workspaceId &&
            !['DONE', 'CANCELLED'].includes(t.status?.category || '') &&
            (t.assignments || []).some((a: any) => a.userId === m.userId),
        ).length;
        out.push({
          ...m,
          assignedTaskCount: activeCount,
        });
      }
    }
    return out;
  }

  getWorkspaceProjects(workspaceId: string, includeArchived = false) {
    const list: any[] = [];
    for (const p of this.projects.values()) {
      if (p.workspaceId !== workspaceId || p.deletedAt) continue;
      if (!includeArchived && p.status === 'ARCHIVED') continue;
      const projTasks = Array.from(this.tasks.values()).filter(
        (t) => t.projectId === p.id && !t.deletedAt && !t.isArchived,
      );
      const completedCount = projTasks.filter((t) => t.status?.category === 'DONE').length;
      const members = this.projectMembers.get(p.id) || [];
      const depts = this.projectDepartments.get(p.id) || [];
      list.push({
        ...p,
        members,
        departments: depts,
        taskCount: projTasks.length,
        completedTaskCount: completedCount,
        progress: projTasks.length > 0 ? Math.round((completedCount / projTasks.length) * 100) : p.progress || 0,
      });
    }
    return list;
  }

  findUserSummary(userId: string): { id: string; displayName: string; phoneNumber?: string | null; email?: string | null; avatarUrl?: string | null } | null {
    for (const m of this.memberships.values()) {
      if (m.userId === userId && m.user) {
        return {
          id: m.user.id || userId,
          displayName: m.user.displayName || m.employee?.fullName || 'Member',
          phoneNumber: m.user.phoneNumber || m.employee?.phoneNumber || null,
          email: m.user.email || m.employee?.email || null,
          avatarUrl: m.user.avatarUrl || m.employee?.avatarUrl || null,
        };
      }
    }
    for (const e of this.employees.values()) {
      if (e.userId === userId) {
        return {
          id: userId,
          displayName: e.fullName || 'Team Member',
          phoneNumber: e.phoneNumber || null,
          email: e.email || null,
          avatarUrl: e.avatarUrl || null,
        };
      }
    }
    return null;
  }

  warnFallback(context: string) {
    this.logger.warn(`[DEV-FALLBACK] PostgreSQL offline — serving '${context}' via in-memory DevFallbackStore`);
  }
}
