import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { OutboxService } from '../../events/services/outbox.service';

@Injectable()
export class ProjectProgressService {
  private readonly logger = new Logger(ProjectProgressService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  /**
   * Centralized progress recalculation for a project and its milestones.
   *
   * Rules enforced:
   * - Excludes cancelled, soft-deleted, and archived tasks from default calculation.
   * - Avoids double-counting tasks & subtasks by evaluating root project tasks (parentTaskId = null).
   * - Projects with zero eligible tasks yield 0% progress.
   * - Supports TASK_COUNT (default), MILESTONE_BASED, and WEIGHTED modes.
   * - Never silently overrides a manually controlled project status unless autoCompleteOn100 is enabled.
   */
  async recalculateProjectProgress(projectId: string | null | undefined): Promise<{
    progress: number;
    totalEligibleTasks: number;
    completedEligibleTasks: number;
  }> {
    if (!projectId) {
      return { progress: 0, totalEligibleTasks: 0, completedEligibleTasks: 0 };
    }

    if (this.devStore?.isDevModeActive() && this.devStore.projects.has(projectId)) {
      return this.recalculateInDevStore(projectId);
    }

    if (
      typeof this.prisma.project?.findUnique !== 'function' ||
      typeof this.prisma.task?.findMany !== 'function'
    ) {
      return { progress: 0, totalEligibleTasks: 0, completedEligibleTasks: 0 };
    }

    let project: any;
    let tasks: any[];
    try {
      project = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: {
          id: true,
          workspaceId: true,
          status: true,
          progressStatus: true,
          progressCalculationMode: true,
          progress: true,
          dueDate: true,
          progressMode: true,
          autoCompleteOn100: true,
          deletedAt: true,
        },
      });

      if (!project || project.deletedAt) {
        return { progress: 0, totalEligibleTasks: 0, completedEligibleTasks: 0 };
      }

      // Fetch all non-deleted, non-archived tasks in this project
      tasks = await this.prisma.task.findMany({
        where: {
          projectId,
          deletedAt: null,
          isArchived: false,
        },
        select: {
          id: true,
          parentTaskId: true,
          milestoneId: true,
          weight: true,
          dueDate: true,
          approvalStatus: true,
          requiresClientApproval: true,
          clientApprovalStatus: true,
          status: {
            select: { category: true },
          },
          approvalRequests: {
            select: { status: true },
          },
        },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err) && this.devStore.projects.has(projectId)) {
        return this.recalculateInDevStore(projectId);
      }
      throw err;
    }

    // Exclude CANCELLED tasks from denominator
    const nonCancelled = tasks.filter((t) => t.status?.category !== 'CANCELLED');

    // Prevent double-counting: evaluate top-level tasks (root tasks inside project)
    const nonCancelledIds = new Set(nonCancelled.map((t) => t.id));
    const eligibleTasks = nonCancelled.filter(
      (t) => !t.parentTaskId || !nonCancelledIds.has(t.parentTaskId),
    );

    const isTaskCompleted = (t: any): boolean => {
      if (t.status?.category !== 'DONE') return false;
      const hasPendingApprovalStatus = ['PENDING', 'PENDING_APPROVAL', 'IN_REVIEW', 'CHANGES_REQUESTED'].includes(
        String(t.approvalStatus || ''),
      );
      const hasPendingInternalApproval =
        hasPendingApprovalStatus ||
        (Array.isArray(t.approvalRequests) &&
          t.approvalRequests.some((ar: any) =>
            ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'].includes(ar.status),
          ));
      const awaitingClientApproval =
        Boolean(t.requiresClientApproval) && t.clientApprovalStatus !== 'APPROVED';
      return !hasPendingInternalApproval && !awaitingClientApproval;
    };

    const totalEligibleTasks = eligibleTasks.length;
    const completedEligibleTasks = eligibleTasks.filter(isTaskCompleted).length;

    // Respect Manual Progress Calculation Mode without overwriting manual percentage
    if ((project as any).progressCalculationMode === 'MANUAL') {
      return {
        progress: project.progress ?? 0,
        totalEligibleTasks,
        completedEligibleTasks,
      };
    }

    // Recalculate milestones first if model exists
    const milestones =
      typeof this.prisma.milestone?.findMany === 'function'
        ? await this.prisma.milestone.findMany({
            where: { projectId },
            select: { id: true, status: true, targetDate: true },
          })
        : [];

