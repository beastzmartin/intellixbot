import { EntitlementsService } from '../../saas/core/entitlements.service';
import { BadRequestException, ForbiddenException, Inject, Injectable, Optional } from '@nestjs/common';
import { Session, User } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { WorkspaceAuthPolicyDto } from '../dto/multi-login.dto';
import { AuthRepository } from './auth-repository.service';
import { PolicyView, WorkspaceAuthPolicyService } from './workspace-auth-policy.service';

/** Owner-facing administration of one workspace's sign-in policy. */
@Injectable()
export class WorkspaceAuthPolicyAdminService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly repo: AuthRepository,
    private readonly policies: WorkspaceAuthPolicyService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  async get(userId: string, workspaceId: string): Promise<PolicyView> {
    await this.authz.assertPermission(userId, PermissionKey.SETTINGS_SECURITY, { workspaceId });
    return this.policies.get(workspaceId);
  }

  /** What the caller still has to do to enter this workspace. Reveals nothing to non-members. */
  async status(user: User, session: Session, workspaceId: string) {
    const matrix = await this.authz.resolveEffectivePermissionMatrix(user.id, workspaceId);
    if (!matrix.isOwner && !matrix.role) {
      throw new ForbiddenException({
        code: 'WORKSPACE_ACCESS_DENIED',
        message: 'You do not have access to this workspace.',
      });
    }
    const requirements = WorkspaceAuthPolicyService.evaluate(
      await this.policies.get(workspaceId),
      user,
      session,
      WorkspaceAuthPolicyService.isPrivilegedRole(matrix.isOwner, matrix.role?.key),
    );
    return { satisfied: requirements.length === 0, requirements };
  }

  async update(user: User, session: Session, workspaceId: string, dto: WorkspaceAuthPolicyDto) {
    const matrix = await this.authz.resolveEffectivePermissionMatrix(user.id, workspaceId);
    await this.authz.assertPermission(user.id, PermissionKey.SETTINGS_SECURITY, { workspaceId });
    if ((matrix.workspaceType || '').toUpperCase() === 'PERSONAL') {
      throw new BadRequestException({
        code: 'PERSONAL_WORKSPACE_POLICY',
        message: 'Sign-in policies apply to team and business workspaces.',
      });
    }
    const current = await this.policies.get(workspaceId);
    const next: PolicyView = {
      ...current,
      ...Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)),
    };
    // Guard against an owner locking themselves (and therefore everyone) out.
    const unmet = WorkspaceAuthPolicyService.evaluate(next, user, session, true);
    if (unmet.length) {
      throw new BadRequestException({
        code: 'POLICY_WOULD_LOCK_YOU_OUT',
        message: `You do not meet this policy yourself yet: ${unmet[0].message}`,
        requirements: unmet,
      });
    }
    await this.entitlements?.assertFeature(workspaceId, 'advanced_security');
    await this.repo.saveWorkspacePolicy(workspaceId, {
      ...next,
      allowedMethods: next.allowedMethods ? JSON.stringify(next.allowedMethods) : null,
      privilegedAllowedMethods: next.privilegedAllowedMethods
        ? JSON.stringify(next.privilegedAllowedMethods)
        : null,
      updatedBy: user.id,
    });
    this.policies.invalidate(workspaceId);
    await this.audit.logEvent({
      userId: user.id,
      workspaceId,
      action: 'workspace.auth_policy.updated',
      resourceType: 'workspace_auth_policy',
      resourceId: workspaceId,
      previousValues: { ...current },
      newValues: { ...next },
    });
    return next;
  }
}
