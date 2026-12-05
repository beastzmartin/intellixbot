import { PrismaService } from '../../core/database/prisma.service';
import { SystemRoleKey } from '../rbac/constants/permissions.constant';

/** Who is looking: decides which fields, values and history entries may be shown. */
export interface FieldViewer {
  isOwner: boolean;
  hasMembership: boolean;
  roleKey: string | null;
  /** Guests and project collaborators see only fields shared with clients. */
  outside: boolean;
}

const OUTSIDE: string[] = [SystemRoleKey.GUEST, SystemRoleKey.PROJECT_COLLABORATOR];

export async function fieldViewer(
  prisma: PrismaService,
  userId: string,
  workspaceId: string,
): Promise<FieldViewer> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      ownerId: true,
      members: {
        where: { userId, status: 'ACTIVE' },
        select: { memberType: true, role: { select: { key: true } } },
      },
    },
  });
  const m = ws?.members[0];
  const roleKey = m?.role?.key || null;
  const isOwner = ws?.ownerId === userId;
  return {
    isOwner,
    hasMembership: Boolean(m),
    roleKey,
    outside: !isOwner && Boolean(m) && (OUTSIDE.includes(roleKey || '') || OUTSIDE.includes(m?.memberType || '')),
  };
}

const keys = (raw: string | null | undefined): string[] => {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
};

export function mayView(v: FieldViewer, f: { visibility: string; viewRoleKeys: string | null }): boolean {
  if (v.isOwner) return true;
  if (!v.hasMembership) return false;
  if (v.outside) return f.visibility === 'CLIENT_SHARED';
  const allowed = keys(f.viewRoleKeys);
  return allowed.length === 0 || (Boolean(v.roleKey) && allowed.includes(v.roleKey as string));
}

export function mayEdit(
  v: FieldViewer,
  f: { visibility: string; viewRoleKeys: string | null; editRoleKeys: string | null },
): boolean {
  if (!mayView(v, f)) return false;
  if (v.isOwner) return true;
  if (!v.hasMembership) return false;
  const allowed = keys(f.editRoleKeys);
  return allowed.length === 0 || (Boolean(v.roleKey) && allowed.includes(v.roleKey as string));
}

/** Removes the values of fields this person may not see from history entries of any feed. */
export async function maskFieldActivity<
  T extends {
    activityType: string;
    changedField: string | null;
    previousValue: string | null;
    newValue: string | null;
    metadata: string | null;
  },
>(prisma: PrismaService, userId: string, workspaceId: string, rows: T[]): Promise<T[]> {
  const touched = rows.filter((r) => r.activityType === 'task.custom_field.updated');
  if (touched.length === 0) return rows;
  const [viewer, fields] = await Promise.all([
    fieldViewer(prisma, userId, workspaceId),
    prisma.customField.findMany({
      where: { workspaceId },
      select: { id: true, name: true, visibility: true, viewRoleKeys: true },
    }),
  ]);
  if (viewer.isOwner) return rows;
  const byId = new Map(fields.map((f) => [f.id, f]));
  return rows.map((r) => {
    if (r.activityType !== 'task.custom_field.updated') return r;
    let id = '';
    try {
      id = JSON.parse(r.metadata || '{}').customFieldId || '';
    } catch {
      id = '';
    }
    // Entries written before the field id was recorded are matched by name
    const name = (r.changedField || '').replace(/^customField:/, '');
    const field = byId.get(id) || fields.find((f) => f.name === name);
    if (field ? mayView(viewer, field) : !viewer.outside) return r;
    return { ...r, changedField: 'customField', previousValue: null, newValue: null, metadata: null };
  });
}
