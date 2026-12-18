import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException, Optional } from '@nestjs/common';
import { memberTypeForRole, SCOPED_ACCOUNT_PERMISSIONS } from '../../people/people.constants';
import { RESTRICTED_MEMBER_TYPES, SCOPED_MEMBER_TYPES, isRestrictedMemberType } from '../../people/member-types';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from './authorization.service';
import { CreateRoleDto, RolePermissionConfigDto } from '../dto/create-role.dto';
import { UpdateRoleDto } from '../dto/update-role.dto';
import {
  DuplicateRoleDto,
  AssignRoleMembersDto,
  UpdateMemberPermissionOverridesDto,
} from '../dto/rbac-advanced.dto';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import {
  PermissionKey,
  PermissionScope,
  PERMISSION_DEFINITIONS,
  OWNER_ONLY_PERMISSIONS,
  SystemRoleKey,
  WORKSPACE_ROLE_PERMISSIONS,
  getDefaultRolePermissionScope,
} from '../constants/permissions.constant';

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  /**
   * PHX-013 (C05): repeats a grant's checks inside its transaction while the actor's authority is locked, so a
   * demotion, suspension or role edit committed after the first check cannot let that earlier answer through.
   */
  private async recheckUnderLock(
    tx: Prisma.TransactionClient,
    actorId: string,
    context: { workspaceId?: string; organizationId?: string },
    recheck: () => Promise<unknown>,
  ): Promise<void> {
    if (typeof this.authz.lockActorAuthority !== 'function') return;
    await this.authz.lockActorAuthority(tx, actorId, context);
    await recheck();
  }

  async listPermissions() {
    const dbPerms = await this.prisma.permission.findMany({
      orderBy: [{ category: 'asc' }, { key: 'asc' }],
    });
    const defMap = new Map(PERMISSION_DEFINITIONS.map((d) => [d.key as string, d]));

    if (dbPerms.length === 0) {
      return PERMISSION_DEFINITIONS;
    }

    return dbPerms.map((p) => {
      const def = defMap.get(p.key);
      return {
        ...p,
        module: def?.module || p.category,
        action: def?.action || 'Manage',
      };
    });
  }

  private normalizePermissionConfigs(
    permissions?: string[],
    permissionConfigs?: RolePermissionConfigDto[],
  ): Array<{ key: string; scope: PermissionScope; granted: boolean }> {
    if (permissionConfigs && permissionConfigs.length > 0) {
      return permissionConfigs.map((c) => ({
        key: c.key,
        scope: c.scope || PermissionScope.ALL,
        granted: c.granted !== false,
      }));
    }
    if (permissions && permissions.length > 0) {
      return permissions.map((k) => ({
        key: k,
        scope: PermissionScope.ALL,
        granted: true,
      }));
    }
    return [];
  }

  /**
   * Key of a custom role. System keys carry meaning of their own (an ADMIN key opens restricted projects and is
   * exempt from section rules), so a custom role can never take one.
   */
  private customRoleKey(dto: { key?: string; name: string }): string {
    const isSystemKey = (k: string) => k.trim().toUpperCase() in SystemRoleKey;
    if (dto.key && isSystemKey(dto.key)) {
      throw new BadRequestException({
        code: 'ROLE_KEY_RESERVED',
        message: `The role key '${dto.key}' is reserved for a system role. Choose another key.`,
      });
    }
    const key = dto.key || dto.name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    return isSystemKey(key) ? `custom_${key}` : key;
  }

  async listOrganizationRoles(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_ROLES_READ, {
      organizationId,
    });

    return this.prisma.role.findMany({
      where: {
        scope: 'ORGANIZATION',
        OR: [{ organizationId: null }, { organizationId }],
      },
      include: {
        permissions: {
          include: { permission: true },
        },
      },
      orderBy: [{ isSystemRole: 'desc' }, { name: 'asc' }],
    });
  }

  async createOrganizationRole(userId: string, organizationId: string, dto: CreateRoleDto) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_ROLES_CREATE, {
      organizationId,
    });

    const configs = this.normalizePermissionConfigs(dto.permissions, dto.permissionConfigs);
    if (configs.length === 0) {
      throw new BadRequestException('At least one permission must be specified.');
    }

    const keys = configs.map((c) => c.key);
    const permissions = await this.prisma.permission.findMany({
      where: { key: { in: keys } },
    });

    if (permissions.length !== new Set(keys).size) {
      throw new BadRequestException('One or more specified permissions are invalid.');
    }

    await this.authz.assertCanDelegateOrganizationPermissions(userId, organizationId, configs);

    const key = this.customRoleKey(dto);
    const permByKey = new Map(permissions.map((p) => [p.key, p.id]));

    const role = await this.prisma.$transaction(async (tx) => {
      await this.recheckUnderLock(tx, userId, { organizationId }, async () => {
        await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_ROLES_CREATE, {
          organizationId,
        });
        await this.authz.assertCanDelegateOrganizationPermissions(userId, organizationId, configs);
      });
      const created = await tx.role.create({
        data: {
          organizationId,
          name: dto.name,
          key,
          description: dto.description,
          scope: 'ORGANIZATION',
          isSystemRole: false,
          isProtected: false,
          createdBy: userId,
        },
      });

      for (const c of configs) {
        const permId = permByKey.get(c.key);
        if (permId) {
          await tx.rolePermission.create({
            data: {
              roleId: created.id,
              permissionId: permId,
              scope: c.scope,
              granted: c.granted,
            },
          });
        }
      }

      return created;
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'role.created',
      resourceType: 'role',
      resourceId: role.id,
      metadata: { name: role.name, scope: 'ORGANIZATION', permissionCount: configs.length },
    });

    return role;
  }

  async updateOrganizationRole(
    userId: string,
    organizationId: string,
    roleId: string,
    dto: UpdateRoleDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_ROLES_UPDATE, {
      organizationId,
    });

    const role = await this.prisma.role.findFirst({
      where: { id: roleId, organizationId, scope: 'ORGANIZATION' },
    });

    if (!role) {
      throw new NotFoundException('Role not found within this organization.');
    }

    if (role.isProtected || role.isSystemRole) {
      throw new ForbiddenException({
        code: 'ROLE_PROTECTED',
        message: 'System and protected roles cannot be modified.',
      });
    }

    const configs = this.normalizePermissionConfigs(dto.permissions, dto.permissionConfigs);
    if (configs.length > 0) {
      await this.authz.assertCanDelegateOrganizationPermissions(userId, organizationId, configs);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.recheckUnderLock(tx, userId, { organizationId }, async () => {
        await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_ROLES_UPDATE, {
          organizationId,
        });
        if (configs.length > 0) {
          await this.authz.assertCanDelegateOrganizationPermissions(
            userId,
            organizationId,
            configs,
          );
        }
      });
      const res = await tx.role.update({
        where: { id: roleId },
        data: {
          name: dto.name,
          description: dto.description,
        },
      });

      if (configs.length > 0) {
        const perms = await tx.permission.findMany({
          where: { key: { in: configs.map((c) => c.key) } },
        });
        const permByKey = new Map(perms.map((p) => [p.key, p.id]));

        await tx.rolePermission.deleteMany({ where: { roleId } });
        for (const c of configs) {
          const permId = permByKey.get(c.key);
          if (permId) {
            await tx.rolePermission.create({
              data: { roleId, permissionId: permId, scope: c.scope, granted: c.granted },
            });
          }
        }
      }

      return res;
    });

    // Organization roles grant inherited rights in every workspace of the organization (PHX-016)
    await this.authz.invalidateOrganizationCache?.(organizationId, undefined, userId, 'ROLE_UPDATED');

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'role.updated',
      resourceType: 'role',
      resourceId: roleId,
    });

    return updated;
  }

  async deleteOrganizationRole(userId: string, organizationId: string, roleId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_ROLES_DELETE, {
      organizationId,
    });

    const role = await this.prisma.role.findFirst({
      where: { id: roleId, organizationId, scope: 'ORGANIZATION' },
      include: { organizationMemberships: true },
    });

    if (!role) {
      throw new NotFoundException('Role not found within this organization.');
    }

    if (role.isProtected || role.isSystemRole) {
      throw new ForbiddenException({
        code: 'ROLE_PROTECTED',
        message: 'System and protected roles cannot be deleted.',
      });
    }

    if (role.organizationMemberships.length > 0) {
      throw new BadRequestException({
        code: 'ROLE_IN_USE',
        message: 'Cannot delete a role that is assigned to active members. Reassign members first.',
      });
    }

    await this.prisma.role.delete({ where: { id: roleId } });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'role.deleted',
      resourceType: 'role',
      resourceId: roleId,
    });

    return { message: 'Role successfully deleted.' };
  }

  // --- Workspace Scoped Roles ---

  /**
   * Lists workspace roles. If a workspace has customized a system role (ADMIN, MANAGER, MEMBER, etc.),
   * the workspace-specific override replaces the global default in the returned list.
   */
  async listWorkspaceRoles(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ROLES_READ, {
      workspaceId,
    });

    const roles = await this.prisma.role.findMany({
      where: {
        scope: 'WORKSPACE',
        OR: [{ workspaceId: null }, { workspaceId }],
      },
      include: {
        permissions: {
          include: { permission: true },
        },
        _count: {
          select: {
            workspaceMemberships: {
              where: { workspaceId, status: { not: 'REMOVED' } },
            },
          },
        },
      },
      orderBy: [{ isSystemRole: 'desc' }, { name: 'asc' }],
    });

    // Prefer workspace-specific customized role over global default when keys match
    const workspaceKeys = new Set(
      roles.filter((r) => r.workspaceId === workspaceId).map((r) => r.key),
    );
    return roles.filter((r) => r.workspaceId === workspaceId || !workspaceKeys.has(r.key));
  }

  async createWorkspaceRole(userId: string, workspaceId: string, dto: CreateRoleDto) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ROLES_CREATE, {
      workspaceId,
    });

    const configs = this.normalizePermissionConfigs(dto.permissions, dto.permissionConfigs);
    if (configs.length === 0) {
      throw new BadRequestException('At least one permission must be specified.');
    }

    const keys = configs.map((c) => c.key);
    const permissions = await this.prisma.permission.findMany({
      where: { key: { in: keys } },
    });

    if (permissions.length !== new Set(keys).size) {
      throw new BadRequestException('One or more specified permissions are invalid.');
    }

    await this.authz.assertCanDelegatePermissions(userId, workspaceId, configs);

    const baseKey = this.customRoleKey(dto);
    const existingWithKey = await this.prisma.role.findFirst({
      where: { workspaceId, key: baseKey, scope: 'WORKSPACE' },
    });
    const key = existingWithKey ? `${baseKey}_${Date.now().toString(36)}` : baseKey;
    const permByKey = new Map(permissions.map((p) => [p.key, p.id]));

    const role = await this.prisma.$transaction(async (tx) => {
      await this.recheckUnderLock(tx, userId, { workspaceId }, async () => {
        await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ROLES_CREATE, {
          workspaceId,
        });
        await this.authz.assertCanDelegatePermissions(userId, workspaceId, configs);
      });
      const created = await tx.role.create({
        data: {
          workspaceId,
          name: dto.name,
          key,
          description: dto.description,
          scope: 'WORKSPACE',
          isSystemRole: false,
          isProtected: false,
          createdBy: userId,
        },
      });

      for (const c of configs) {
        const permId = permByKey.get(c.key);
        if (permId) {
          await tx.rolePermission.create({
            data: {
              roleId: created.id,
              permissionId: permId,
              scope: c.scope,
              granted: c.granted,
            },
          });
        }
      }

      return created;
    });

    if (this.authz.invalidateAndNotify) {
      await this.authz.invalidateAndNotify(workspaceId, undefined, userId, 'ROLE_CREATED', true);
    } else {
      this.authz.invalidatePermissionCache(workspaceId);
    }

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'role.created',
      resourceType: 'role',
      resourceId: role.id,
      newValues: { name: role.name, key: role.key, permissionCount: configs.length },
    });

    return this.prisma.role.findUnique({
      where: { id: role.id },
      include: { permissions: { include: { permission: true } } },
    });
  }

  async updateWorkspaceRole(
    userId: string,
    workspaceId: string,
    roleId: string,
    dto: UpdateRoleDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ROLES_UPDATE, {
      workspaceId,
    });

    // Look up the target role first (workspace-owned or global system role to clone-on-write)
    const initialRole = await this.prisma.role.findFirst({
      where: {
        id: roleId,
        scope: 'WORKSPACE',
        OR: [{ workspaceId }, { workspaceId: null }],
      },
      include: { permissions: { include: { permission: true } } },
    });

    if (!initialRole) {
      throw new NotFoundException('Role not found within this workspace.');
    }

    if (initialRole.key === SystemRoleKey.OWNER) {
      throw new ForbiddenException({
        code: 'OWNER_ROLE_PROTECTED',
        message: 'The Workspace Owner role is strictly protected and cannot be modified.',
      });
    }

    const configs = this.normalizePermissionConfigs(dto.permissions, dto.permissionConfigs);
    let permByKey = new Map<string, string>();
    if (configs.length > 0) {
      const requestedKeys = configs.map((c) => c.key);
      const dbPerms = await this.prisma.permission.findMany({
        where: { key: { in: requestedKeys } },
      });
      if (dbPerms.length !== new Set(requestedKeys).size) {
        throw new BadRequestException('One or more specified permissions are invalid.');
      }
      permByKey = new Map(dbPerms.map((p) => [p.key, p.id]));
      await this.authz.assertCanDelegatePermissions(userId, workspaceId, configs);
    }

    const { updated } = await this.prisma.$transaction(
      async (tx) => {
        if (typeof (tx as any).$executeRaw === 'function') {
          await (tx as any)
            .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`role:${workspaceId}:${initialRole.key}`}))`;
        }

        await this.recheckUnderLock(tx, userId, { workspaceId }, async () => {
          await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ROLES_UPDATE, {
            workspaceId,
          });
          if (configs.length > 0) {
            await this.authz.assertCanDelegatePermissions(userId, workspaceId, configs);
          }
        });

        let roleInTx: any = null;
        if (initialRole.workspaceId === null) {
          roleInTx = await tx.role.findFirst({
            where: { workspaceId, key: initialRole.key, scope: 'WORKSPACE' },
            include: { permissions: { include: { permission: true } } },
          });
          if (!roleInTx) {
            roleInTx = await tx.role.findFirst({
              where: { id: roleId, scope: 'WORKSPACE', workspaceId: null },
              include: { permissions: { include: { permission: true } } },
            });
          }
        } else {
          roleInTx = await tx.role.findFirst({
            where: { id: roleId, workspaceId, scope: 'WORKSPACE' },
            include: { permissions: { include: { permission: true } } },
          });
        }

        if (!roleInTx) {
          throw new NotFoundException('Role not found within this workspace.');
        }
        if (roleInTx.key === SystemRoleKey.OWNER) {
          throw new ForbiddenException({
            code: 'OWNER_ROLE_PROTECTED',
            message: 'The Workspace Owner role is strictly protected and cannot be modified.',
          });
        }

        const prevSnap = {
          name: roleInTx.name,
          permissions: (roleInTx.permissions || []).map((p: any) => ({
            key: p.permission.key,
            scope: p.scope,
            granted: p.granted,
          })),
        };

        let targetRoleId = roleInTx.id;
        let isSystemRole = roleInTx.isSystemRole;
        const roleKey = roleInTx.key;

        if (roleInTx.workspaceId === null) {
          const cloned = await tx.role.create({
            data: {
              workspaceId,
              name: dto.name || roleInTx.name,
              key: roleInTx.key,
              description: dto.description ?? roleInTx.description,
              scope: 'WORKSPACE',
              isSystemRole: true,
              isProtected: false,
              createdBy: userId,
            },
          });
          targetRoleId = cloned.id;
          isSystemRole = true;

          await tx.workspaceMembership.updateMany({
            where: { workspaceId, roleId: roleInTx.id },
            data: { roleId: cloned.id, permissionRevision: { increment: 1 } } as any,
          });

          if (configs.length === 0) {
            for (const rp of roleInTx.permissions || []) {
              const pKey = rp.permission?.key;
              if (pKey && OWNER_ONLY_PERMISSIONS.includes(pKey as PermissionKey)) continue;
              await tx.rolePermission.create({
                data: {
                  roleId: cloned.id,
                  permissionId: rp.permissionId,
                  scope: rp.scope || PermissionScope.ALL,
                  granted: rp.granted !== false,
                },
              });
            }
          }
        } else {
          await tx.role.update({
            where: { id: targetRoleId },
            data: {
              ...(dto.name && !isSystemRole ? { name: dto.name } : {}),
              ...(dto.description !== undefined ? { description: dto.description } : {}),
            },
          });
        }

        let customMeta: Record<string, unknown> | undefined;
        if (configs.length > 0) {
          const txPerms = await tx.permission.findMany({
            where: { key: { in: configs.map((c) => c.key) } },
          });
          const txPermByKey = new Map(txPerms.map((p) => [p.key, p.id]));
          for (const [k, id] of permByKey.entries()) {
            if (!txPermByKey.has(k)) txPermByKey.set(k, id);
          }

          await tx.rolePermission.deleteMany({ where: { roleId: targetRoleId } });
          for (const c of configs) {
            if (OWNER_ONLY_PERMISSIONS.includes(c.key as PermissionKey)) continue;
            const permId = txPermByKey.get(c.key);
            if (permId) {
              await tx.rolePermission.create({
                data: {
                  roleId: targetRoleId,
                  permissionId: permId,
                  scope: c.scope,
                  granted: c.granted,
                },
              });
            }
          }

          if (roleInTx.workspaceId !== null) {
            await tx.workspaceMembership.updateMany({
              where: { workspaceId, roleId: targetRoleId },
              data: { permissionRevision: { increment: 1 } } as any,
            });
          }

          if (isSystemRole) {
            const defaultKeys = new Set<string>(
              (WORKSPACE_ROLE_PERMISSIONS[roleKey as SystemRoleKey] || []).map(String),
            );
            const activeConfigs = new Map(
              configs
                .filter((c) => !OWNER_ONLY_PERMISSIONS.includes(c.key as PermissionKey))
                .map((c) => [c.key, c]),
            );
            const removedDefaultKeys = Array.from(defaultKeys).filter((k) => {
              const cfg = activeConfigs.get(k);
              return !cfg || cfg.granted === false || cfg.scope === PermissionScope.NO_ACCESS;
            });
            const customAddedKeys = configs
              .filter(
                (c) =>
                  !OWNER_ONLY_PERMISSIONS.includes(c.key as PermissionKey) &&
                  c.granted !== false &&
                  c.scope !== PermissionScope.NO_ACCESS &&
                  !defaultKeys.has(c.key),
              )
              .map((c) => c.key);
            const customScopeKeys = configs
              .filter(
                (c) =>
                  c.granted !== false &&
                  defaultKeys.has(c.key) &&
                  c.scope !== getDefaultRolePermissionScope(roleKey, c.key),
              )
              .map((c) => c.key);
            customMeta = {
              isSystemRole: true,
              roleKey,
              removedDefaultKeys,
              customAddedKeys,
              customScopeKeys,
            };
          }
        }

        const loaded = await tx.role.findUnique({
          where: { id: targetRoleId },
          include: { permissions: { include: { permission: true } } },
        });

        await this.audit.logEvent(
          {
            userId,
            workspaceId,
            action: 'role.updated',
            resourceType: 'role',
            resourceId: targetRoleId,
            previousValues: prevSnap,
            newValues: {
              name: loaded?.name,
              permissionCount: configs.length || prevSnap.permissions.length,
            },
            metadata: customMeta,
          },
          tx,
        );

        return { updated: loaded, previousSnapshot: prevSnap, customizationMeta: customMeta };
      },
    );

    if (this.authz.invalidateAndNotify) {
      await this.authz.invalidateAndNotify(workspaceId, undefined, userId, 'ROLE_UPDATED', true);
    } else {
      this.authz.invalidatePermissionCache(workspaceId);
    }

    return updated;
  }

  async duplicateWorkspaceRole(
    userId: string,
    workspaceId: string,
    sourceRoleId: string,
    dto: DuplicateRoleDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ROLES_CREATE, {
      workspaceId,
    });

    const source = await this.prisma.role.findFirst({
      where: {
        id: sourceRoleId,
        scope: 'WORKSPACE',
        OR: [{ workspaceId }, { workspaceId: null }],
      },
      include: { permissions: { include: { permission: true } } },
    });

    if (!source) {
      throw new NotFoundException('Source role not found.');
    }

    // Owner-only permissions never leave the OWNER role. Explicit denials are copied as denials.
    const cloneablePerms = (source.permissions as any[]).filter(
      (rp) => !OWNER_ONLY_PERMISSIONS.includes(rp.permission.key as PermissionKey),
    );

    const configs = cloneablePerms.map((rp) => ({
      key: rp.permission.key,
      scope: (rp.scope as PermissionScope) || PermissionScope.ALL,
      granted: rp.granted !== false,
    }));

    await this.authz.assertCanDelegatePermissions(userId, workspaceId, configs);

    const key = `${dto.name.toLowerCase().replace(/[^a-z0-9_]/g, '_')}_${Date.now().toString(36)}`;

    const duplicated = await this.prisma.$transaction(async (tx) => {
      await this.recheckUnderLock(tx, userId, { workspaceId }, async () => {
        await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ROLES_CREATE, {
          workspaceId,
        });
        await this.authz.assertCanDelegatePermissions(userId, workspaceId, configs);
      });
      const created = await tx.role.create({
        data: {
          workspaceId,
          name: dto.name.trim(),
          key,
          description: dto.description || `Cloned from ${source.name}`,
          scope: 'WORKSPACE',
          isSystemRole: false,
          isProtected: false,
          createdBy: userId,
        },
      });

      for (const rp of cloneablePerms) {
        await tx.rolePermission.create({
          data: {
            roleId: created.id,
            permissionId: rp.permissionId,
            scope: rp.scope || PermissionScope.ALL,
            granted: rp.granted !== false,
          },
        });
      }

      return tx.role.findUnique({
        where: { id: created.id },
        include: { permissions: { include: { permission: true } } },
      });
    });

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'role.duplicated',
      resourceType: 'role',
      resourceId: duplicated?.id,
      metadata: { sourceRoleId, name: dto.name },
    });

    return duplicated;
  }

  async resetWorkspaceRoleToDefault(userId: string, workspaceId: string, roleId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ROLES_UPDATE, {
      workspaceId,
    });

    const role = await this.prisma.role.findFirst({
      where: { id: roleId, workspaceId, scope: 'WORKSPACE' },
    });

    if (!role) {
      throw new NotFoundException('Workspace role override not found.');
    }
    if (role.key === SystemRoleKey.OWNER) {
      throw new ForbiddenException({
        code: 'OWNER_ROLE_PROTECTED',
        message: 'The Workspace Owner role is strictly protected and cannot be modified.',
      });
    }

    const defaultKeys =
      WORKSPACE_ROLE_PERMISSIONS[role.key as SystemRoleKey] ||
      WORKSPACE_ROLE_PERMISSIONS[SystemRoleKey.MEMBER];

    // A reset hands out the default grants, so it needs the same authority as granting them one by one
    const grantableKeys = defaultKeys.filter((k) => !OWNER_ONLY_PERMISSIONS.includes(k));
    const defaults = grantableKeys.map((k) => ({
      key: k,
      scope: getDefaultRolePermissionScope(role.key, k),
      granted: true,
    }));
    await this.authz.assertCanDelegatePermissions(userId, workspaceId, defaults);

    const perms = await this.prisma.permission.findMany({
      where: { key: { in: grantableKeys } },
    });

    await this.prisma.$transaction(async (tx) => {
      await this.recheckUnderLock(tx, userId, { workspaceId }, async () => {
        await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ROLES_UPDATE, {
          workspaceId,
        });
        await this.authz.assertCanDelegatePermissions(userId, workspaceId, defaults);
      });
      // Touching the role row makes a reset conflict with anyone holding this role's authority (C05)
      await tx.role.update({ where: { id: role.id }, data: { updatedAt: new Date() } });
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      for (const p of perms) {
        await tx.rolePermission.create({
          data: {
            roleId: role.id,
            permissionId: p.id,
            scope: getDefaultRolePermissionScope(role.key, p.key),
            granted: true,
          },
        });
      }
      await tx.workspaceMembership.updateMany({
        where: { workspaceId, roleId: role.id },
        data: { permissionRevision: { increment: 1 } } as any,
      });
      await this.audit.logEvent(
        {
          userId,
          workspaceId,
          action: 'role.reset_to_default',
          resourceType: 'role',
          resourceId: role.id,
          metadata: { key: role.key },
        },
        tx,
      );
    });

    if (this.authz.invalidateAndNotify) {
      await this.authz.invalidateAndNotify(workspaceId, undefined, userId, 'ROLE_RESET', true);
    } else {
      this.authz.invalidatePermissionCache(workspaceId);
    }

    return this.prisma.role.findUnique({
      where: { id: role.id },
      include: { permissions: { include: { permission: true } } },
    });
  }

  async assignRoleToMembers(
    userId: string,
    workspaceId: string,
    roleId: string,
    dto: AssignRoleMembersDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES, {
      workspaceId,
    });
    await this.authz.validateDelegationCeiling(userId, roleId, { workspaceId });

    const workspace = await this.prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!workspace) throw new NotFoundException('Workspace not found.');

    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) {
      throw new NotFoundException('Role not found.');
    }
    if (role.workspaceId && role.workspaceId !== workspaceId) {
      throw new BadRequestException('The selected role does not belong to this workspace.');
    }
    if (role.key === SystemRoleKey.OWNER) {
      throw new ForbiddenException({
        code: 'OWNER_ROLE_PROTECTED',
        message: 'The Workspace Owner role cannot be bulk-assigned.',
      });
    }
    const memberType = memberTypeForRole(role.key, role.isSystemRole);
    const isOwner = workspace.ownerId === userId;
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.recheckUnderLock(tx, userId, { workspaceId }, async () => {
        await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES, {
          workspaceId,
        });
        await this.authz.validateDelegationCeiling(userId, roleId, { workspaceId });
      });
      const res = await tx.workspaceMembership.updateMany({
        where: {
          id: { in: dto.membershipIds },
          workspaceId,
          userId: { notIn: [workspace.ownerId, userId] },
          // Only the owner manages administrators; guests change type through conversion
          ...(isOwner ? {} : { role: { key: { not: 'ADMIN' } } }),
          // and external clients never take a workspace role here
          memberType: SCOPED_MEMBER_TYPES.includes(memberType || '')
            ? { in: [...SCOPED_MEMBER_TYPES] }
            : { notIn: [...RESTRICTED_MEMBER_TYPES] },
        },
        data: {
          roleId,
          permissionRevision: { increment: 1 },
          ...(memberType ? { memberType, accountType: null } : {}),
        } as any,
      });

      await this.audit.logEvent(
        {
          userId,
          workspaceId,
          action: 'role.assigned_bulk',
          resourceType: 'role',
          resourceId: roleId,
          metadata: {
            membershipIds: dto.membershipIds,
            roleKey: role.key,
            memberType,
            updatedCount: res.count,
          },
        },
        tx,
      );

      return res;
    });

    if (this.authz.invalidateAndNotify) {
      await this.authz.invalidateAndNotify(workspaceId, undefined, userId, 'ROLE_ASSIGNED', true);
    } else {
      this.authz.invalidatePermissionCache(workspaceId);
    }

    return { updatedCount: updated.count };
  }

  async deleteWorkspaceRole(userId: string, workspaceId: string, roleId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ROLES_DELETE, {
      workspaceId,
    });

    const role = await this.prisma.role.findFirst({
      where: { id: roleId, workspaceId, scope: 'WORKSPACE' },
      include: { workspaceMemberships: true },
    });

    if (!role) {
      throw new NotFoundException('Role not found within this workspace.');
    }

    if (role.isProtected || role.isSystemRole) {
      throw new ForbiddenException({
        code: 'ROLE_PROTECTED',
        message: 'System and protected roles cannot be deleted.',
      });
    }

    if (role.workspaceMemberships.length > 0) {
      throw new BadRequestException({
        code: 'ROLE_IN_USE',
        message: 'Cannot delete a role that is assigned to active members. Reassign members first.',
      });
    }

    await this.prisma.role.delete({ where: { id: roleId } });
    if (this.authz.invalidateAndNotify) {
      await this.authz.invalidateAndNotify(workspaceId, undefined, userId, 'ROLE_DELETED', true);
    } else {
      this.authz.invalidatePermissionCache(workspaceId);
    }

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'role.deleted',
      resourceType: 'role',
      resourceId: roleId,
    });

    return { message: 'Role successfully deleted.' };
  }

  // --- Individual Member Permission Overrides & Preview ---

  async getMemberEffectivePermissions(
    userId: string,
    workspaceId: string,
    memberId: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.EMPLOYEES_VIEW, {
      workspaceId,
    });

    const membership = await this.prisma.workspaceMembership.findFirst({
      where: { id: memberId, workspaceId },
      include: {
        user: { select: { id: true, displayName: true, phoneNumber: true, email: true } },
        role: true,
        permissionOverrides: { include: { permission: true } },
      },
    });

    if (!membership) {
      throw new NotFoundException('Workspace member not found.');
    }

    const matrix = await this.authz.resolveEffectivePermissionMatrix(
      membership.userId,
      workspaceId,
    );

    return {
      membershipId: membership.id,
      user: membership.user,
      role: membership.role,
      overrides: membership.permissionOverrides,
      effective: matrix,
    };
  }

  /**
   * Removing a personal DENY hands the role's grant back to the member, which is a grant like any other: the
   * person removing it must be able to give that permission themselves.
   */
  private liftedDenials(
    membership: { role?: any; permissionOverrides?: any[] },
    next: Array<{ permissionKey: string; effect: string }>,
  ): Array<{ key: string; scope: PermissionScope; granted: boolean }> {
    const stillDenied = new Set(next.filter((o) => o.effect === 'DENY').map((o) => o.permissionKey));
    const lifted = new Set(
      (membership.permissionOverrides || [])
        .filter((o) => o.effect === 'DENY' && !stillDenied.has(o.permission?.key))
        .map((o) => o.permission?.key),
    );
    return (membership.role?.permissions || [])
      .filter(
        (rp: any) =>
          rp.granted !== false &&
          lifted.has(rp.permission?.key) &&
          !OWNER_ONLY_PERMISSIONS.includes(rp.permission.key as PermissionKey),
      )
      .map((rp: any) => ({
        key: rp.permission.key,
        scope: (rp.scope as PermissionScope) || PermissionScope.ALL,
        granted: true,
      }));
  }

  async setMemberPermissionOverrides(
    userId: string,
    workspaceId: string,
    memberId: string,
    dto: UpdateMemberPermissionOverridesDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.PERMISSIONS_MANAGE, {
      workspaceId,
    });

    const membership = await this.prisma.workspaceMembership.findFirst({
      where: { id: memberId, workspaceId },
      include: {
        workspace: true,
        role: { include: { permissions: { include: { permission: true } } } },
        permissionOverrides: { include: { permission: true } },
      },
    });

    if (!membership) {
      throw new NotFoundException('Workspace member not found.');
    }

    if (membership.workspace.ownerId === membership.userId) {
      throw new ForbiddenException({
        code: 'OWNER_PERMISSIONS_PROTECTED',
        message: 'Workspace owner privileges cannot be restricted or overridden.',
      });
    }

    if (membership.userId === userId) {
      throw new ForbiddenException({
        code: 'CANNOT_MANAGE_SELF',
        message: 'You cannot change your own permissions.',
      });
    }
    if (isRestrictedMemberType(membership.memberType)) {
      const blocked = dto.overrides.find(
        (o) => o.effect === 'ALLOW' && !SCOPED_ACCOUNT_PERMISSIONS.test(o.permissionKey),
      );
      if (blocked) {
        throw new BadRequestException({
          code: 'SCOPED_ACCOUNT_LIMIT',
          message: `Restricted accounts cannot receive ${blocked.permissionKey}.`,
        });
      }
    }

    const keys = dto.overrides.map((o) => o.permissionKey);
    const perms = await this.prisma.permission.findMany({
      where: { key: { in: keys } },
    });
    if (perms.length !== new Set(keys).size) {
      throw new BadRequestException('One or more permission keys are invalid.');
    }

    // Enforce delegation ceiling on ALLOW overrides
    const allowItems = dto.overrides
      .filter((o) => o.effect === 'ALLOW')
      .map((o) => ({
        key: o.permissionKey,
        scope: o.scope || PermissionScope.ALL,
        granted: true,
      }));
    const delegated = [...allowItems, ...this.liftedDenials(membership, dto.overrides)];
    await this.authz.assertCanDelegatePermissions(userId, workspaceId, delegated);

    const permByKey = new Map(perms.map((p) => [p.key, p.id]));

    await this.prisma.$transaction(async (tx) => {
      await this.recheckUnderLock(tx, userId, { workspaceId }, async () => {
        await this.authz.assertPermission(userId, PermissionKey.PERMISSIONS_MANAGE, {
          workspaceId,
        });
        await this.authz.assertCanDelegatePermissions(userId, workspaceId, delegated);
      });
      // Touching the membership makes this change conflict with any grant the member is making right now (C05)
      await tx.workspaceMembership.update({
        where: { id: membership.id },
        data: { updatedAt: new Date() },
      });
      await tx.memberPermissionOverride.deleteMany({
        where: { membershipId: membership.id },
      });

      for (const ov of dto.overrides) {
        const permId = permByKey.get(ov.permissionKey);
        if (!permId) continue;
        await tx.memberPermissionOverride.create({
          data: {
            workspaceId,
            membershipId: membership.id,
            permissionId: permId,
            effect: ov.effect,
            scope: ov.effect === 'DENY' ? PermissionScope.NO_ACCESS : ov.scope || PermissionScope.ALL,
            grantedBy: userId,
            reason: ov.reason,
          },
        });
      }
    });

    if (this.authz.invalidateAndNotify) {
      await this.authz.invalidateAndNotify(workspaceId, membership.userId, userId, 'MEMBER_OVERRIDES_UPDATED', true);
    } else {
      this.authz.invalidatePermissionCache(workspaceId, membership.userId);
    }

    await this.outbox
      ?.recordEvent({
        eventType: 'workspace.permission.changed',
        workspaceId,
        actorId: userId,
        resourceType: 'workspace',
        resourceId: workspaceId,
        data: {
          targetUserId: membership.userId,
          change_summary: `${dto.overrides?.length || 0} individual permission setting(s) changed`,
        },
      })
      .catch(() => null);

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'member.permissions.overridden',
      resourceType: 'workspace_membership',
      resourceId: membership.id,
      newValues: { targetUserId: membership.userId, overrides: dto.overrides },
    });

    return this.getMemberEffectivePermissions(userId, workspaceId, memberId);
  }
}
