import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { PrismaService } from '../../../core/database/prisma.service';
import { resolveVisibleEmployeeUserIds } from '../../hr/services/employee-scope.helper';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';

/**
 * PHX-009: Resolves the set of user IDs whose task time entries the actor may inspect
 * under `TIME_TRACKING_READ` (OWN, TEAM, DEPARTMENT, or ALL).
 * Returns `null` when workspace-wide access (`ALL`) is granted.
 * The actor always retains visibility of their own time entries.
 */
export async function resolveVisibleTimeUserIds(
  prisma: PrismaService,
  authz: Pick<AuthorizationService, 'getEffectiveScope'>,
  actorId: string,
  workspaceId: string,
  devStore?: DevFallbackStore,
): Promise<Set<string> | null> {
  const scope =
    typeof authz?.getEffectiveScope === 'function'
      ? await authz.getEffectiveScope(actorId, PermissionKey.TIME_TRACKING_READ, { workspaceId })
      : PermissionScope.NO_ACCESS;
  if (scope === PermissionScope.NO_ACCESS) {
    return new Set([actorId]);
  }
  const visible = await resolveVisibleEmployeeUserIds(prisma, actorId, workspaceId, scope, devStore);
  return visible === null ? null : new Set([...visible, actorId]);
}
