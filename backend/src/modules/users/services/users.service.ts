import { isLocalRuntime } from '../../../config/runtime-mode';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PersonalWorkspaceService } from '../../workspaces/services/personal-workspace.service';
import { WorkspacesService } from '../../workspaces/services/workspaces.service';
import { UpdateProfileDto } from '../dto/update-profile.dto';
import { OnboardingDto } from '../dto/onboarding.dto';
import { AuthRepository } from '../../auth/services/auth-repository.service';
import { isDatabaseConnectionError, isLocalDevEnvironment } from '../../auth/auth.constants';
import { AuthService } from '../../auth/services/auth.service';
import { isValidTimeZone } from '../../../common/utils/timezone-date.util';
import { inspectAndValidateUpload } from '../../integrations/file-security.util';

@Injectable()
export class UsersService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;
  @Optional() @Inject(PlatformStorageService) private readonly platformStorage?: PlatformStorageService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly personalWorkspaceService: PersonalWorkspaceService,
    private readonly authRepository: AuthRepository,
    private readonly workspacesService: WorkspacesService,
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

    // The profile comes first: the owner's employee record takes the name from it
    await this.authRepository.updateUser(userId, {
      displayName: dto.displayName.trim(),
      avatarUrl: dto.avatarUrl ? dto.avatarUrl.trim() : existing.avatarUrl,
      locale: dto.locale || existing.locale,
      timezone: dto.timezone || existing.timezone,
      ...(existing.termsAcceptedAt ? {} : { termsAcceptedAt: new Date() }),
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
    if (
      workspaceSystem &&
      !existing.onboardingCompletedAt &&
      !dto.skipWorkspaceCreation &&
      dto.workspaceName?.trim()
    ) {
      const ws = await this.workspacesService.createWorkspace(
        userId,
        {
          name: dto.workspaceName.trim(),
          businessName: dto.businessName?.trim(),
          industryType: dto.industryType?.trim(),
          country: dto.country?.trim(),
          workspaceSize: dto.workspaceSize?.trim(),
          currency: dto.currency?.trim(),
          enabledModules: dto.enabledModules,
          type: dto.workspaceType || 'TEAM',
          timezone: dto.timezone || existing.timezone || 'UTC',
        },
        false,
        `onboarding:${userId}`,
      );
      await this.prisma.userWorkspacePreference
        ?.upsert({
          where: { userId },
          create: { userId, lastActiveWorkspaceId: ws.id },
          update: { lastActiveWorkspaceId: ws.id },
        })
        .catch(() => null);
      initialWorkspace = { id: ws.id, name: ws.name, slug: ws.slug, type: ws.type };
    }

    const updated = await this.authRepository.updateUser(userId, {
      onboardingCompletedAt: existing.onboardingCompletedAt || new Date(),
    });
    await this.prisma.userOnboarding
      ?.updateMany({ where: { userId, status: 'IN_PROGRESS' }, data: { status: 'COMPLETED', completedAt: new Date() } })
      .catch(() => null);

    await this.auditService.logEvent({
      userId,
      action: 'auth.onboarding.completed',
      resourceType: 'user',
      resourceId: userId,
      ipAddress,
      userAgent,
    });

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
      if (isLocalRuntime()) {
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
      if (isLocalRuntime()) {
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
    const inspected = inspectAndValidateUpload({
      originalFileName: file?.originalname || 'avatar.png',
      mimeType: file?.mimetype,
      buffer: file?.buffer,
      maxBytes: 5 * 1024 * 1024,
      requireImage: true,
    });
    const uploaded = await this.platformStorage.uploadFile({
      workspaceId: null,
      ownerUserId: userId,
      entityType: 'USER_AVATAR',
      entityId: userId,
      originalFileName: inspected.cleanFileName,
      mimeType: inspected.verifiedMimeType,
      buffer: inspected.buffer,
      isPrivate: true,
    });
    const avatarUrl = `/api/v1/files/assets/${uploaded.assetId}/download?inline=1`;
    let updated: any;
    try {
      updated = await this.authRepository.updateUser(userId, { avatarUrl });
    } catch (err) {
      await this.platformStorage
        .deleteObject({
          providerKey: uploaded.providerKey,
          storageKey: uploaded.storageKey,
          bucketName: uploaded.bucketName,
          assetId: uploaded.assetId,
        })
        .catch(() => undefined);
      throw err;
    }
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
