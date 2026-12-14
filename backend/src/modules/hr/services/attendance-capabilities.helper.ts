import { ForbiddenException } from '@nestjs/common';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import type { AuthorizationService } from '../../rbac/services/authorization.service';
import type { EmployeesService } from './employees.service';

export type AttendanceCapability =
  | 'operations'
  | 'fieldWorkforce'
  | 'settings'
  | 'approvals'
  | 'export'
  | 'evidenceView'
  | 'evidenceManage'
  | 'devices';

/**
 * Which permission opens which part of Attendance. `attendance.view` opens none of them: it only says whose records a
 * person may read. `attendance.manage` stays the administrator permission for existing roles; the narrower keys let a
 * workspace hand out one part without the rest.
 */
export const ATTENDANCE_CAPABILITY_PERMISSIONS: Record<AttendanceCapability, PermissionKey[]> = {
  operations: [PermissionKey.ATTENDANCE_EDIT, PermissionKey.ATTENDANCE_MANAGE],
  fieldWorkforce: [PermissionKey.ATTENDANCE_FIELD_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
  settings: [PermissionKey.ATTENDANCE_SETTINGS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
  approvals: [PermissionKey.ATTENDANCE_APPROVE, PermissionKey.ATTENDANCE_MANAGE],
  export: [PermissionKey.ATTENDANCE_EXPORT],
  // Approvers have to see the evidence they decide about, inside their approval scope
  evidenceView: [
    PermissionKey.ATTENDANCE_EVIDENCE_VIEW,
    PermissionKey.ATTENDANCE_EVIDENCE_MANAGE,
    PermissionKey.ATTENDANCE_MANAGE,
    PermissionKey.ATTENDANCE_APPROVE,
  ],
  evidenceManage: [PermissionKey.ATTENDANCE_EVIDENCE_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
  devices: [PermissionKey.ATTENDANCE_DEVICES_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
};

const WIDTH: PermissionScope[] = [PermissionScope.NO_ACCESS, PermissionScope.OWN, PermissionScope.TEAM, PermissionScope.DEPARTMENT, PermissionScope.ALL];
const width = (scope: PermissionScope) => {
  const at = WIDTH.indexOf(scope);
  // Project and assignment scopes say nothing about employees: they never reach further than the person's own record
  return at >= 0 ? at : WIDTH.indexOf(PermissionScope.OWN);
};

export interface AttendanceGrant {
  permissionKey: PermissionKey;
  scope: PermissionScope;
}

/** The widest scope in which the person holds the capability, or null. */
export async function findAttendanceGrant(
  authz: AuthorizationService,
  actorId: string,
  workspaceId: string,
  capability: AttendanceCapability,
): Promise<AttendanceGrant | null> {
  let best: AttendanceGrant | null = null;
  for (const permissionKey of ATTENDANCE_CAPABILITY_PERMISSIONS[capability]) {
    if (!(await authz.can(actorId, permissionKey, { workspaceId }))) continue;
    const scope = await authz.getEffectiveScope(actorId, permissionKey, { workspaceId });
    if (!best || width(scope) > width(best.scope)) best = { permissionKey, scope };
  }
  return best && best.scope !== PermissionScope.NO_ACCESS ? best : null;
}

export async function assertAttendanceCapability(
  authz: AuthorizationService,
  actorId: string,
  workspaceId: string,
  capability: AttendanceCapability,
  options?: { workspaceWide?: boolean },
): Promise<AttendanceGrant> {
  const grant = await findAttendanceGrant(authz, actorId, workspaceId, capability);
  if (!grant) {
    // Same refusal, audit trail and plan explanation as every other permission check
    await authz.assertPermission(actorId, ATTENDANCE_CAPABILITY_PERMISSIONS[capability][0], { workspaceId });
    throw new ForbiddenException({ code: 'ATTENDANCE_CAPABILITY_REQUIRED', message: 'You do not have access to this part of Attendance.', capability });
  }
  if (options?.workspaceWide && grant.scope !== PermissionScope.ALL) {
    throw new ForbiddenException({
      code: 'ATTENDANCE_WORKSPACE_SCOPE_REQUIRED',
      message: 'This action affects the whole workspace and needs workspace-wide access.',
      capability,
    });
  }
  return grant;
}

/** Whose evidence (selfies, GPS, devices, risk signals) the actor may read. Their own is always included. */
export async function resolveEvidenceEmployeeIds(
  authz: AuthorizationService,
  employees: EmployeesService,
  actorId: string,
  workspaceId: string,
  capabilities: AttendanceCapability[] = ['evidenceView'],
): Promise<string[] | null> {
  const ids = new Set<string>(
    (await employees.getVisibleEmployeeIdsForScope(actorId, workspaceId, PermissionScope.OWN)) || [],
  );
  for (const capability of capabilities) {
    const grant = await findAttendanceGrant(authz, actorId, workspaceId, capability);
    if (!grant) continue;
    const visible = await employees.getVisibleEmployeeIdsForScope(actorId, workspaceId, grant.scope);
    if (visible === null) return null;
    visible.forEach((id) => ids.add(id));
  }
  return [...ids];
}

/** What the signed-in person may do in Attendance. Web and Mobile show or hide screens from this; every endpoint checks again. */
export async function describeAttendanceCapabilities(authz: AuthorizationService, actorId: string, workspaceId: string) {
  const [canView, canCreate, viewScope] = await Promise.all([
    authz.can(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId }),
    authz.can(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId }),
    authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId }),
  ]);
  const reach = canView ? width(viewScope) : 0;
  const grants = {} as Record<AttendanceCapability, { allowed: boolean; scope: PermissionScope }>;
  for (const capability of Object.keys(ATTENDANCE_CAPABILITY_PERMISSIONS) as AttendanceCapability[]) {
    const grant = await findAttendanceGrant(authz, actorId, workspaceId, capability);
    grants[capability] = { allowed: Boolean(grant), scope: grant?.scope ?? PermissionScope.NO_ACCESS };
  }
  return {
    personal: { allowed: canView || canCreate, canPunch: canCreate },
    team: { allowed: reach >= width(PermissionScope.TEAM) },
    department: { allowed: reach >= width(PermissionScope.DEPARTMENT) },
    workspace: { allowed: viewScope === PermissionScope.ALL && canView },
    reports: { allowed: reach >= width(PermissionScope.TEAM), scope: canView ? viewScope : PermissionScope.NO_ACCESS },
    ...grants,
  };
}
