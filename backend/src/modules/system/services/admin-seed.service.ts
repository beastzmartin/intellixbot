import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthService } from '../../auth/services/auth.service';

@Injectable()
export class AdminSeedService implements OnModuleInit {
  private readonly logger = new Logger(AdminSeedService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  async onModuleInit() {
    try {
      await this.seedAdminAndDefaults();
    } catch (error) {
      this.logger.warn(`Deferred Admin Seeding: ${(error as Error).message}`);
    }
  }

  async seedAdminAndDefaults(): Promise<void> {
    const adminPhone =
      this.configService?.get<string>('auth.admin.phoneNumber') ||
      process.env.ADMIN_PHONE_NUMBER ||
      '';
    if (!adminPhone) {
      // Never seed an owner account for a number nobody configured.
      this.logger.log('[AdminSeed] ADMIN_PHONE_NUMBER is not set; skipping admin seeding.');
      return;
    }
    const adminName =
      this.configService?.get<string>('auth.admin.displayName') ||
      process.env.ADMIN_DISPLAY_NAME ||
      'System Administrator';
    // Register in dev fallback store immediately so it's always accessible
    AuthService.registerDevAdmin(adminPhone, adminName);

    // Check if database is reachable
    const isDbHealthy = await this.prisma.checkHealth();
    if (!isDbHealthy.isHealthy) {
      this.logger.log(
        `[AdminSeed] PostgreSQL is offline; Admin profile '${adminName}' ready in dev fallback.`,
      );
      return;
    }

    // 1. Seed or update Admin User
    let admin = await this.prisma.user.findUnique({
      where: { phoneNumber: adminPhone },
    });

    if (!admin) {
      admin = await this.prisma.user.create({
        data: {
          phoneNumber: adminPhone,
          displayName: adminName,
          status: 'ACTIVE',
          phoneVerifiedAt: new Date(),
          onboardingCompletedAt: new Date(),
          locale: 'en',
          timezone: 'UTC',
        },
      });
      this.logger.log(`Default Admin user created: ${adminName}`);
    } else if (!admin.displayName || !admin.onboardingCompletedAt) {
      admin = await this.prisma.user.update({
        where: { id: admin.id },
        data: {
          displayName: admin.displayName || adminName,
          onboardingCompletedAt: admin.onboardingCompletedAt || new Date(),
          phoneVerifiedAt: admin.phoneVerifiedAt || new Date(),
        },
      });
      this.logger.log(`Default Admin user verified & updated`);
    }

    // 2. Ensure Personal Workspace for Admin
    const personalSlug = `personal-${admin.id.slice(0, 8)}`;
    let personalWorkspace = await this.prisma.workspace.findFirst({
      where: { ownerId: admin.id, type: 'PERSONAL' },
    });

    if (!personalWorkspace) {
      personalWorkspace = await this.prisma.workspace.create({
        data: {
          ownerId: admin.id,
          name: 'Personal Workspace',
          slug: personalSlug,
          type: 'PERSONAL',
          visibility: 'PRIVATE',
          status: 'ACTIVE',
          createdBy: admin.id,
        },
      });
    }

    // 3. Ensure Default Admin Organization
    const defaultOrgSlug = 'atmp-admin';
    let defaultOrg = await this.prisma.organization.findUnique({
      where: { slug: defaultOrgSlug },
    });

    if (!defaultOrg) {
      defaultOrg = await this.prisma.organization.create({
        data: {
          name: 'ATMP Admin Organization',
          slug: defaultOrgSlug,
          description: 'Default primary administrative organization',
          ownerId: admin.id,
          createdBy: admin.id,
          status: 'ACTIVE',
        },
      });
      this.logger.log(`Default Admin Organization created: ${defaultOrg.name}`);
    }

    // 4. Ensure Organization OWNER Role Membership
    const orgOwnerRole = await this.prisma.role.findFirst({
      where: { key: 'OWNER', scope: 'ORGANIZATION', organizationId: null, workspaceId: null },
    });

    if (orgOwnerRole) {
      await this.prisma.organizationMembership.upsert({
        where: {
          organizationId_userId: {
            organizationId: defaultOrg.id,
            userId: admin.id,
          },
        },
        create: {
          organizationId: defaultOrg.id,
          userId: admin.id,
          roleId: orgOwnerRole.id,
          status: 'ACTIVE',
        },
        update: {
          roleId: orgOwnerRole.id,
          status: 'ACTIVE',
        },
      });
    }

    // 5. Ensure Default Organization Workspace
    const defaultWsSlug = 'admin-workspace';
    let defaultWorkspace = await this.prisma.workspace.findFirst({
      where: { organizationId: defaultOrg.id, slug: defaultWsSlug },
    });

    if (!defaultWorkspace) {
      defaultWorkspace = await this.prisma.workspace.create({
        data: {
          organizationId: defaultOrg.id,
          ownerId: admin.id,
          name: 'Main Administrative Workspace',
          slug: defaultWsSlug,
          type: 'ORGANIZATION',
          visibility: 'ORGANIZATION',
          status: 'ACTIVE',
          createdBy: admin.id,
        },
      });
      this.logger.log(`Default Admin Workspace created: ${defaultWorkspace.name}`);
    }

    // 6. Ensure Workspace OWNER Role Membership
    const wsOwnerRole = await this.prisma.role.findFirst({
      where: { key: 'OWNER', scope: 'WORKSPACE', organizationId: null, workspaceId: null },
    });

    if (wsOwnerRole && defaultWorkspace) {
      await this.prisma.workspaceMembership.upsert({
        where: {
          workspaceId_userId: {
            workspaceId: defaultWorkspace.id,
            userId: admin.id,
          },
        },
        create: {
          workspaceId: defaultWorkspace.id,
          userId: admin.id,
          roleId: wsOwnerRole.id,
          status: 'ACTIVE',
        },
        update: {
          roleId: wsOwnerRole.id,
          status: 'ACTIVE',
        },
      });
    }

    this.logger.log(`Admin account ready: ${adminName}`);
  }
}
