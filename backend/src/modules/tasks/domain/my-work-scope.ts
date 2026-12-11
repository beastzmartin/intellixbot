import { Prisma } from '@prisma/client';

/**
 * "My work" (UIX-024, P2-2): the one definition shared by the MY_WORK dashboard and the task
 * list's `mineMode=MY_WORK`, so a dashboard number and the list it opens always agree.
 *
 * A task is in my work when I am assigned to it (an assignment row or the primary assignee)
 * or I own it. Created-by-me and following are deliberately excluded: they are separate
 * task-list views ("Created by me", "Following") and are not counted on the dashboard.
 *
 * Callers add their own lifecycle filters (deleted, archived, status category, due dates)
 * on top; the dashboard and the list use the same ones for matching cards.
 */
export function myWorkTaskWhere(userId: string): Prisma.TaskWhereInput {
  return {
    OR: [{ assignments: { some: { userId } } }, { primaryAssigneeId: userId }, { ownerId: userId }],
  };
}

export function isMyWorkTask(
  t: {
    assignments?: Array<{ userId: string }> | null;
    primaryAssigneeId?: string | null;
    ownerId?: string | null;
  },
  userId: string,
): boolean {
  return (
    (t.assignments || []).some((a) => a.userId === userId) ||
    t.primaryAssigneeId === userId ||
    t.ownerId === userId
  );
}
