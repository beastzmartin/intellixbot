import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PersonalWorkspaceService } from '../../workspaces/services/personal-workspace.service';
import { resolveDefaultWorkspaceModules } from '../../rbac/constants/permissions.constant';
import { UpdateProfileDto } from '../dto/update-profile.dto';
import { OnboardingDto } from '../dto/onboarding.dto';
import { AuthRepository } from '../../auth/services/auth-repository.service';
import { isDatabaseConnectionError, isLocalDevEnvironment } from '../../auth/auth.constants';
import { AuthService } from '../../auth/services/auth.service';
import { isValidTimeZone } from '../../../common/utils/timezone-date.util';

@Injectable()
export class UsersService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;
  @Optional() @Inject(PlatformSettingsService) private readonly platformSettings?: PlatformSettingsService;
  @Optional() @Inject(PlatformStorageService) private readonly platformStorage?: PlatformStorageService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly personalWorkspaceService: PersonalWorkspaceService,
    private readonly authRepository: AuthRepository,
    @Optional() private readonly authz?: AuthorizationService,
  ) { }

  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const existing = await this.authRepository.findUserById(userId);

    if (!existing) {
      throw new NotFoundException('User not found.');
    }

    if (
      dto.email !== undefined &&
      dto.email.trim().toLowerCase() !== (existing.email || '').toLowerCase()
    ) {
      throw new BadRequestException({
        code: 'EMAIL_CHANGE_REQUIRES_VERIFICATION',
        message: 'Email addresses are added or changed under Account Settings > Login Methods, where they are verified first.',
      });
    }

    if (dto.timezone !== undefined && !isValidTimeZone(dto.timezone.trim())) {
      throw new BadRequestException({
        code: 'INVALID_TIMEZONE',
        message: `Invalid IANA timezone "${dto.timezone}".`,
      });
    }

    const updated = await this.authRepository.updateUser(userId, {
        ...(dto.displayName !== undefined ? { displayName: dto.displayName.trim() } : {}),
        ...(dto.avatarUrl !== undefined ? { avatarUrl: dto.avatarUrl.trim() } : {}),
        ...(dto.locale !== undefined ? { locale: dto.locale.trim() } : {}),
        ...(dto.timezone !== undefined ? { timezone: dto.timezone.trim() } : {}),
        ...(dto.timeFormat !== undefined ? { timeFormat: dto.timeFormat } : {}),
    });

    await this.auditService.logEvent({
      userId,
      action: 'user.profile.updated',
      resourceType: 'user',
      resourceId: userId,
      metadata: { fields: Object.keys(dto) },
      ipAddress,
      userAgent,
    });

    return {
      id: updated.id,
      phoneNumber: updated.phoneNumber,
      email: updated.email,
      displayName: updated.displayName,
      avatarUrl: updated.avatarUrl,
      locale: updated.locale,
      timezone: updated.timezone,
      timeFormat: (updated as any).timeFormat || '12H',
      status: updated.status,
      phoneVerified: !!updated.phoneVerifiedAt,
      emailVerified: !!updated.emailVerifiedAt,
      onboardingCompleted: !!updated.onboardingCompletedAt,
    };
  }

  async completeOnboarding(
    userId: string,
    dto: OnboardingDto,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const existing = await this.authRepository.findUserById(userId);

    if (!existing) {
      throw new NotFoundException('User not found.');
    }

    const updated = await this.authRepository.updateUser(userId, {
        displayName: dto.displayName.trim(),
        avatarUrl: dto.avatarUrl ? dto.avatarUrl.trim() : existing.avatarUrl,
        locale: dto.locale || existing.locale,
        timezone: dto.timezone || existing.timezone,
        onboardingCompletedAt: new Date(),
        ...(existing.termsAcceptedAt ? {} : { termsAcceptedAt: new Date() }),
    });

    await this.auditService.logEvent({
      userId,
      action: 'auth.onboarding.completed',
      resourceType: 'user',
      resourceId: userId,
      ipAddress,
      userAgent,
    });

    // Check if user already belongs to an invited workspace or explicitly skipped workspace creation
    const existingMemberships = await this.prisma.workspaceMembership
      .count({ where: { userId, status: 'ACTIVE' } })
      .catch((err: unknown) => {
        if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) return 0;
        throw err;
      });

    let initialWorkspace: { id: string; name: string; slug: string; type: string } | null = null;
    const workspaceSystem = existingMemberships === 0 || ((await this.authz?.canUseWorkspaceSystem(userId)) ?? true);
    if (workspaceSystem && !dto.skipWorkspaceCreation && dto.workspaceName?.trim()) {
      const slug = `${dto.workspaceName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '-')}-${Math.random().toString(36).substring(2, 6)}`;

      const normalizedType =
        dto.workspaceType === 'BUSINESS' || dto.workspaceType === 'ORGANIZATION'
          ? 'ORGANIZATION'
          : 'TEAM';
      const resolvedModules = dto.enabledModules?.length
        ? dto.enabledModules
        : resolveDefaultWorkspaceModules(normalizedType);
      const modulesJson = JSON.stringify(resolvedModules);

      if ((await this.platformSettings?.get('saas.workspaceCreationEnabled')) === false) {
        throw new ForbiddenException({
          code: 'WORKSPACE_CREATION_DISABLED',
          message: 'Creating new workspaces is turned off right now. You can still join by invitation.',
        });
      }

      const ownerRole = await this.prisma.role.findFirst({
        where: { key: 'OWNER', scope: 'WORKSPACE', isSystemRole: true, workspaceId: null },
      });

      if (ownerRole) {
        const createdWs = await this.prisma.$transaction(async (tx) => {
          const ws = await tx.workspace.create({
            data: {
              ownerId: userId,
              name: dto.workspaceName!.trim(),
              slug,
              businessName: dto.businessName?.trim(),
              industryType: dto.industryType?.trim(),
              country: dto.country?.trim() || null,
              workspaceSize: dto.workspaceSize?.trim() || null,
              currency: dto.currency?.trim() || 'USD',
              enabledModules: modulesJson,
              type: normalizedType,
              visibility: 'PRIVATE',
              timezone: dto.timezone || existing.timezone || 'UTC',
              brandName: dto.workspaceName!.trim(),
              brandColor: '#4f46e5',
              color: '#4f46e5',
              createdBy: userId,
            } as any,
          });

          const mem = await tx.workspaceMembership.create({
            data: {
              workspaceId: ws.id,
              userId,
              roleId: ownerRole.id,
              status: 'ACTIVE',
              memberType: 'OWNER',
              employeeCode: 'EMP-0001',
            } as any,
          });

          if ((tx as any).employee?.create) {
            await tx.employee.create({
              data: {
                workspaceId: ws.id,
                userId,
                membershipId: mem.id,
                employeeCode: 'EMP-0001',
                fullName: updated.displayName || 'Workspace Owner',
                email: updated.email,
                phoneNumber: updated.phoneNumber,
                designation: 'Workspace Owner',
                employmentType: 'FULL_TIME',
                joiningDate: new Date(),
                status: 'ACTIVE',
              },
            });
          }

          if ((tx as any).workspaceSettings?.create) {
            await tx.workspaceSettings.create({
              data: {
                workspaceId: ws.id,
                enabledModules: modulesJson,
              } as any,
            });
          }

          if ((tx as any).userWorkspacePreference?.upsert) {
            await tx.userWorkspacePreference.upsert({
              where: { userId },
              create: { userId, lastActiveWorkspaceId: ws.id },
              update: { lastActiveWorkspaceId: ws.id },
            });
          }

          return ws;
        });

        initialWorkspace = { id: createdWs.id, name: createdWs.name, slug: createdWs.slug, type: normalizedType };
      }
    }

    // Automatically guarantee every internal/hybrid user has one private Personal Workspace
    // without creating extra team/business workspaces when joining via invitation
    const personalWorkspace =
      (existing as any)?.accountType === 'EXTERNAL_CLIENT' || !workspaceSystem
        ? null
        : await this.personalWorkspaceService.getOrCreatePersonalWorkspace(userId).catch(() => null);

    return {
      id: updated.id,
      phoneNumber: updated.phoneNumber,
      email: updated.email,
      displayName: updated.displayName,
      avatarUrl: updated.avatarUrl,
      locale: updated.locale,
      timezone: updated.timezone,
      status: updated.status,
      phoneVerified: !!updated.phoneVerifiedAt,
      emailVerified: !!updated.emailVerifiedAt,
      onboardingCompleted: true,
      // Never stored unverified; the client offers the verification flow instead
      emailVerificationRequired: Boolean(
        dto.email && dto.email.trim().toLowerCase() !== (existing.email || '').toLowerCase(),
      ),
      initialWorkspace,
      existingMembershipsCount: existingMemberships,
      personalWorkspace: personalWorkspace
        ? {
            id: personalWorkspace.id,
            name: personalWorkspace.name,
            slug: personalWorkspace.slug,
          }
        : null,
    };
  }

  async getProfile(userId: string) {
    let user: any = null;
    try {
      user = await this.prisma.user.findUnique({
        where: { id: userId },
        include: {
          departmentMemberships: {
            include: {
              department: {
                select: {
                  id: true,
                  workspaceId: true,
                  name: true,
                  code: true,
                  icon: true,
                  color: true,
                  status: true,
                  manager: {
                    select: {
                      id: true,
                      displayName: true,
                      avatarUrl: true,
                      phoneNumber: true,
                    },
                  },
                },
              },
            },
          },
        },
      });
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') {
        const devUser = AuthService.getDevUser(userId);
        if (devUser) {
          return {
            id: devUser.id,
            phoneNumber: devUser.phoneNumber,
            email: devUser.email,
            emailVerified: !!devUser.emailVerifiedAt,
            displayName: devUser.displayName,
            avatarUrl: devUser.avatarUrl,
            locale: devUser.locale || 'en',
            timezone: devUser.timezone || 'UTC',
            timeFormat: (devUser as any).timeFormat || '12H',
            status: devUser.status || 'ACTIVE',
            phoneVerified: !!devUser.phoneVerifiedAt,
            onboardingCompleted: !!devUser.onboardingCompletedAt,
            departmentMemberships: [],
          };
        }
      }
      throw err;
    }

    if (!user) {
      if (process.env.NODE_ENV !== 'production') {
        const devUser = AuthService.getDevUser(userId);
        if (devUser) {
          return {
            id: devUser.id,
            phoneNumber: devUser.phoneNumber,
            email: devUser.email,
            emailVerified: !!devUser.emailVerifiedAt,
            displayName: devUser.displayName,
            avatarUrl: devUser.avatarUrl,
            locale: devUser.locale || 'en',
            timezone: devUser.timezone || 'UTC',
            timeFormat: (devUser as any).timeFormat || '12H',
            status: devUser.status || 'ACTIVE',
            phoneVerified: !!devUser.phoneVerifiedAt,
            onboardingCompleted: !!devUser.onboardingCompletedAt,
            departmentMemberships: [],
          };
        }
      }
      throw new NotFoundException('User not found.');
    }

    return {
      id: user.id,
      phoneNumber: user.phoneNumber,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      locale: user.locale,
      timezone: user.timezone,
      timeFormat: user.timeFormat || '12H',
      status: user.status,
      phoneVerified: !!user.phoneVerifiedAt,
      emailVerified: !!user.emailVerifiedAt,
      onboardingCompleted: !!user.onboardingCompletedAt,
      departmentMemberships: (user.departmentMemberships || []).map((m: any) => ({
        id: m.id,
        departmentId: m.departmentId,
        departmentRole: m.departmentRole,
        joinedAt: m.joinedAt,
        department: m.department,
      })),
    };
  }

  async uploadAvatar(
    userId: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
    ipAddress?: string,
    userAgent?: string,
  ) {
    if (!this.platformStorage) {
      throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'Storage service is unavailable.' });
    }
    if (!String(file.mimetype || '').startsWith('image/')) {
      throw new BadRequestException({ code: 'INVALID_AVATAR_TYPE', message: 'Profile avatar must be an image.' });
    }
    const uploaded = await this.platformStorage.uploadFile({
      workspaceId: null,
      ownerUserId: userId,
      entityType: 'USER_AVATAR',
      entityId: userId,
      originalFileName: file.originalname || 'avatar.png',
      mimeType: file.mimetype || 'image/png',
      buffer: file.buffer,
      isPrivate: true,
    });
    const avatarUrl = `/api/v1/files/assets/${uploaded.assetId}/download?inline=1`;
    const updated = await this.authRepository.updateUser(userId, { avatarUrl });
    await this.auditService.logEvent({
      userId,
      action: 'user.avatar_uploaded',
      resourceType: 'user',
      resourceId: userId,
      newValues: { assetId: uploaded.assetId, providerKey: uploaded.providerKey },
      ipAddress,
      userAgent,
    });
    return {
      avatarUrl: updated.avatarUrl || avatarUrl,
      asset: uploaded,
    };
  }
}
