import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { Session, User, WorkspaceAuthPolicy } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  ORG_INHERITED_WORKSPACE_CAPABILITY_SET,
  PermissionScope,
} from '../../rbac/constants/permissions.constant';
import {
  LOGIN_METHODS,
  LoginMethod,
  PRIVILEGED_PERMISSION_KEYS,
  PRIVILEGED_ROLE_KEYS,
  PrivilegedRoleContext,
  hasPrivilegedPermissions,
  isPrivilegedRoleKey,
} from '../auth.constants';
import { requestAuthContext } from '../request-auth-context';
import { AuthRepository } from './auth-repository.service';

export { PRIVILEGED_PERMISSION_KEYS, PRIVILEGED_ROLE_KEYS };
export type { PrivilegedRoleContext };

export interface ActorPolicyContext {
  hasAccess: boolean;
  privileged: boolean;
  memberMethods: LoginMethod[] | null;
  rawAllowedLoginMethods: string | null;
  workspaceType?: string | null;
}

export interface PolicyRequirement {
  code:
    | 'VERIFIED_EMAIL_REQUIRED'
    | 'VERIFIED_PHONE_REQUIRED'
    | 'MFA_REQUIRED'
    | 'LOGIN_METHOD_NOT_ALLOWED'
    | 'REAUTHENTICATION_REQUIRED';
  message: string;
  allowedMethods?: string[];
}

export interface PolicyView {
  allowedMethods: LoginMethod[] | null;
  privilegedAllowedMethods: LoginMethod[] | null;
  requireVerifiedEmail: boolean;
  requireVerifiedPhone: boolean;
  requireMfa: boolean;
  requireMfaForPrivileged: boolean;
  sessionMaxAgeMinutes: number | null;
  invitationExpiryDays: number | null;
  guestAccessDays: number | null;
}

export const DEFAULT_POLICY: PolicyView = {
  allowedMethods: null,
  privilegedAllowedMethods: null,
  requireVerifiedEmail: false,
  requireVerifiedPhone: false,
  requireMfa: false,
  requireMfaForPrivileged: false,
  sessionMaxAgeMinutes: null,
  invitationExpiryDays: null,
  guestAccessDays: null,
};

const CACHE_TTL_MS = 5_000;

function parseMethods(raw: string | null): LoginMethod[] | null {
  if (!raw) return null;
  try {
    const list = JSON.parse(raw) as string[];
    return Array.isArray(list)
      ? list.filter((m): m is LoginMethod => LOGIN_METHODS.includes(m as LoginMethod))
      : null;
  } catch {
    return null;
  }
}

/**
 * Evaluates one workspace's sign-in policy against the current session. Policies never sign a user
 * out and never affect their personal workspace or any other organization.
 */
@Injectable()
export class WorkspaceAuthPolicyService {
  private readonly cache = new Map<string, { at: number; view: PolicyView }>();

