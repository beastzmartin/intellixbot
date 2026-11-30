/**
 * The one definition of who may see an idea. Every read path (board, lists, detail, search, dashboard,
 * notifications, attachments) goes through these functions.
 *
 * PRIVATE      only the creator, administrators included.
 * WORKSPACE    everyone who holds idea.read.
 * DEPARTMENTS  creator, assignee, reviewer, members and managers of a shared department, administrators.
 */
import { Prisma } from '@prisma/client';

export interface IdeaViewer {
  userId: string;
  workspaceId: string;
  isOwner: boolean;
  isAdmin: boolean;
  /** Departments the viewer belongs to or manages */
  departmentIds: string[];
  managedDepartmentIds: string[];
}

export interface VisibilitySubject {
  workspaceId: string;
  authorId: string;
  visibility: string;
  assigneeId?: string | null;
  reviewerId?: string | null;
  sharedDepartments?: Array<{ departmentId: string }>;
}

export async function loadIdeaViewer(
  prisma: any,
  userId: string,
  workspaceId: string,
): Promise<IdeaViewer> {
  const [workspace, membership, memberships, managed] = await Promise.all([
    prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } }),
    prisma.workspaceMembership.findFirst({
      where: { workspaceId, userId, status: 'ACTIVE' },
      select: { departmentId: true, role: { select: { key: true } } },
    }),
    prisma.departmentMember.findMany({
      where: { userId, department: { workspaceId, deletedAt: null } },
      select: { departmentId: true, departmentRole: true },
    }),
    prisma.department.findMany({
      where: { workspaceId, managerId: userId, deletedAt: null },
      select: { id: true },
    }),
  ]);
  const isOwner = workspace?.ownerId === userId;
  const roleKey = membership?.role?.key;
  const managedIds = new Set<string>((managed || []).map((d: any) => d.id));
  const ids = new Set<string>(managedIds);
  for (const m of memberships || []) {
    ids.add(m.departmentId);
    if (m.departmentRole === 'HEAD' || m.departmentRole === 'MANAGER')
      managedIds.add(m.departmentId);
  }
  if (membership?.departmentId) ids.add(membership.departmentId);
  // Someone with no active membership and no ownership belongs to no department here
  const member = isOwner || Boolean(membership);
  return {
    userId,
    workspaceId,
    isOwner,
    isAdmin: isOwner || roleKey === 'OWNER' || roleKey === 'ADMIN',
    departmentIds: member ? [...ids] : [],
    managedDepartmentIds: member ? [...managedIds] : [],
  };
}

/** For summary surfaces: if membership cannot be resolved, show only own and workspace-wide ideas. */
export function loadIdeaViewerSafe(
  prisma: any,
  userId: string,
  workspaceId: string,
): Promise<IdeaViewer> {
  return loadIdeaViewer(prisma, userId, workspaceId).catch(() => ({
    userId,
    workspaceId,
    isOwner: false,
    isAdmin: false,
    departmentIds: [],
    managedDepartmentIds: [],
  }));
}

export function ideaVisibilityWhere(viewer: IdeaViewer): Prisma.WorkspaceIdeaWhereInput {
  return {
    workspaceId: viewer.workspaceId,
    deletedAt: null,
    OR: [
      { authorId: viewer.userId },
      { visibility: 'WORKSPACE' },
      {
        visibility: 'DEPARTMENTS',
        OR: [{ assigneeId: viewer.userId }, { reviewerId: viewer.userId }],
      },
      viewer.isAdmin
        ? { visibility: 'DEPARTMENTS' }
        : {
            visibility: 'DEPARTMENTS',
            sharedDepartments: { some: { departmentId: { in: viewer.departmentIds } } },
          },
    ],
  };
}

export function canViewIdea(viewer: IdeaViewer, idea: VisibilitySubject): boolean {
  if (idea.workspaceId !== viewer.workspaceId) return false;
  if (idea.authorId === viewer.userId) return true;
  if (idea.visibility === 'WORKSPACE') return true;
  if (idea.visibility !== 'DEPARTMENTS') return false;
  if (viewer.isAdmin || idea.assigneeId === viewer.userId || idea.reviewerId === viewer.userId)
    return true;
  return (idea.sharedDepartments || []).some((d) => viewer.departmentIds.includes(d.departmentId));
}