    const milestoneProgressValues: number[] = [];
    for (const ms of milestones) {
      const msTasks = nonCancelled.filter((t) => t.milestoneId === ms.id);
      const msTaskIds = new Set(msTasks.map((t) => t.id));
      const eligibleMsTasks = msTasks.filter(
        (t) => !t.parentTaskId || !msTaskIds.has(t.parentTaskId),
      );

      let msProgress = 0;
      if (eligibleMsTasks.length > 0) {
        const msDone = eligibleMsTasks.filter(isTaskCompleted).length;
        msProgress = Math.round((msDone / eligibleMsTasks.length) * 100);
      } else if (ms.status === 'COMPLETED' || ms.status === 'ACHIEVED') {
        msProgress = 100;
      }

      milestoneProgressValues.push(msProgress);

      if (typeof this.prisma.milestone?.update === 'function') {
        await this.prisma.milestone
          .update({
            where: { id: ms.id },
            data: { progress: msProgress },
          })
          .catch(() => {});
      }
    }

    let progress = 0;
    const mode = project.progressMode || 'TASK_COUNT';

    if (mode === 'MILESTONE_BASED' && milestoneProgressValues.length > 0) {
      const sum = milestoneProgressValues.reduce((acc, v) => acc + v, 0);
      progress = Math.round(sum / milestoneProgressValues.length);
    } else if (mode === 'WEIGHTED' && totalEligibleTasks > 0) {
      const totalWeight = eligibleTasks.reduce((acc, t) => acc + (t.weight || 1), 0);
      const doneWeight = eligibleTasks
        .filter(isTaskCompleted)
        .reduce((acc, t) => acc + (t.weight || 1), 0);
      progress = totalWeight > 0 ? Math.round((doneWeight / totalWeight) * 100) : 0;
    } else if (totalEligibleTasks > 0) {
      progress = Math.round((completedEligibleTasks / totalEligibleTasks) * 100);
    }

    const updateData: Record<string, any> = { progress };
    if ('progressStatus' in project) {
      const now = new Date();
      const overdueCount = eligibleTasks.filter(
        (t: any) => !isTaskCompleted(t) && t.dueDate && new Date(t.dueDate) < now,
      ).length;
      const inProgressCount = eligibleTasks.filter(
        (t: any) => t.status?.category === 'ACTIVE',
      ).length;
      const projectOverdue =
        project.dueDate &&
        new Date(project.dueDate) < now &&
        !['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(project.status);

      let computedHealth = 'NOT_STARTED';
      if (totalEligibleTasks > 0 && completedEligibleTasks === totalEligibleTasks && progress === 100) {
        computedHealth = 'COMPLETED';
      } else if (projectOverdue || overdueCount >= Math.max(2, Math.ceil(totalEligibleTasks * 0.25))) {
        computedHealth = 'DELAYED';
      } else if (overdueCount > 0) {
        computedHealth = 'AT_RISK';
      } else if (completedEligibleTasks > 0 || inProgressCount > 0) {
        computedHealth = progress >= 25 ? 'ON_TRACK' : 'IN_PROGRESS';
      }
      updateData.progressStatus = computedHealth;
    }

    if (
      project.autoCompleteOn100 &&
      progress === 100 &&
      totalEligibleTasks > 0 &&
      completedEligibleTasks === totalEligibleTasks &&
      !['COMPLETED', 'ARCHIVED', 'CANCELLED'].includes(project.status)
    ) {
      updateData.status = 'COMPLETED';
    }

    await this.prisma.project
      .update({
        where: { id: projectId },
        data: updateData,
      })
      .catch((err) => {
        this.logger.warn(`Failed to persist project progress for ${projectId}: ${err.message}`);
      });

    if (updateData.status === 'COMPLETED') {
      await this.outboxService?.recordEvent({
        eventType: 'project.completed',
        workspaceId: project.workspaceId,
        resourceType: 'project',
        resourceId: projectId,
        resourceVersion: 1,
        data: { projectId, progress: 100, autoCompleted: true },
      });
    }

    return { progress, totalEligibleTasks, completedEligibleTasks };
  }

  /**
   * Recalculates a single milestone's progress and then its parent project's progress.
   */
  async recalculateMilestoneProgress(milestoneId: string | null | undefined): Promise<number> {
    if (!milestoneId || typeof this.prisma.milestone?.findUnique !== 'function') return 0;

    const milestone = await this.prisma.milestone.findUnique({
      where: { id: milestoneId },
      select: { id: true, projectId: true },
    });
    if (!milestone) return 0;

    await this.recalculateProjectProgress(milestone.projectId);
    if (this.devStore?.isDevModeActive() && this.devStore.projects.has(milestone.projectId)) {
      const msList = this.devStore.milestones.get(milestone.projectId) || [];
      const found = msList.find((m: any) => m.id === milestoneId);
      return found?.progress ?? 0;
    }
    const updated = await this.prisma.milestone.findUnique({
      where: { id: milestoneId },
      select: { progress: true },
    });
    return updated?.progress ?? 0;
  }