  constructor(
    private readonly repo: AuthRepository,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  static toView(row: WorkspaceAuthPolicy | null): PolicyView {
    if (!row) return DEFAULT_POLICY;
    return {
      allowedMethods: parseMethods(row.allowedMethods),
      privilegedAllowedMethods: parseMethods(row.privilegedAllowedMethods),
      requireVerifiedEmail: row.requireVerifiedEmail,
      requireVerifiedPhone: row.requireVerifiedPhone,
      requireMfa: row.requireMfa,
      requireMfaForPrivileged: row.requireMfaForPrivileged,
      sessionMaxAgeMinutes: row.sessionMaxAgeMinutes,
      invitationExpiryDays: row.invitationExpiryDays,
      guestAccessDays: row.guestAccessDays,
    };
  }

  async get(workspaceId: string): Promise<PolicyView> {
    const hit = this.cache.get(workspaceId);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.view;
    const view = WorkspaceAuthPolicyService.toView(await this.repo.getWorkspacePolicy(workspaceId));
    if (this.cache.size > 2000) this.cache.clear();
    this.cache.set(workspaceId, { at: Date.now(), view });
    return view;
  }

  invalidate(workspaceId: string): void {
    this.cache.delete(workspaceId);
  }

  static evaluate(
    policy: PolicyView,
    user: Pick<User, 'emailVerifiedAt' | 'phoneVerifiedAt'>,
    session: Pick<Session, 'authMethods' | 'mfaVerifiedAt' | 'lastAuthenticatedAt'>,
    privileged: boolean,
    now = Date.now(),
    memberMethods: string[] | null = null,
  ): PolicyRequirement[] {
    const out: PolicyRequirement[] = [];
    if (policy.requireVerifiedEmail && !user.emailVerifiedAt) {
      out.push({
        code: 'VERIFIED_EMAIL_REQUIRED',
        message: 'This workspace requires a verified email address on your account.',
      });
    }
    if (policy.requireVerifiedPhone && !user.phoneVerifiedAt) {
      out.push({
        code: 'VERIFIED_PHONE_REQUIRED',
        message: 'This workspace requires a verified mobile number on your account.',
      });
    }
    if (
      (policy.requireMfa || (privileged && policy.requireMfaForPrivileged)) &&
      !session.mfaVerifiedAt
    ) {
      out.push({
        code: 'MFA_REQUIRED',
        message: 'This workspace requires two-factor authentication.',
      });
    }
    const byPolicy = (privileged && policy.privilegedAllowedMethods) || policy.allowedMethods;
    // An individual restriction narrows the workspace rule; it can never widen it
    const allowed = memberMethods
      ? memberMethods.filter((m) => !byPolicy || byPolicy.includes(m as LoginMethod))
      : byPolicy;
    if (allowed) {
      const used = session.authMethods ? (JSON.parse(session.authMethods) as string[]) : [];
      if (!used.some((m) => allowed.includes(m as LoginMethod))) {
        out.push({
          code: 'LOGIN_METHOD_NOT_ALLOWED',
          message: 'This workspace requires a different sign-in method.',
          allowedMethods: [...allowed],
        });
      }
    }
    if (policy.sessionMaxAgeMinutes) {
      const at = session.lastAuthenticatedAt ? new Date(session.lastAuthenticatedAt).getTime() : 0;
      if (now - at > policy.sessionMaxAgeMinutes * 60_000) {
        out.push({
          code: 'REAUTHENTICATION_REQUIRED',
          message: 'This workspace asks you to confirm your identity again.',
        });
      }
    }
    return out;
  }

  /** Unmet requirements for the current request. Empty when there is no request session. */
  async unmetForActor(
    actorId: string,
    workspaceId: string,
    privileged: boolean,
    allowedLoginMethods?: string | null,
  ): Promise<PolicyRequirement[]> {
    const ctx = requestAuthContext.forActor(actorId);
    if (!ctx) return [];
    const policy = await this.get(workspaceId);
    const memberMethods = parseMethods(allowedLoginMethods || null);
    if (policy === DEFAULT_POLICY && !memberMethods) return [];
    return WorkspaceAuthPolicyService.evaluate(
      policy,
      ctx.user,
      ctx.session,
      privileged,
      Date.now(),
      memberMethods,
    );
  }

  static parseMethods(raw: string | null | undefined): LoginMethod[] | null {
    return parseMethods(raw || null);
  }

  static hasPrivilegedPermissions(permissionKeys?: Iterable<string> | null): boolean {
    return hasPrivilegedPermissions(permissionKeys);
  }

  static isPrivilegedRole(
    isOwner: boolean,
    roleKey?: string | null,
    context?: PrivilegedRoleContext,
  ): boolean {
    return isPrivilegedRoleKey(isOwner, roleKey, context);
  }

  /**
   * Resolves active workspace access, privilege status (including HR/payroll/managerial roles,
   * custom roles with sensitive permissions, and active ORG_INHERITED admins), and member login method limits.
   */
  async resolveActorPolicyContext(actorId: string, workspaceId: string): Promise<ActorPolicyContext> {
    if (typeof this.prisma?.workspace?.findUnique !== 'function') {
      return {
        hasAccess: false,
        privileged: false,
        memberMethods: null,
        rawAllowedLoginMethods: null,
        workspaceType: null,
      };
    }

    const now = new Date();
    const ws = await this.prisma.workspace
      .findUnique({
        where: { id: workspaceId },
        select: {
          ownerId: true,
          organizationId: true,
          visibility: true,
          type: true,
          status: true,
          deletedAt: true,
          members: {
            where: { userId: actorId },
            select: {
              status: true,
              expiresAt: true,
              allowedLoginMethods: true,
              role: {
                select: {
                  key: true,
                  permissions: {
                    where: { granted: true, scope: { not: PermissionScope.NO_ACCESS } },
                    select: { permission: { select: { key: true } } },
                  },
                },
              },
              permissionOverrides: {
                select: { effect: true, scope: true, permission: { select: { key: true } } },
              },
            },
          },
        },
      })
      .catch(() => null);

    if (!ws || ws.deletedAt || ws.status === 'DELETED') {
      return {
        hasAccess: false,
        privileged: false,
        memberMethods: null,
        rawAllowedLoginMethods: null,
        workspaceType: null,
      };
    }

    const isPersonal = (ws.type || '').toUpperCase() === 'PERSONAL';
    const isOwner = ws.ownerId === actorId;
    if (isPersonal && !isOwner) {
      return {
        hasAccess: false,
        privileged: false,
        memberMethods: null,
        rawAllowedLoginMethods: null,
        workspaceType: ws.type,
      };
    }

    const memberRaw = ws.members?.[0];
    if (memberRaw) {
      const expired = memberRaw.expiresAt && new Date(memberRaw.expiresAt) <= now;
      if ((memberRaw.status && memberRaw.status !== 'ACTIVE') || expired) {
        return {
          hasAccess: false,
          privileged: false,
          memberMethods: null,
          rawAllowedLoginMethods: null,
          workspaceType: ws.type,
        };
      }
    }
    const member = memberRaw;
    const grantedKeys = new Set<string>();
    for (const rp of member?.role?.permissions || []) {
      if (rp?.permission?.key) grantedKeys.add(rp.permission.key);
    }

    let orgAccess = false;
    let isOrgOwner = false;
    let orgRoleKey: string | null = null;
    if (
      ws.organizationId &&
      !isPersonal &&
      (Boolean(member) || ws.visibility !== 'PRIVATE') &&
      typeof (this.prisma as any).organization?.findUnique === 'function'
    ) {
      const org = await (this.prisma as any).organization
        .findUnique({
          where: { id: ws.organizationId },
          select: {
            ownerId: true,
            status: true,
            deletedAt: true,
            members: {
              where: { userId: actorId, status: 'ACTIVE' },
              select: {
                role: {
                  select: {
                    key: true,
                    permissions: {
                      where: { granted: true, scope: { not: PermissionScope.NO_ACCESS } },
                      select: { permission: { select: { key: true } } },
                    },
                  },
                },
              },
            },
          },
        })
        .catch(() => null);

      if (org && !org.deletedAt && ['SUSPENDED', 'DELETED'].includes(org.status)) {
        return {
          hasAccess: false,
          privileged: false,
          memberMethods: null,
          rawAllowedLoginMethods: null,
          workspaceType: ws.type,
        };
      }

      if (org && !org.deletedAt && org.status === 'ACTIVE') {
        if (org.ownerId === actorId) {
          isOrgOwner = true;
          orgAccess = true;
          for (const k of ORG_INHERITED_WORKSPACE_CAPABILITY_SET) grantedKeys.add(k);
        } else {
          const orgMember = org.members?.[0];
          if (orgMember?.role) {
            orgRoleKey = orgMember.role.key || null;
            for (const rp of orgMember.role.permissions || []) {
              const key = rp?.permission?.key;
              if (key && ORG_INHERITED_WORKSPACE_CAPABILITY_SET.has(key)) {
                orgAccess = true;
                grantedKeys.add(key);
              }
            }
          }
        }
      }
    }

    for (const ov of member?.permissionOverrides || []) {
      const key = ov?.permission?.key;
      if (!key) continue;
      if (ov.effect === 'DENY' || ov.scope === PermissionScope.NO_ACCESS) {
        grantedKeys.delete(key);
      } else if (ov.effect === 'ALLOW') {
        grantedKeys.add(key);
      }
    }

    const rawAllowedLoginMethods = member?.allowedLoginMethods || null;
    return {
      hasAccess: Boolean(isOwner || member || orgAccess),
      privileged: WorkspaceAuthPolicyService.isPrivilegedRole(isOwner, member?.role?.key, {
        grantedPermissionKeys: grantedKeys,
        isOrgOwner,
        orgRoleKey,
      }),
      memberMethods: parseMethods(rawAllowedLoginMethods),
      rawAllowedLoginMethods,
      workspaceType: ws.type,
    };
  }

  /** Resolves privilege itself; used where membership has not already been loaded. */
  async assertSatisfied(actorId: string, workspaceId: string): Promise<void> {
    const authCtx = requestAuthContext.forActor(actorId);
    if (!authCtx) return;
    // A platform administrator signed in as the user proved MFA on their own admin account; the
    // workspace's sign-in requirements are about the member's own credentials.
    if ((authCtx as { session?: { impersonatorId?: string | null } }).session?.impersonatorId) return;
    const ctx = await this.resolveActorPolicyContext(actorId, workspaceId);
    const unmet = await this.unmetForActor(
      actorId,
      workspaceId,
      ctx.privileged,
      ctx.rawAllowedLoginMethods,
    );
    if (unmet.length) throw WorkspaceAuthPolicyService.error(workspaceId, unmet);
  }

  static error(workspaceId: string, requirements: PolicyRequirement[]): ForbiddenException {
    return new ForbiddenException({
      code: 'WORKSPACE_SIGN_IN_POLICY',
      message: requirements[0].message,
      workspaceId,
      requirements,
    });
  }
}
