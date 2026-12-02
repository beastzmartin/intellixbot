import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';

export interface ChecklistItem {
  key: string;
  label: string;
  description: string;
  /** Web route; native clients map the key to their own screen. */
  href: string;
  done: boolean;
}

@Injectable()
export class ChecklistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
  ) {}

  async get(userId: string, workspaceId: string) {
    const hidden = { visible: false, items: [] as ChecklistItem[], completed: 0, total: 0 };
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    const [state, onboarding, workspace] = await Promise.all([
      this.prisma.userWorkspaceState.findUnique({
        where: { userId_workspaceId: { userId, workspaceId } },
        select: { checklistDismissedAt: true },
      }),
      this.prisma.userOnboarding.findUnique({
        where: { userId },
        select: { status: true, workspaceId: true },
      }),
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: {
          ownerId: true,
          type: true,
          industryType: true,
          workspaceSize: true,
          logoUrl: true,
        },
      }),
    ]);
    if (!workspace || state?.checklistDismissedAt) return hidden;
    const viaOnboarding =
      onboarding?.status === 'COMPLETED' && onboarding.workspaceId === workspaceId;
    if (!viaOnboarding) {
      // Owners also get it for a later workspace that is still empty
      if (workspace.ownerId !== userId || workspace.type === 'PERSONAL') return hidden;
      const [task, project] = await Promise.all([
        this.prisma.task.findFirst({
          where: { workspaceId, deletedAt: null },
          select: { id: true },
        }),
        this.prisma.project.findFirst({
          where: { workspaceId, deletedAt: null },
          select: { id: true },
        }),
      ]);
      if (task || project) return hidden;
    }

    const items = await this.items(userId, workspaceId, workspace);
    return {
      visible: items.length > 0,
      items,
      completed: items.filter((i) => i.done).length,
      total: items.length,
    };
  }

  private async items(
    userId: string,
    workspaceId: string,
    workspace: {
      type: string;
      industryType: string | null;
      workspaceSize: string | null;
      logoUrl: string | null;
    },
  ): Promise<ChecklistItem[]> {
    const can = (p: PermissionKey) => this.authz.can(userId, p, { workspaceId });
    const personal = workspace.type === 'PERSONAL';
    const [update, department, invite, project, task] = await Promise.all([
      can(PermissionKey.WORKSPACE_UPDATE),
      can(PermissionKey.DEPARTMENT_CREATE),
      can(PermissionKey.INVITATION_CREATE),
      can(PermissionKey.PROJECT_CREATE),
      can(PermissionKey.TASK_CREATE),
    ]);
    const found = async (q: Promise<{ id: string } | null>) => Boolean(await q);
    const items: ChecklistItem[] = [];

    if (update && !personal) {
      items.push({
        key: 'BUSINESS_PROFILE',
        label: 'Complete your business profile',
        description: 'Industry and team size shape your reports and defaults.',
        href: '/settings',
        done: Boolean(workspace.industryType && workspace.workspaceSize),
      });
      items.push({
        key: 'LOGO',
        label: 'Add your logo',
        description: 'It appears on reports and invitations.',
        href: '/settings',
        done: Boolean(workspace.logoUrl),
      });
    }
    if (department && !personal) {
      items.push({
        key: 'DEPARTMENT',
        label: 'Create a department',
        description: 'Group people and work by function.',
        href: '/departments',
        done: await found(
          this.prisma.department.findFirst({
            where: { workspaceId, deletedAt: null },
            select: { id: true },
          }),
        ),
      });
    }
    if (invite && !personal) {
      const [member, invitation] = await Promise.all([
        this.prisma.workspaceMembership.findFirst({
          where: { workspaceId, userId: { not: userId }, status: 'ACTIVE' },
          select: { id: true },
        }),
        this.prisma.invitation.findFirst({
          where: { workspaceId, status: { in: ['PENDING', 'SENT', 'DELIVERED', 'ACCEPTED'] } },
          select: { id: true },
        }),
      ]);
      items.push({
        key: 'INVITE',
        label: 'Invite your team',
        description: 'Send an invitation by email, WhatsApp or link.',
        href: '/people',
        done: Boolean(member || invitation),
      });
    }
    if (project) {
      items.push({
        key: 'PROJECT',
        label: 'Create a project',
        description: 'Keep related tasks, files and deadlines together.',
        href: '/projects',
        done: await found(
          this.prisma.project.findFirst({
            where: { workspaceId, createdBy: userId, deletedAt: null },
            select: { id: true },
          }),
        ),
      });
    }
    if (task) {
      items.push({
        key: 'TASK',
        label: 'Create a task',
        description: 'Capture something you need to get done.',
        href: '/my-tasks',
        done: await found(
          this.prisma.task.findFirst({
            where: { workspaceId, createdBy: userId, deletedAt: null },
            select: { id: true },
          }),
        ),
      });
      items.push({
        key: 'COMPLETE_TASK',
        label: 'Complete a task',
        description: 'Mark something as done to see progress move.',
        href: '/my-tasks',
        done: await found(
          this.prisma.task.findFirst({
            where: {
              workspaceId,
              deletedAt: null,
              completedAt: { not: null },
              OR: [{ createdBy: userId }, { assignments: { some: { userId } } }],
            },
            select: { id: true },
          }),
        ),
      });
    }
    const me = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { avatarUrl: true },
    });
    items.push({
      key: 'PHOTO',
      label: 'Add a profile photo',
      description: 'Help teammates recognize you.',
      href: '/account',
      done: Boolean(me?.avatarUrl),
    });
    return items;
  }

  async dismiss(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    const checklistDismissedAt = new Date();
    await this.prisma.userWorkspaceState.upsert({
      where: { userId_workspaceId: { userId, workspaceId } },
      create: { userId, workspaceId, checklistDismissedAt },
      update: { checklistDismissedAt },
    });
    return { dismissed: true };
  }
}
