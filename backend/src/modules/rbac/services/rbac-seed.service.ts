import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  PERMISSION_DEFINITIONS,
  SystemRoleKey,
  ORGANIZATION_ROLE_PERMISSIONS,
  WORKSPACE_ROLE_PERMISSIONS,
  PermissionKey,
  PermissionScope,
  getDefaultRolePermissionScope,
} from '../constants/permissions.constant';
import { RETIRED_ROLE_PERMISSIONS } from '../constants/team-access.constant';

@Injectable()
export class RbacSeedService implements OnModuleInit {
  private readonly logger = new Logger(RbacSeedService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    try {
      await this.seedPermissionsAndRoles();
    } catch (error) {
      this.logger.warn(`Deferred RBAC seeding: ${(error as Error).message}`);
    }
  }

  /**
   * Idempotently seeds standard system permissions, system roles, and role-permission mappings with scopes.
   */
  async seedPermissionsAndRoles(): Promise<void> {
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

    // 2. Seed Organization System Roles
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
      await this.syncRolePermissions(roleId!, roleKey, targetKeys, permMap);
    }

    // 3. Seed Workspace System Roles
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

      const targetKeys = WORKSPACE_ROLE_PERMISSIONS[roleKey] || [];
      await this.syncRolePermissions(roleId!, roleKey, targetKeys, permMap);

      const retired = (RETIRED_ROLE_PERMISSIONS[roleKey] || [])
        .map((key) => permMap.get(key))
        .filter((id): id is string => Boolean(id));
      if (retired.length > 0) {
        await this.prisma.rolePermission.deleteMany({
          where: { roleId: roleId!, permissionId: { in: retired } },
        });
      }
    }

    this.logger.log('RBAC Permissions and System Roles initialized successfully.');
  }

  private async syncRolePermissions(
    roleId: string,
    roleKey: SystemRoleKey,
    keys: PermissionKey[],
    permMap: Map<string, string>,
  ): Promise<void> {
    for (const key of keys) {
      const permId = permMap.get(key);
      if (permId) {
        const defaultScope: PermissionScope = getDefaultRolePermissionScope(roleKey, key);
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
          update: {},
        });
      }
    }
  }
}
