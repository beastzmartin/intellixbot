import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { resolveVisibleEmployeeUserIds } from '../../hr/services/employee-scope.helper';
import { DEFAULT_DISCLOSURE } from '../location-intel.constants';

export interface ModuleState {
  platformEnabled: boolean;
  workspaceAllowed: boolean;
  workspaceEnabled: boolean;
  /** All three: the module can be used in this workspace */
  active: boolean;
}

export type LiPermission =
  | PermissionKey.LOCATION_INTEL_LIVE_VIEW
  | PermissionKey.LOCATION_INTEL_HISTORY_VIEW
  | PermissionKey.LOCATION_INTEL_REPORTS_VIEW
  | PermissionKey.LOCATION_INTEL_REPORTS_EXPORT
  | PermissionKey.LOCATION_INTEL_EXCEPTIONS_REVIEW;

/**
 * Every Location Intelligence request goes through here: module availability (platform → workspace),
 * workspace membership, RBAC permission and the viewer's people scope. Nothing is cached across
 * requests except the platform row (5 s), so turning the module off takes effect at once.
 */
@Injectable()
export class LocationAccessService {
  private platformCache: { at: number; row: any } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
  ) {}

  async platformConfig(): Promise<any> {
    if (this.platformCache && Date.now() - this.platformCache.at < 5_000) return this.platformCache.row;
    const row = await createOnce(
      () => this.prisma.locationPlatformConfig.findUnique({ where: { id: 'global' } }),
      () => this.prisma.locationPlatformConfig.create({ data: { id: 'global' } }),
    );
    this.platformCache = { at: Date.now(), row };
    return row;
  }

  invalidatePlatformCache(): void {
    this.platformCache = null;
  }

  async moduleState(workspaceId: string): Promise<ModuleState> {
    const [platform, access, config] = await Promise.all([
      this.platformConfig(),
      this.prisma.locationWorkspaceAccess.findUnique({ where: { workspaceId } }),
      this.prisma.locationWorkspaceConfig.findUnique({ where: { workspaceId }, select: { enabled: true } }),
    ]);
    const platformEnabled = !!platform.enabled;
    const workspaceAllowed =
      platform.workspaceMode === 'ALL' ? access?.allowed !== false || access == null : access?.allowed === true;
    const workspaceEnabled = !!config?.enabled;
    return {
      platformEnabled,
      workspaceAllowed,
      workspaceEnabled,
      active: platformEnabled && workspaceAllowed && workspaceEnabled,
    };
  }

  /** Platform and workspace allow the module (it may still be switched off by the workspace). */
  async assertAvailable(workspaceId: string): Promise<ModuleState> {
    const state = await this.moduleState(workspaceId);
    if (!state.platformEnabled || !state.workspaceAllowed) {
      throw new ForbiddenException({
        code: 'LOCATION_MODULE_UNAVAILABLE',
        message: 'Location Intelligence is not available for this workspace. A platform administrator can enable it.',
      });
    }
    return state;
  }

  async assertActive(workspaceId: string): Promise<ModuleState> {
    const state = await this.assertAvailable(workspaceId);
    if (!state.workspaceEnabled) {
      throw new ForbiddenException({
        code: 'LOCATION_MODULE_DISABLED',
        message: 'Location Intelligence is turned off in this workspace.',
      });
    }
    return state;
  }

  /** Active workspace membership (WORKSPACE_READ), the floor for every request including self-view. */
  async assertMember(actorId: string, workspaceId: string): Promise<void> {
    await this.authz.assertPermission(actorId, PermissionKey.WORKSPACE_READ, { workspaceId });
  }

  async can(actorId: string, workspaceId: string, permission: PermissionKey): Promise<boolean> {
    return this.authz.can(actorId, permission, { workspaceId });
  }

  async assertPermission(actorId: string, workspaceId: string, permission: PermissionKey): Promise<void> {
    await this.authz.assertPermission(actorId, permission, { workspaceId });
  }

  /**
   * The people whose location data the actor may see for `permission`: `null` = everyone in the workspace.
   * Manager scope comes from reporting lines and managed departments (same helper as HR). With
   * managerVisibility = ADMINS_ONLY, only ALL-scope viewers see anyone but themselves.
   */
  async visibleUserIds(actorId: string, workspaceId: string, permission: LiPermission): Promise<string[] | null> {
    await this.authz.assertPermission(actorId, permission, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, permission, { workspaceId });
    const config = await this.prisma.locationWorkspaceConfig.findUnique({
      where: { workspaceId },
      select: { managerVisibility: true },
    });
    if (config?.managerVisibility === 'ADMINS_ONLY' && scope !== PermissionScope.ALL) return [actorId];
    const ids = await resolveVisibleEmployeeUserIds(this.prisma, actorId, workspaceId, scope);
    if (ids === null) return null;
    // Only people who are still active members of this workspace
    const active = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId, userId: { in: ids }, status: 'ACTIVE' },
      select: { userId: true },
    });
    return active.map((m) => m.userId);
  }

  async assertCanSee(
    actorId: string,
    workspaceId: string,
    permission: LiPermission,
    targetUserId: string,
  ): Promise<void> {
    if (actorId === targetUserId) {
      // Everyone may see their own data; no extra permission needed
      await this.assertMember(actorId, workspaceId);
      return;
    }
    const visible = await this.visibleUserIds(actorId, workspaceId, permission);
    if (visible !== null && !visible.includes(targetUserId)) {
      throw new ForbiddenException({
        code: 'LOCATION_SCOPE_FORBIDDEN',
        message: 'This person is outside the people whose location you are allowed to see.',
      });
    }
    const member = await this.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
      select: { status: true },
    });
    if (!member) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'This person is not in the workspace.' });
  }

  /** Workspace config, created with safe defaults (module off) on first read. */
  async workspaceConfig(workspaceId: string) {
    return createOnce(
      () => this.prisma.locationWorkspaceConfig.findUnique({ where: { workspaceId } }),
      () => this.prisma.locationWorkspaceConfig.create({ data: { workspaceId, disclosureText: DEFAULT_DISCLOSURE } }),
    );
  }

  async workspaceTimezone(workspaceId: string): Promise<string> {
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } });
    return ws?.timezone || 'UTC';
  }
}

/** Read, or create when missing; a concurrent creator winning the race is fine (unique violation → read again). */
async function createOnce<T>(read: () => Promise<T | null>, create: () => Promise<T>): Promise<T> {
  const existing = await read();
  if (existing) return existing;
  try {
    return await create();
  } catch (e: any) {
    if (e?.code !== 'P2002') throw e;
    const again = await read();
    if (!again) throw e;
    return again;
  }
}