  private async recalculateInDevStore(projectId: string) {
    const project = this.devStore!.projects.get(projectId);
    if (!project || project.deletedAt) {
      return { progress: 0, totalEligibleTasks: 0, completedEligibleTasks: 0 };
    }
    const tasks = Array.from(this.devStore!.tasks.values()).filter(
      (t) => t.projectId === projectId && !t.deletedAt && !t.isArchived,
    );
    const nonCancelled = tasks.filter((t) => t.status?.category !== 'CANCELLED');
    const nonCancelledIds = new Set(nonCancelled.map((t) => t.id));
    const eligibleTasks = nonCancelled.filter(
      (t) => !t.parentTaskId || !nonCancelledIds.has(t.parentTaskId),
    );
    const isTaskDone = (t: any) => {
      if (t.status?.category !== 'DONE') return false;
      const pendingApproval = ['PENDING', 'PENDING_APPROVAL', 'IN_REVIEW', 'CHANGES_REQUESTED'].includes(
        String(t.approvalStatus || ''),
      );
      const pendingReq = Array.from(this.devStore!.approvals.values()).some(
        (ar) => ar.taskId === t.id && ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'].includes(ar.status),
      );
      const pendingClient = Boolean(t.requiresClientApproval) && t.clientApprovalStatus !== 'APPROVED';
      return !pendingApproval && !pendingReq && !pendingClient;
    };

    const totalEligibleTasks = eligibleTasks.length;
    const completedEligibleTasks = eligibleTasks.filter(isTaskDone).length;

    if (project.progressCalculationMode === 'MANUAL') {
      return { progress: project.progress ?? 0, totalEligibleTasks, completedEligibleTasks };
    }

    const milestones = this.devStore!.milestones.get(projectId) || [];
    const msVals: number[] = [];
    for (const ms of milestones) {
      const msTasks = nonCancelled.filter((t) => t.milestoneId === ms.id);
      const msIds = new Set(msTasks.map((t) => t.id));
      const eligMs = msTasks.filter((t) => !t.parentTaskId || !msIds.has(t.parentTaskId));
      const msProg =
        eligMs.length > 0
          ? Math.round((eligMs.filter(isTaskDone).length / eligMs.length) * 100)
          : ms.status === 'COMPLETED' || ms.status === 'ACHIEVED'
            ? 100
            : 0;
      ms.progress = msProg;
      msVals.push(msProg);
    }

    let progress = 0;
    const mode = project.progressMode || 'TASK_COUNT';
    if (mode === 'MILESTONE_BASED' && msVals.length > 0) {
      progress = Math.round(msVals.reduce((a, b) => a + b, 0) / msVals.length);
    } else if (mode === 'WEIGHTED' && totalEligibleTasks > 0) {
      const totW = eligibleTasks.reduce((a, t) => a + (t.weight || 1), 0);
      const doneW = eligibleTasks.filter(isTaskDone).reduce((a, t) => a + (t.weight || 1), 0);
      progress = totW > 0 ? Math.round((doneW / totW) * 100) : 0;
    } else if (totalEligibleTasks > 0) {
      progress = Math.round((completedEligibleTasks / totalEligibleTasks) * 100);
    }

    project.progress = progress;
    const now = new Date();
    const overdueCount = eligibleTasks.filter(
      (t) => !isTaskDone(t) && t.dueDate && new Date(t.dueDate) < now,
    ).length;
    const inProgCount = eligibleTasks.filter((t) => t.status?.category === 'ACTIVE').length;
    if (totalEligibleTasks > 0 && completedEligibleTasks === totalEligibleTasks && progress === 100) {
      project.progressStatus = 'COMPLETED';
    } else if (overdueCount > 0) {
      project.progressStatus = overdueCount >= Math.max(2, Math.ceil(totalEligibleTasks * 0.25)) ? 'DELAYED' : 'AT_RISK';
    } else if (completedEligibleTasks > 0 || inProgCount > 0) {
      project.progressStatus = progress >= 25 ? 'ON_TRACK' : 'IN_PROGRESS';
    } else {
      project.progressStatus = 'NOT_STARTED';
    }

    if (
      project.autoCompleteOn100 &&
      progress === 100 &&
      totalEligibleTasks > 0 &&
      completedEligibleTasks === totalEligibleTasks &&
      !['COMPLETED', 'ARCHIVED', 'CANCELLED'].includes(project.status)
    ) {
      project.status = 'COMPLETED';
      await this.outboxService?.recordEvent({
        eventType: 'project.completed',
        workspaceId: project.workspaceId,
        resourceType: 'project',
        resourceId: projectId,
        resourceVersion: 1,
        data: { projectId, progress: 100, autoCompleted: true },
      });
    }

    return { progress, totalEligibleTasks, completedEligibleTasks };
  }
}
