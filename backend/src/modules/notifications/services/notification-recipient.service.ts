import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { NotificationRecipientType } from '../constants/notification.types';

export interface ResolvedRecipient {
  userId: string;
  email: string | null;
  phoneNumber: string | null;
  displayName: string;
  timezone: string;
  locale: string;
  accountType: string;
  sourceTypes: NotificationRecipientType[];
}

export interface RecipientResolutionParams {
  workspaceId?: string | null;
  actorId?: string | null;
  recipientTypes: NotificationRecipientType[];
  specificUserIds?: string[];
  specificRoleKeys?: string[];
  explicitUserIds?: string[];
  mentionedUserIds?: string[];
  targetUserId?: string | null;
  resourceType: string;
  resourceId: string;
  departmentId?: string | null;
  projectId?: string | null;
  suppressSelf?: boolean;
  allowExternalBypass?: boolean;
}

@Injectable()
export class NotificationRecipientService {
  private readonly logger = new Logger(NotificationRecipientService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolves recipient types against real workspace/task/project/approval/department/idea ownership,
   * validates active workspace membership, enforces private resource isolation, and applies deduplication.
   */
  async resolveRecipients(params: RecipientResolutionParams): Promise<ResolvedRecipient[]> {
    const candidateSources = new Map<string, Set<NotificationRecipientType>>();
    const addCandidate = (uid: string | null | undefined, source: NotificationRecipientType) => {
      if (!uid) return;
      let set = candidateSources.get(uid);
      if (!set) {
        set = new Set();
        candidateSources.set(uid, set);
      }
      set.add(source);
    };

    for (const uid of params.explicitUserIds || []) addCandidate(uid, 'TARGET_USER');
    for (const uid of params.specificUserIds || []) addCandidate(uid, 'SELECTED_EMPLOYEES');
    for (const uid of params.mentionedUserIds || []) addCandidate(uid, 'MENTIONED_USERS');
    if (params.targetUserId) addCandidate(params.targetUserId, 'TARGET_USER');

    const types = new Set<NotificationRecipientType>(params.recipientTypes || []);
    if (types.has('ACTOR') && params.actorId) {
      addCandidate(params.actorId, 'ACTOR');
    }

    let taskRow: any = null;
    let projectRow: any = null;
    let ideaRow: any = null;
    let effectiveDeptId = params.departmentId || null;
    let effectiveProjId = params.projectId || null;

    if (params.resourceType === 'TASK' && params.resourceId) {
      taskRow = await this.prisma.task
        .findUnique({
          where: { id: params.resourceId },
          include: {
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
          },
        })
        .catch(() => null);
      if (taskRow) {
        effectiveDeptId = effectiveDeptId || taskRow.departmentId || null;
        effectiveProjId = effectiveProjId || taskRow.projectId || null;
        if (types.has('TASK_ASSIGNEE')) {
          if (taskRow.primaryAssigneeId) addCandidate(taskRow.primaryAssigneeId, 'TASK_ASSIGNEE');
          for (const a of taskRow.assignments || []) addCandidate(a.userId, 'TASK_ASSIGNEE');
        }
        if (types.has('TASK_CREATOR')) addCandidate(taskRow.createdBy, 'TASK_CREATOR');
        if (types.has('TASK_OWNER')) addCandidate(taskRow.ownerId, 'TASK_OWNER');
        if (types.has('TASK_WATCHERS')) {
          for (const w of taskRow.watchers || []) addCandidate(w.userId, 'TASK_WATCHERS');
        }
      }
    }

    if (types.has('ASSIGNED_APPROVER') || types.has('TASK_VERIFIER')) {
      const approvalReq =
        params.resourceType === 'APPROVAL'
          ? await this.prisma.approvalRequest
              .findUnique({
                where: { id: params.resourceId },
                include: { workflow: { select: { stages: true } }, decisions: { select: { approverId: true } } },
              })
              .catch(() => null)
          : params.resourceType === 'TASK'
          ? await this.prisma.approvalRequest
              .findFirst({
                where: { taskId: params.resourceId, status: { in: ['PENDING', 'IN_REVIEW'] } },
                orderBy: { requestedAt: 'desc' },
                include: { workflow: { select: { stages: true } }, decisions: { select: { approverId: true } } },
              })
              .catch(() => null)
          : null;

      if (approvalReq && approvalReq.engineVersion >= 2) {
        effectiveDeptId = effectiveDeptId || approvalReq.departmentId || null;
        effectiveProjId = effectiveProjId || approvalReq.projectId || null;
        const seats = await this.prisma.approvalStageApprover.findMany({
          where: { status: 'PENDING', stage: { requestId: approvalReq.id, status: 'ACTIVE' } },
          select: { userId: true },
        });
        for (const s of seats) addCandidate(s.userId, types.has('TASK_VERIFIER') ? 'TASK_VERIFIER' : 'ASSIGNED_APPROVER');
      } else if (approvalReq) {
        effectiveDeptId = effectiveDeptId || approvalReq.departmentId || null;
        effectiveProjId = effectiveProjId || approvalReq.projectId || null;
        if (approvalReq.delegatedToUserId) {
          addCandidate(approvalReq.delegatedToUserId, 'ASSIGNED_APPROVER');
        }
        if (approvalReq.workflow?.stages) {
          try {
            const stages = JSON.parse(approvalReq.workflow.stages) as any[];
            const current = stages[(approvalReq.currentStage || 1) - 1] || stages[0];
            for (const uid of current?.approverUserIds || []) {
              addCandidate(uid, types.has('TASK_VERIFIER') ? 'TASK_VERIFIER' : 'ASSIGNED_APPROVER');
            }
            if (current?.approverId) {
              addCandidate(current.approverId, types.has('TASK_VERIFIER') ? 'TASK_VERIFIER' : 'ASSIGNED_APPROVER');
            }
          } catch {
            // ignore malformed JSON
          }
        }
        for (const d of approvalReq.decisions || []) {
          addCandidate(d.approverId, 'ASSIGNED_APPROVER');
        }
      }

      if (types.has('TASK_VERIFIER') && taskRow?.completionProofReviewedById) {
        addCandidate(taskRow.completionProofReviewedById, 'TASK_VERIFIER');
      }
    }

    if (params.resourceType === 'IDEA' && params.resourceId) {
      ideaRow = await this.prisma.workspaceIdea
        .findUnique({
          where: { id: params.resourceId },
          include: {
            followers: { select: { userId: true } },
            sharedDepartments: { select: { departmentId: true } },
          },
        })
        .catch(() => null);
      if (ideaRow) {
        effectiveDeptId = effectiveDeptId || ideaRow.departmentId || null;
        effectiveProjId = effectiveProjId || ideaRow.projectId || null;
        if (types.has('TASK_CREATOR')) addCandidate(ideaRow.authorId, 'TASK_CREATOR');
        if (types.has('TASK_ASSIGNEE') && ideaRow.assigneeId) addCandidate(ideaRow.assigneeId, 'TASK_ASSIGNEE');
        if (types.has('ASSIGNED_APPROVER') && ideaRow.reviewerId) addCandidate(ideaRow.reviewerId, 'ASSIGNED_APPROVER');
        if (types.has('TASK_WATCHERS')) {
          for (const f of ideaRow.followers || []) addCandidate(f.userId, 'TASK_WATCHERS');
        }
      }
    }

    if (effectiveProjId || params.resourceType === 'PROJECT') {
      const pid = effectiveProjId || params.resourceId;
      projectRow = await this.prisma.project
        .findUnique({
          where: { id: pid },
          include: { members: { select: { userId: true, role: true } } },
        })
        .catch(() => null);
      if (projectRow) {
        if (types.has('PROJECT_OWNER')) addCandidate(projectRow.ownerId, 'PROJECT_OWNER');
        if (types.has('PROJECT_MANAGER')) {
          for (const m of projectRow.members || []) {
            if (m.role === 'MANAGER' || m.role === 'OWNER' || m.role === 'TEAM_LEAD') {
              addCandidate(m.userId, 'PROJECT_MANAGER');
            }
          }
        }
        if (types.has('PROJECT_MEMBERS')) {
          addCandidate(projectRow.ownerId, 'PROJECT_MEMBERS');
          for (const m of projectRow.members || []) addCandidate(m.userId, 'PROJECT_MEMBERS');
        }
      }
    }

    if (effectiveDeptId || params.resourceType === 'DEPARTMENT') {
      const did = effectiveDeptId || params.resourceId;
      const dept = await this.prisma.department
        .findUnique({
          where: { id: did },
          include: { members: { select: { userId: true, departmentRole: true } } },
        })
        .catch(() => null);
      if (dept) {
        if (types.has('DEPARTMENT_MANAGER')) {
          if (dept.managerId) addCandidate(dept.managerId, 'DEPARTMENT_MANAGER');
          for (const m of dept.members || []) {
            if (m.departmentRole === 'HEAD' || m.departmentRole === 'MANAGER') {
              addCandidate(m.userId, 'DEPARTMENT_MANAGER');
            }
          }
        }
        if (types.has('DEPARTMENT_MEMBERS')) {
          for (const m of dept.members || []) addCandidate(m.userId, 'DEPARTMENT_MEMBERS');
        }
      }
    }

    if (types.has('REPORTING_MANAGER') && params.workspaceId) {
      const subjectIds = new Set<string>([
        ...(params.targetUserId ? [params.targetUserId] : []),
        ...(taskRow?.primaryAssigneeId ? [taskRow.primaryAssigneeId] : []),
        ...(taskRow?.assignments || []).map((a: any) => a.userId),
      ]);
      if (subjectIds.size > 0) {
        const [employees, memberships] = await Promise.all([
          this.prisma.employee.findMany({
            where: { workspaceId: params.workspaceId, userId: { in: Array.from(subjectIds) } },
            select: { reportingManagerId: true },
          }),
          this.prisma.workspaceMembership.findMany({
            where: { workspaceId: params.workspaceId, userId: { in: Array.from(subjectIds) } },
            select: { reportingManagerId: true },
          }),
        ]);
        for (const e of employees) if (e.reportingManagerId) addCandidate(e.reportingManagerId, 'REPORTING_MANAGER');
        for (const m of memberships) if (m.reportingManagerId) addCandidate(m.reportingManagerId, 'REPORTING_MANAGER');
      }
    }

    if ((types.has('WORKSPACE_OWNER') || types.has('WORKSPACE_ADMINS') || types.has('SPECIFIC_ROLES')) && params.workspaceId) {
      const ws = await this.prisma.workspace
        .findUnique({ where: { id: params.workspaceId }, select: { ownerId: true } })
        .catch(() => null);
      if (types.has('WORKSPACE_OWNER') && ws?.ownerId) {
        addCandidate(ws.ownerId, 'WORKSPACE_OWNER');
      }
      if (types.has('WORKSPACE_ADMINS')) {
        if (ws?.ownerId) addCandidate(ws.ownerId, 'WORKSPACE_ADMINS');
        const admins = await this.prisma.workspaceMembership.findMany({
          where: {
            workspaceId: params.workspaceId,
            status: 'ACTIVE',
            memberType: { in: ['OWNER', 'ADMIN'] },
          },
          select: { userId: true },
        });
        for (const a of admins) addCandidate(a.userId, 'WORKSPACE_ADMINS');
      }
      if (types.has('SPECIFIC_ROLES') && params.specificRoleKeys?.length) {
        const roleMembers = await this.prisma.workspaceMembership.findMany({
          where: {
            workspaceId: params.workspaceId,
            status: 'ACTIVE',
            OR: [
              { memberType: { in: params.specificRoleKeys } },
              { role: { key: { in: params.specificRoleKeys } } },
            ],
          },
          select: { userId: true },
        });
        for (const rm of roleMembers) addCandidate(rm.userId, 'SPECIFIC_ROLES');
      }
    }

    if (candidateSources.size === 0) return [];

    // Apply self-suppression
    if (params.suppressSelf !== false && params.actorId) {
      const actorSources = candidateSources.get(params.actorId);
      if (actorSources && !actorSources.has('ACTOR')) {
        candidateSources.delete(params.actorId);
      }
    }
    if (candidateSources.size === 0) return [];

    const ids = Array.from(candidateSources.keys());
    const [users, memberships] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: ids }, deletedAt: null, status: 'ACTIVE' },
        select: {
          id: true,
          email: true,
          phoneNumber: true,
          displayName: true,
          timezone: true,
          locale: true,
          accountType: true,
        },
      }),
      params.workspaceId
        ? this.prisma.workspaceMembership.findMany({
            where: { workspaceId: params.workspaceId, userId: { in: ids }, status: 'ACTIVE' },
            select: {
              userId: true,
              memberType: true,
              scopedProjectIds: true,
              scopedTaskIds: true,
              expiresAt: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const memMap = new Map(memberships.map((m) => [m.userId, m]));
    const now = new Date();
    const projectMemberIds = new Set<string>(
      (projectRow?.members || []).map((m: any) => m.userId),
    );
    if (projectRow?.ownerId) projectMemberIds.add(projectRow.ownerId);

    const results: ResolvedRecipient[] = [];
    for (const u of users) {
      const mem = memMap.get(u.id);
      if (params.workspaceId && !params.allowExternalBypass) {
        if (!mem) continue;
        if (mem.expiresAt && mem.expiresAt <= now) continue;
      }

      // Privacy boundary 1: Private ideas are only visible to author, assignee, reviewer, followers
      if (ideaRow && ideaRow.visibility === 'PRIVATE') {
        const canSeePrivateIdea =
          ideaRow.authorId === u.id ||
          ideaRow.assigneeId === u.id ||
          ideaRow.reviewerId === u.id ||
          (ideaRow.followers || []).some((f: any) => f.userId === u.id);
        if (!canSeePrivateIdea) continue;
      }

      // Privacy boundary 2: Private / Restricted projects restrict non-members (unless workspace owner/admin)
      if (projectRow && (projectRow.visibility === 'PRIVATE' || projectRow.visibility === 'RESTRICTED')) {
        const isAdminOrOwner = mem?.memberType === 'OWNER' || mem?.memberType === 'ADMIN';
        if (!isAdminOrOwner && !projectMemberIds.has(u.id)) {
          // Also allow if directly assigned/watching the specific task
          const isTaskParticipant =
            taskRow &&
            (taskRow.createdBy === u.id ||
              taskRow.ownerId === u.id ||
              taskRow.primaryAssigneeId === u.id ||
              (taskRow.assignments || []).some((a: any) => a.userId === u.id) ||
              (taskRow.watchers || []).some((w: any) => w.userId === u.id));
          if (!isTaskParticipant) continue;
        }
      }

      // Privacy boundary 3: Scoped project/task guests/collaborators cannot receive events for out-of-scope resources
      if (mem?.scopedProjectIds && effectiveProjId) {
        try {
          const allowedP = JSON.parse(mem.scopedProjectIds) as string[];
          if (Array.isArray(allowedP) && allowedP.length > 0 && !allowedP.includes(effectiveProjId)) {
            continue;
          }
        } catch {
          // ignore
        }
      }
      if (mem?.scopedTaskIds && taskRow?.id) {
        try {
          const allowedT = JSON.parse(mem.scopedTaskIds) as string[];
          if (Array.isArray(allowedT) && allowedT.length > 0 && !allowedT.includes(taskRow.id)) {
            continue;
          }
        } catch {
          // ignore
        }
      }

      results.push({
        userId: u.id,
        email: u.email,
        phoneNumber: u.phoneNumber,
        displayName: u.displayName || u.email || u.phoneNumber || 'User',
        timezone: u.timezone || 'UTC',
        locale: u.locale || 'en',
        accountType: u.accountType || 'INTERNAL',
        sourceTypes: Array.from(candidateSources.get(u.id) || []),
      });
    }

    return results;
  }
}
