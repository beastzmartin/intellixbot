import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PRIVILEGED_PERMISSION_KEYS } from '../../auth/auth.constants';
import { AuthorizationService } from './authorization.service';
import {
  PERMISSION_DEFINITIONS,
  SystemRoleKey,
  ORGANIZATION_ROLE_PERMISSIONS,
  WORKSPACE_ROLE_PERMISSIONS,
  OWNER_ONLY_PERMISSIONS,
  PermissionKey,
  PermissionScope,
  getDefaultRolePermissionScope,
} from '../constants/permissions.constant';
import { RETIRED_ROLE_PERMISSIONS } from '../constants/team-access.constant';

const RBAC_BASELINE_SETTING_KEY = 'rbac.system_role_baseline.v1';
const RBAC_SYNC_SKIPS_SETTING_KEY = 'rbac.system_role_sync_skips.v1';

export interface SeedRbacOptions {
  rolePermissions?: Partial<Record<SystemRoleKey, PermissionKey[]>>;
  retiredRolePermissions?: Partial<Record<SystemRoleKey, PermissionKey[]>>;
  defaultScopeResolver?: (roleKey: string, permKey: string) => PermissionScope;
}

@Injectable()
export class RbacSeedService implements OnModuleInit {
  private readonly logger = new Logger(RbacSeedService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly authz?: AuthorizationService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async onModuleInit() {
    try {
      await this.seedPermissionsAndRoles();
    } catch (error) {
      this.logger.warn(`Deferred RBAC seeding: ${(error as Error).message}`);
    }
  }

  /**
   * Sensitive/privileged permissions that must NEVER be silently granted to already-customized
   * or cloned workspace roles during system role synchronization.
   */
  isSensitiveSyncPermission(key: string): boolean {
    if (PRIVILEGED_PERMISSION_KEYS.has(key)) return true;
    if (OWNER_ONLY_PERMISSIONS.includes(key as PermissionKey)) return true;
    return (
      /\.(delete|export|manage|approve|override|disburse|purge|security|settings|roles|billing)$/i.test(
        key,
      ) ||
      /^(hrms|billing|payroll|roles|permissions|audit|location_intel\.(live|history|exceptions|settings))/i.test(
        key,
      )
    );
  }

  private async readJsonSetting<T>(key: string, fallback: T): Promise<T> {
    if (typeof (this.prisma as any).systemSetting?.findUnique !== 'function') {
      return fallback;
    }
    try {
      const row = await (this.prisma as any).systemSetting.findUnique({ where: { key } });
      if (!row?.value) return fallback;
      const parsed = JSON.parse(row.value);
      return (parsed && typeof parsed === 'object' ? parsed : fallback) as T;
    } catch {
      return fallback;
    }
  }

  private async writeJsonSetting(key: string, value: unknown, description: string): Promise<void> {
    if (typeof (this.prisma as any).systemSetting?.upsert !== 'function') return;
    await (this.prisma as any).systemSetting
      .upsert({
        where: { key },
        create: { key, value: JSON.stringify(value), description },
        update: { value: JSON.stringify(value), description },
      })
      .catch(() => null);
  }

  private parseAuditJson(raw?: string | null): any {
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  /**
   * Idempotently seeds standard system permissions, system roles, and role-permission mappings with scopes,
   * and safely synchronizes cloned workspace system roles while preserving explicit customer overrides.
   */
  async seedPermissionsAndRoles(options: SeedRbacOptions = {}): Promise<void> {
    const scopeFor = options.defaultScopeResolver || getDefaultRolePermissionScope;

    // 1. Seed Permissions Catalog
    for (const def of PERMISSION_DEFINITIONS) {
      await this.prisma.permission.upsert({
        where: { key: def.key },
        create: {
          key: def.key,
          name: def.name,
          description: def.description,
          category: def.category,
        },
        update: {
          name: def.name,
          description: def.description,
          category: def.category,
        },
      });
    }

    const allPermissions = await this.prisma.permission.findMany();
    const permMap = new Map<string, string>(allPermissions.map((p) => [p.key, p.id]));
    const prevBaselineMap = await this.readJsonSetting<Record<string, Record<string, PermissionScope>>>(
      RBAC_BASELINE_SETTING_KEY,
      {},
    );
    const prevSkipNotices = await this.readJsonSetting<Record<string, string[]>>(
      RBAC_SYNC_SKIPS_SETTING_KEY,
      {},
    );
    const nextSkipNotices: Record<string, string[]> = { ...prevSkipNotices };
    let skipNoticesChanged = false;

    const roleDisplayName = (roleKey: SystemRoleKey, scope: 'ORGANIZATION' | 'WORKSPACE') => {
      if (scope === 'WORKSPACE' && roleKey === SystemRoleKey.MEMBER) {
        return 'Employee / Member';
      }
      if (roleKey === SystemRoleKey.PROJECT_COLLABORATOR) {
        return scope === 'WORKSPACE' ? 'Project Collaborator' : 'Organization Collaborator';
      }
      const prefix = scope === 'ORGANIZATION' ? 'Organization' : 'Workspace';
      const specialNames: Partial<Record<SystemRoleKey, string>> = {
        [SystemRoleKey.DEPARTMENT_HEAD]: 'Department Head',
        [SystemRoleKey.PROJECT_MANAGER]: 'Project Manager',
        [SystemRoleKey.HR_ADMIN]: 'HR Admin',
        [SystemRoleKey.HR_MANAGER]: 'HR Manager',
        [SystemRoleKey.HR_EXECUTIVE]: 'HR Executive',
        [SystemRoleKey.PAYROLL_MANAGER]: 'Payroll Manager',
        [SystemRoleKey.REPORTING_MANAGER]: 'Reporting Manager',
      };
      if (specialNames[roleKey]) {
        return specialNames[roleKey]!;
      }
      return `${prefix} ${roleKey.charAt(0) + roleKey.slice(1).toLowerCase()}`;
    };

    // 2. Seed Global Organization System Roles
    for (const roleKey of Object.values(SystemRoleKey)) {
      if (ORGANIZATION_ROLE_PERMISSIONS[roleKey].length === 0) continue; // workspace-only role
      const existing = await this.prisma.role.findFirst({
        where: {
          key: roleKey,
          scope: 'ORGANIZATION',
          organizationId: null,
          workspaceId: null,
        },
      });

      let roleId = existing?.id;
      if (!existing) {
        const created = await this.prisma.role.create({
          data: {
            name: roleDisplayName(roleKey, 'ORGANIZATION'),
            key: roleKey,
            description: `Default system ${roleKey} role for organizations`,
            scope: 'ORGANIZATION',
            isSystemRole: true,
            isProtected: true,
          },
        });
        roleId = created.id;
      }

      const targetKeys = ORGANIZATION_ROLE_PERMISSIONS[roleKey] || [];
      await this.syncGlobalRolePermissions(roleId!, roleKey, targetKeys, permMap, scopeFor);
    }

    // 3. Seed Global Workspace System Roles & build next baseline map
    const nextBaselineMap: Record<string, Record<string, PermissionScope>> = {};
    const changedWorkspaceIds = new Set<string>();

    for (const roleKey of Object.values(SystemRoleKey)) {
      const existing = await this.prisma.role.findFirst({
        where: {
          key: roleKey,
          scope: 'WORKSPACE',
          organizationId: null,
          workspaceId: null,
        },
      });

      let roleId = existing?.id;
      if (!existing) {
        const created = await this.prisma.role.create({
          data: {
            name: roleDisplayName(roleKey, 'WORKSPACE'),
            key: roleKey,
            description: `Default system ${roleKey} role for workspaces`,
            scope: 'WORKSPACE',
            isSystemRole: true,
            isProtected: true,
          },
        });
        roleId = created.id;
      }

      const targetKeys = options.rolePermissions?.[roleKey] || WORKSPACE_ROLE_PERMISSIONS[roleKey] || [];
      const targetBaseline: Record<string, PermissionScope> = {};
      for (const k of targetKeys) {
        targetBaseline[k] = scopeFor(roleKey, k);
      }
      nextBaselineMap[roleKey] = targetBaseline;

      await this.syncGlobalRolePermissions(
        roleId!,
        roleKey,
        targetKeys,
        permMap,
        scopeFor,
        prevBaselineMap[roleKey],
      );

      const retiredKeys = new Set<PermissionKey>([
        ...(RETIRED_ROLE_PERMISSIONS[roleKey] || []),
        ...(options.retiredRolePermissions?.[roleKey] || []),
      ]);
      const prevBaseline = prevBaselineMap[roleKey];
      if (prevBaseline) {
        for (const prevKey of Object.keys(prevBaseline)) {
          if (!(prevKey in targetBaseline)) {
            retiredKeys.add(prevKey as PermissionKey);
          }
        }
      }

      const retired = Array.from(retiredKeys)
        .map((key) => permMap.get(key))
        .filter((id): id is string => Boolean(id));
      if (retired.length > 0) {
        await this.prisma.rolePermission.deleteMany({
          where: { roleId: roleId!, permissionId: { in: retired } },
        });
      }
    }

    // 4. Safely synchronize cloned workspace system roles (preserving customer customizations, never granting sensitive perms)
    if (typeof (this.prisma as any).role?.findMany === 'function') {
      const clonedRoles = await (this.prisma as any).role.findMany({
        where: {
          scope: 'WORKSPACE',
          workspaceId: { not: null },
          isSystemRole: true,
        },
        include: {
          permissions: { include: { permission: true } },
        },
      });

      for (const cloned of clonedRoles || []) {
        const roleKey = cloned.key as SystemRoleKey;
        if (!cloned.workspaceId || !(roleKey in SystemRoleKey) || roleKey === SystemRoleKey.OWNER) {
          continue;
        }

        const targetKeys = options.rolePermissions?.[roleKey] || WORKSPACE_ROLE_PERMISSIONS[roleKey] || [];
        const targetBaseline = nextBaselineMap[roleKey] || {};
        const prevBaseline = prevBaselineMap[roleKey] || null;
        const hasPriorBaseline = Boolean(prevBaseline && Object.keys(prevBaseline).length > 0);

        // Determine explicit customer overrides from role audit history (if recorded)
        let latestRoleAudit: any = null;
        if (typeof (this.prisma as any).auditLog?.findFirst === 'function') {
          latestRoleAudit = await (this.prisma as any).auditLog
            .findFirst({
              where: {
                workspaceId: cloned.workspaceId,
                resourceType: 'role',
                resourceId: cloned.id,
                action: { in: ['role.updated', 'role.reset_to_default'] },
              },
              orderBy: { createdAt: 'desc' },
            })
            .catch(() => null);
        }

        const auditMeta =
          latestRoleAudit?.action === 'role.updated'
            ? this.parseAuditJson(latestRoleAudit.metadata)
            : null;
        const explicitlyRemovedKeys = new Set<string>(auditMeta?.removedDefaultKeys || []);
        const explicitlyAddedKeys = new Set<string>(auditMeta?.customAddedKeys || []);
        const explicitlyCustomScopeKeys = new Set<string>(auditMeta?.customScopeKeys || []);

        const currentByKey = new Map<
          string,
          { id?: string; permissionId: string; scope: PermissionScope; granted: boolean }
        >();
        for (const rp of cloned.permissions || []) {
          const pKey = rp.permission?.key;
          if (!pKey) continue;
          currentByKey.set(pKey, {
            id: rp.id,
            permissionId: rp.permissionId,
            scope: (rp.scope as PermissionScope) || scopeFor(roleKey, pKey),
            granted: rp.granted !== false && rp.scope !== PermissionScope.NO_ACCESS,
          });
        }

        const addedKeys: string[] = [];
        const updatedScopeKeys: string[] = [];
        const removedRetiredKeys: string[] = [];
        const skippedSensitiveKeys: string[] = [];

        // 4a. Clean retired permissions unless explicitly custom-added by the customer
        const retiredSet = new Set<string>([
          ...(RETIRED_ROLE_PERMISSIONS[roleKey] || []),
          ...(options.retiredRolePermissions?.[roleKey] || []),
        ]);
        if (hasPriorBaseline && prevBaseline) {
          for (const prevKey of Object.keys(prevBaseline)) {
            if (!(prevKey in targetBaseline)) {
              retiredSet.add(prevKey);
            }
          }
        }
        const toDeletePermIds: string[] = [];
        for (const retiredKey of retiredSet) {
          const row = currentByKey.get(retiredKey);
          if (!row || !row.granted) continue;
          if (explicitlyAddedKeys.has(retiredKey)) continue;
          // If prevBaseline already retired this key cleanly and row still exists (custom restored grant), keep it.
          if (hasPriorBaseline && prevBaseline && !(retiredKey in prevBaseline)) continue;
          toDeletePermIds.push(row.permissionId);
          removedRetiredKeys.push(retiredKey);
        }
        if (toDeletePermIds.length > 0) {
          await this.prisma.rolePermission.deleteMany({
            where: { roleId: cloned.id, permissionId: { in: toDeletePermIds } },
          });
        }

        // 4b. Sync newly evolved non-sensitive defaults and unmodified inherited scopes
        for (const key of targetKeys) {
          if (OWNER_ONLY_PERMISSIONS.includes(key)) continue;
          const permId = permMap.get(key);
          if (!permId) continue;

          const newDefaultScope = scopeFor(roleKey, key);
          const existingRow = currentByKey.get(key);

          if (!existingRow) {
            // Only consider newly added baseline keys when we have a prior baseline snapshot;
            // pre-existing baseline keys omitted by the customer are preserved as removals.
            const isNewlyIntroduced = hasPriorBaseline && prevBaseline && !(key in prevBaseline);
            if (!isNewlyIntroduced || explicitlyRemovedKeys.has(key)) {
              continue;
            }
            if (this.isSensitiveSyncPermission(key)) {
              skippedSensitiveKeys.push(key);
              continue;
            }
            await this.prisma.rolePermission.upsert({
              where: { roleId_permissionId: { roleId: cloned.id, permissionId: permId } },
              create: {
                roleId: cloned.id,
                permissionId: permId,
                scope: newDefaultScope,
                granted: true,
              },
              update: {},
            });
            addedKeys.push(key);
            continue;
          }

          // Respect explicit deny overrides (granted: false)
          if (!existingRow.granted) continue;

          // Update scope ONLY if we know the previous default scope AND the cloned role still carried it untouched
          const prevDefaultScope = prevBaseline?.[key];
          if (
            hasPriorBaseline &&
            prevDefaultScope &&
            prevDefaultScope !== newDefaultScope &&
            existingRow.scope === prevDefaultScope &&
            !explicitlyCustomScopeKeys.has(key)
          ) {
            await this.prisma.rolePermission.upsert({
              where: { roleId_permissionId: { roleId: cloned.id, permissionId: permId } },
              create: {
                roleId: cloned.id,
                permissionId: permId,
                scope: newDefaultScope,
                granted: true,
              },
              update: { scope: newDefaultScope },
            });
            updatedScopeKeys.push(key);
          }
        }

        // Only record skipped-sensitive notice once per cloned role + key set
        const priorSkippedSet = new Set<string>(prevSkipNotices[cloned.id] || []);
        const newSkippedSensitiveKeys = skippedSensitiveKeys.filter((k) => !priorSkippedSet.has(k));
        if (newSkippedSensitiveKeys.length > 0) {
          nextSkipNotices[cloned.id] = Array.from(
            new Set([...priorSkippedSet, ...newSkippedSensitiveKeys]),
          ).sort();
          skipNoticesChanged = true;
        }

        const permsMutated =
          addedKeys.length > 0 || updatedScopeKeys.length > 0 || removedRetiredKeys.length > 0;

        if (permsMutated) {
          changedWorkspaceIds.add(cloned.workspaceId);
          if (typeof (this.prisma as any).workspaceMembership?.updateMany === 'function') {
            await (this.prisma as any).workspaceMembership
              .updateMany({
                where: { workspaceId: cloned.workspaceId, roleId: cloned.id },
                data: { permissionRevision: { increment: 1 } },
              })
              .catch(() => null);
          }
        }

        if (permsMutated || newSkippedSensitiveKeys.length > 0) {
          if (this.audit) {
            await this.audit.logEvent({
              workspaceId: cloned.workspaceId,
              action: 'role.system_synced',
              resourceType: 'role',
              resourceId: cloned.id,
              newValues: {
                roleKey,
                addedKeys,
                updatedScopeKeys,
                removedRetiredKeys,
                skippedSensitiveKeys: newSkippedSensitiveKeys,
              },
            });
          } else if (typeof (this.prisma as any).auditLog?.create === 'function') {
            await (this.prisma as any).auditLog
              .create({
                data: {
                  workspaceId: cloned.workspaceId,
                  action: 'role.system_synced',
                  resourceType: 'role',
                  resourceId: cloned.id,
                  newValues: JSON.stringify({
                    roleKey,
                    addedKeys,
                    updatedScopeKeys,
                    removedRetiredKeys,
                    skippedSensitiveKeys: newSkippedSensitiveKeys,
                  }),
                },
              })
              .catch(() => null);
          }
        }
      }
    }

    await this.writeJsonSetting(
      RBAC_BASELINE_SETTING_KEY,
      nextBaselineMap,
      'Previous seeded WORKSPACE system role permission baseline for safe clone synchronization.',
    );
    if (skipNoticesChanged) {
      await this.writeJsonSetting(
        RBAC_SYNC_SKIPS_SETTING_KEY,
        nextSkipNotices,
        'Sensitive newly added system role permissions intentionally skipped from silent auto-grant.',
      );
    }

    for (const wsId of changedWorkspaceIds) {
      if (this.authz?.invalidateAndNotify) {
        await this.authz
          .invalidateAndNotify(wsId, undefined, undefined, 'SYSTEM_ROLE_SYNCED', true)
          .catch(() => null);
      } else {
        this.authz?.invalidatePermissionCache?.(wsId);
      }
    }

    this.logger.log('RBAC Permissions and System Roles initialized successfully.');
  }

  private async syncGlobalRolePermissions(
    roleId: string,
    roleKey: SystemRoleKey,
    keys: PermissionKey[],
    permMap: Map<string, string>,
    scopeFor: (roleKey: string, permKey: string) => PermissionScope,
    prevBaseline?: Record<string, PermissionScope>,
  ): Promise<void> {
    for (const key of keys) {
      const permId = permMap.get(key);
      if (permId) {
        const defaultScope: PermissionScope = scopeFor(roleKey, key);
        const prevScope = prevBaseline?.[key];
        const scopeChanged = Boolean(prevScope && prevScope !== defaultScope);
        await this.prisma.rolePermission.upsert({
          where: {
            roleId_permissionId: {
              roleId,
              permissionId: permId,
            },
          },
          create: {
            roleId,
            permissionId: permId,
            scope: defaultScope,
            granted: true,
          },
          update: scopeChanged
            ? {
                scope: defaultScope,
                granted: true,
              }
            : {},
        });
      }
    }
  }
}
