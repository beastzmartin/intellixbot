import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, User, UserOnboarding, Workspace } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { verifiedIdentity } from '../../../common/utils/invitation-recipient.util';
import { isValidTimeZone } from '../../../common/utils/timezone-date.util';
import { AuditService } from '../../audit/audit.service';
import { InvitationsService } from '../../invitations/services/invitations.service';
import { ProjectsService } from '../../projects/services/projects.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { TaskUnifiedService } from '../../tasks/services/task-unified.service';
import { PersonalWorkspaceService } from '../../workspaces/services/personal-workspace.service';
import { WorkspacesService } from '../../workspaces/services/workspaces.service';
import {
  BusinessStepDto,
  FirstActionStepDto,
  JoinStepDto,
  ProfileStepDto,
  SaveProgressDto,
  WelcomeStepDto,
  WorkspaceStepDto,
} from '../dto/onboarding-flow.dto';
import {
  ALL_ABILITIES,
  extractInvitationToken,
  nextStep,
  OnboardingAbilities,
  OnboardingStep,
  OnboardingTrack,
  resolveCurrent,
  SKIPPABLE,
  stepsFor,
} from '../onboarding.rules';

const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 8_000;
const DRAFT_LIMIT = 8_000;

interface Resolved {
  user: User;
  row: UserOnboarding;
  track: OnboardingTrack;
  steps: OnboardingStep[];
  current: OnboardingStep;
  workspace: Workspace | null;
  can: OnboardingAbilities;
  invitations: PendingInvitation[];
}

export interface PendingInvitation {
  id: string;
  workspace: { id: string; name: string; logoUrl: string | null };
  role: { key: string; name: string };
  inviter: string | null;
  message: string | null;
  expiresAt: Date;
}

/**
 * The first-run flow. Every change to workspaces, people, tasks and projects goes through the service
 * that already owns it, so permissions, plan limits, tenancy and audit apply exactly as they do elsewhere.
 */
@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly workspaces: WorkspacesService,
    private readonly personal: PersonalWorkspaceService,
    private readonly invitations: InvitationsService,
    private readonly tasks: TaskUnifiedService,
    private readonly projects: ProjectsService,
    private readonly settings: PlatformSettingsService,
  ) {}

  // ------------------------------------------------------------------ State

  async getState(userId: string) {
    const user = await this.loadUser(userId);
    if (user.onboardingCompletedAt) return this.finished(user);
    if (await this.isClientOnly(user)) {
      return { required: false, status: 'NOT_APPLICABLE', redirectTo: '/client-portal' };
    }
    return this.present(await this.resolve(user));
  }

  private async loadUser(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });
    return user;
  }

  private async isClientOnly(user: User): Promise<boolean> {
    return user.accountType === 'EXTERNAL_CLIENT' && !(await this.membershipOf(user.id));
  }

  private async finished(user: User) {
    const row = await this.prisma.userOnboarding.findUnique({ where: { userId: user.id } });
    return {
      required: false,
      status: 'COMPLETED',
      redirectTo: '/dashboard',
      track: row?.track || null,
      workspaceId: row?.workspaceId || null,
      firstAction: this.presentFirstAction(row),
    };
  }

  private presentFirstAction(row: UserOnboarding | null) {
    return row?.firstActionId
      ? { type: row.firstActionType, id: row.firstActionId, title: row.firstActionTitle }
      : null;
  }

  private async ensureRow(userId: string): Promise<UserOnboarding> {
    const existing = await this.prisma.userOnboarding.findUnique({ where: { userId } });
    if (existing) return existing;
    await this.prisma.userOnboarding.createMany({ data: [{ userId }], skipDuplicates: true });
    return this.prisma.userOnboarding.findUniqueOrThrow({ where: { userId } });
  }

  /** The newest workspace this person was brought into by someone else. */
  private membershipOf(userId: string, workspaceId?: string) {
    return this.prisma.workspaceMembership.findFirst({
      where: {
        userId,
        status: 'ACTIVE',
        ...(workspaceId ? { workspaceId } : {}),
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        workspace: {
          type: { not: 'PERSONAL' },
          status: 'ACTIVE',
          deletedAt: null,
          ownerId: { not: userId },
        },
      },
      include: { workspace: true },
      orderBy: { joinedAt: 'desc' },
    });
  }

  private ownedWorkspace(userId: string, where: Prisma.WorkspaceWhereInput) {
    return this.prisma.workspace.findFirst({
      where: { ownerId: userId, status: 'ACTIVE', deletedAt: null, ...where },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async resolve(user: User): Promise<Resolved> {
    let row = await this.ensureRow(user.id);
    let track = row.track as OnboardingTrack | null;
    let workspace: Workspace | null = null;

    // Access can change between visits, so the saved workspace is always checked again
    if (row.workspaceId && track === 'MEMBER') {
      workspace = (await this.membershipOf(user.id, row.workspaceId))?.workspace || null;
    } else if (row.workspaceId) {
      workspace = await this.ownedWorkspace(user.id, { id: row.workspaceId });
    }
    if (!workspace) {
      const joined = await this.membershipOf(user.id);
      const owned = joined
        ? null
        : await this.ownedWorkspace(user.id, { type: { not: 'PERSONAL' } });
      workspace = joined?.workspace || owned;
      if (joined) track = 'MEMBER';
      else if (owned) track = 'OWNER';
      else if (track === 'MEMBER' || track === 'PERSONAL') track = null;
      if (track !== row.track || (workspace?.id || null) !== row.workspaceId) {
        row = await this.prisma.userOnboarding.update({
          where: { userId: user.id },
          data: {
            track,
            workspaceId: workspace?.id || null,
            ...(owned
              ? { completedSteps: [...new Set([...row.completedSteps, 'WORKSPACE'])] }
              : {}),
            ...(workspace
              ? {}
              : {
                  currentStep: 'WELCOME',
                  completedSteps: row.completedSteps.filter(
                    (s) => s === 'WELCOME' && track === 'OWNER',
                  ),
                  skippedSteps: [],
                }),
          },
        });
      }
    }

    const invitations = workspace ? [] : await this.pendingInvitations(user);
    const effective: OnboardingTrack = track || (invitations.length ? 'MEMBER' : 'OWNER');
    // The role is only known after joining; inviting others is the exception, so it is not promised
    const can = workspace
      ? await this.abilities(user.id, workspace.id)
      : { ...ALL_ABILITIES, invite: effective !== 'MEMBER' };
    const steps = stepsFor(effective, can);
    return {
      user,
      row,
      track: effective,
      steps,
      current: resolveCurrent(steps, row.currentStep, row.completedSteps, row.skippedSteps),
      workspace,
      can,
      invitations,
    };
  }

  private async abilities(userId: string, workspaceId: string): Promise<OnboardingAbilities> {
    const can = (p: PermissionKey) => this.authz.can(userId, p, { workspaceId });
    const [invite, createDepartment, createTask, createProject] = await Promise.all([
      can(PermissionKey.INVITATION_CREATE),
      can(PermissionKey.DEPARTMENT_CREATE),
      can(PermissionKey.TASK_CREATE),
      can(PermissionKey.PROJECT_CREATE),
    ]);
    return { invite, createDepartment, createTask, createProject };
  }

  private async pendingInvitations(user: User): Promise<PendingInvitation[]> {
    const who = verifiedIdentity(user);
    const rows = (await this.invitations.getPendingInvitationsForUser(
      who.phone,
      who.email || undefined,
    )) as Array<{
      id: string;
      workspace: { id: string; name: string; logoUrl: string | null } | null;
      role: { key: string; name: string };
      inviter: { displayName: string | null } | null;
      personalMessage: string | null;
      expiresAt: Date;
      invitationType: string;
    }>;
    return rows
      .filter((i) => i.workspace && i.invitationType !== 'EXTERNAL_CLIENT')
      .map((i) => ({
        id: i.id,
        workspace: {
          id: i.workspace!.id,
          name: i.workspace!.name,
          logoUrl: i.workspace!.logoUrl,
        },
        role: { key: i.role.key, name: i.role.name },
        inviter: i.inviter?.displayName || null,
        message: i.personalMessage,
        expiresAt: i.expiresAt,
      }));
  }

  private async canCreateWorkspace(userId: string): Promise<boolean> {
    const platform = await this.settings.all();
    return (
      Boolean(platform['saas.workspaceCreationEnabled']) &&
      (await this.authz.canUseWorkspaceSystem(userId))
    );
  }

  private async present(r: Resolved) {
    const member =
      r.track === 'MEMBER' && r.workspace
        ? await this.membershipDetails(r.user.id, r.workspace)
        : null;
    const ws = r.workspace;
    return {
      required: true,
      status: 'IN_PROGRESS',
      track: r.track,
      steps: r.steps,
      currentStep: r.current,
      completedSteps: r.row.completedSteps.filter((s) => r.steps.includes(s as OnboardingStep)),
      skippedSteps: r.row.skippedSteps.filter((s) => r.steps.includes(s as OnboardingStep)),
      draft: r.row.draft || {},
      profile: {
        displayName: r.user.displayName,
        avatarUrl: r.user.avatarUrl,
        timezone: r.user.timezone,
        termsAccepted: Boolean(r.user.termsAcceptedAt),
      },
      workspace: ws && {
        id: ws.id,
        name: ws.name,
        type: ws.type,
        logoUrl: ws.logoUrl,
        businessName: ws.businessName,
        industry: ws.industryType,
        teamSize: ws.workspaceSize,
        timezone: ws.timezone,
      },
      membership: member,
      invitations: r.invitations,
      firstAction: this.presentFirstAction(r.row),
      permissions: {
        ...r.can,
        createWorkspace: !ws && (await this.canCreateWorkspace(r.user.id)),
        updateWorkspace: ws
          ? await this.authz.can(r.user.id, PermissionKey.WORKSPACE_UPDATE, { workspaceId: ws.id })
          : false,
      },
    };
  }

  private async membershipDetails(userId: string, workspace: Workspace) {
    const m = await this.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId: workspace.id, userId } },
      include: { role: { select: { key: true, name: true } } },
    });
    if (!m) return null;
    const [inviter, departments, ctx] = await Promise.all([
      m.invitedBy
        ? this.prisma.user.findUnique({ where: { id: m.invitedBy }, select: { displayName: true } })
        : null,
      this.prisma.departmentMember.findMany({
        where: { userId, department: { workspaceId: workspace.id, deletedAt: null } },
        select: { department: { select: { name: true } } },
        take: 5,
      }),
      this.authz.resolveUserSecurityContext(userId, workspace.id),
    ]);
    const has = (p: PermissionKey) => ctx.effectivePermissions.includes(p);
    const capabilities = [
      has(PermissionKey.WORKSPACE_UPDATE) && 'MANAGE_WORKSPACE',
      has(PermissionKey.INVITATION_CREATE) && 'INVITE_PEOPLE',
      has(PermissionKey.PROJECT_CREATE) && 'CREATE_PROJECTS',
      has(PermissionKey.TASK_CREATE)
        ? 'CREATE_TASKS'
        : has(PermissionKey.TASK_READ) && 'VIEW_TASKS',
      has(PermissionKey.TASK_COMPLETE) && 'COMPLETE_TASKS',
      has(PermissionKey.COMMENT_CREATE) && 'COMMENT',
      has(PermissionKey.ATTENDANCE_CREATE) &&
        ctx.enabledModules.includes('attendance') &&
        'TRACK_ATTENDANCE',
    ].filter(Boolean) as string[];
    return {
      role: m.role,
      memberType: m.memberType,
      designation: m.designation,
      inviter: inviter?.displayName || null,
      departments: departments.map((d) => d.department.name),
      accessExpiresAt: m.expiresAt,
      capabilities,
    };
  }

  // ------------------------------------------------------------------ Changes

  /** Runs one change at a time per person, so a double submit or a second tab sees the first result. */
  private async change(userId: string, fn: (r: Resolved) => Promise<Partial<Step> | void>) {
    await this.ensureRow(userId);
    const started = Date.now();
    for (;;) {
      const now = new Date();
      const claimed = await this.prisma.userOnboarding.updateMany({
        where: {
          userId,
          OR: [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - LOCK_STALE_MS) } }],
        },
        data: { lockedAt: now },
      });
      if (claimed.count) break;
      if (Date.now() - started > LOCK_WAIT_MS) {
        throw new ConflictException({
          code: 'ONBOARDING_BUSY',
          message: 'Your previous change is still being saved. Try again in a moment.',
        });
      }
      await new Promise((done) => setTimeout(done, 120));
    }
    try {
      const user = await this.loadUser(userId);
      // Another tab may have finished already
      if (user.onboardingCompletedAt || (await this.isClientOnly(user)))
        return this.getState(userId);
      const result = await fn(await this.resolve(user));
      if (result?.step) return await this.advance(userId, result.step, result.skipped, result.data);
      return this.getState(userId);
    } finally {
      await this.prisma.userOnboarding.updateMany({ where: { userId }, data: { lockedAt: null } });
    }
  }

  private async advance(
    userId: string,
    step: OnboardingStep,
    skipped = false,
    data: Prisma.UserOnboardingUncheckedUpdateInput = {},
  ) {
    const row = await this.prisma.userOnboarding.findUniqueOrThrow({ where: { userId } });
    const without = (list: string[]) => list.filter((s) => s !== step);
    const draft = { ...((row.draft as Record<string, unknown>) || {}) };
    delete draft[step];
    await this.prisma.userOnboarding.update({
      where: { userId },
      data: {
        ...data,
        completedSteps: skipped
          ? without(row.completedSteps)
          : [...without(row.completedSteps), step],
        skippedSteps: skipped ? [...without(row.skippedSteps), step] : without(row.skippedSteps),
        draft: draft as Prisma.InputJsonObject,
      },
    });
    // What the person may do, and so which steps remain, can depend on the change just made
    const r = await this.resolve(await this.loadUser(userId));
    const open = r.steps.some(
      (s) =>
        s !== 'SUCCESS' && !r.row.completedSteps.includes(s) && !r.row.skippedSteps.includes(s),
    );
    const next = r.steps.includes(step) ? nextStep(r.steps, step) : r.current;
    if (next === 'SUCCESS' && !open) return this.complete(r);
    await this.prisma.userOnboarding.update({ where: { userId }, data: { currentStep: next } });
    return this.getState(userId);
  }

  private async complete(r: Resolved) {
    if (!r.user.displayName) {
      throw new BadRequestException({
        code: 'DISPLAY_NAME_REQUIRED',
        message: 'Enter your name to finish.',
      });
    }
    const now = new Date();
    const userId = r.user.id;
    await this.prisma.$transaction([
      this.prisma.user.updateMany({
        where: { id: userId, onboardingCompletedAt: null },
        data: {
          onboardingCompletedAt: now,
          ...(r.user.termsAcceptedAt ? {} : { termsAcceptedAt: now }),
        },
      }),
      this.prisma.userOnboarding.update({
        where: { userId },
        data: {
          status: 'COMPLETED',
          currentStep: 'SUCCESS',
          completedAt: now,
          draft: Prisma.DbNull,
          track: r.track,
        },
      }),
      ...(r.workspace
        ? [
            this.prisma.userWorkspacePreference.upsert({
              where: { userId },
              create: { userId, lastActiveWorkspaceId: r.workspace.id },
              update: { lastActiveWorkspaceId: r.workspace.id },
            }),
          ]
        : []),
    ]);
    if (r.track !== 'PERSONAL' && (await this.authz.canUseWorkspaceSystem(userId))) {
      // Created on demand later if this fails; finishing must not depend on it
      await this.personal.getOrCreatePersonalWorkspace(userId).catch(() => null);
    }
    await this.audit.logEvent({
      userId,
      workspaceId: r.workspace?.id,
      action: 'auth.onboarding.completed',
      resourceType: 'user',
      resourceId: userId,
      metadata: { track: r.track, skipped: r.row.skippedSteps },
    });
    return this.getState(userId);
  }

  private assertTimeZone(tz: string) {
    if (isValidTimeZone(tz)) return;
    throw new BadRequestException({
      code: 'INVALID_TIMEZONE',
      message: `"${tz}" is not a known timezone.`,
    });
  }

  private assertStep(r: Resolved, step: OnboardingStep) {
    const index = r.steps.indexOf(step);
    if (index < 0) {
      throw new ForbiddenException({
        code: 'ONBOARDING_STEP_NOT_AVAILABLE',
        message: 'This step is not part of your setup.',
      });
    }
    if (index > r.steps.indexOf(r.current)) {
      // Steps before the furthest open one can be revisited; later ones cannot be reached early
      const furthest = resolveCurrent(
        r.steps,
        r.steps[r.steps.length - 2],
        r.row.completedSteps,
        r.row.skippedSteps,
      );
      if (index > r.steps.indexOf(furthest)) {
        throw new ConflictException({
          code: 'ONBOARDING_STEP_LOCKED',
          message: 'Finish the earlier steps first.',
        });
      }
    }
  }

  private workspaceOf(r: Resolved): Workspace {
    if (r.workspace) return r.workspace;
    throw new ConflictException({
      code: 'ONBOARDING_WORKSPACE_REQUIRED',
      message: 'Choose a workspace first.',
    });
  }

  welcome(userId: string, dto: WelcomeStepDto) {
    return this.change(userId, async (r) => {
      this.assertStep(r, 'WELCOME');
      if (!r.user.displayName && !dto.displayName) {
        throw new BadRequestException({
          code: 'DISPLAY_NAME_REQUIRED',
          message: 'Enter your name.',
        });
      }
      const chooses = r.track === 'MEMBER' && !r.workspace;
      if (chooses && !dto.startOwn) {
        throw new BadRequestException({
          code: 'ONBOARDING_JOIN_REQUIRED',
          message: 'Accept your invitation, or set up your own workspace.',
        });
      }
      await this.saveIdentity(r.user, dto);
      return { step: 'WELCOME', ...(chooses ? { data: { track: 'OWNER' } } : {}) };
    });
  }

  private async saveIdentity(user: User, dto: { displayName?: string; timezone?: string }) {
    const timezone =
      dto.timezone && isValidTimeZone(dto.timezone) && user.timezone === 'UTC'
        ? dto.timezone
        : undefined;
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        ...(dto.displayName ? { displayName: dto.displayName } : {}),
        ...(timezone ? { timezone } : {}),
        ...(user.termsAcceptedAt ? {} : { termsAcceptedAt: new Date() }),
      },
    });
  }

  createWorkspace(userId: string, dto: WorkspaceStepDto) {
    return this.change(userId, async (r) => {
      this.assertStep(r, 'WORKSPACE');
      if (r.track === 'OWNER' && r.workspace) {
        if (r.workspace.name !== dto.name) {
          await this.assertNameFree(userId, dto.name, r.workspace.id);
          await this.workspaces.updateWorkspace(userId, r.workspace.id, { name: dto.name });
        }
        return { step: 'WORKSPACE' };
      }
      await this.assertNameFree(userId, dto.name);
      const created = await this.workspaces.createWorkspace(
        userId,
        { name: dto.name, type: 'BUSINESS', timezone: r.user.timezone },
        false,
        `onboarding:${userId}`,
      );
      await this.prisma.userWorkspacePreference.upsert({
        where: { userId },
        create: { userId, lastActiveWorkspaceId: created.id },
        update: { lastActiveWorkspaceId: created.id },
      });
      return { step: 'WORKSPACE', data: { track: 'OWNER', workspaceId: created.id } };
    });
  }

  private async assertNameFree(userId: string, name: string, exceptId?: string) {
    const same = await this.prisma.workspace.findFirst({
      where: {
        ownerId: userId,
        type: { not: 'PERSONAL' },
        deletedAt: null,
        status: { not: 'DELETED' },
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
        // The onboarding workspace itself is found again by its key
        NOT: { creationKey: `onboarding:${userId}` },
      },
      select: { id: true },
    });
    if (same) {
      throw new ConflictException({
        code: 'WORKSPACE_NAME_EXISTS',
        message: `You already have a workspace called "${name}".`,
      });
    }
  }

  join(userId: string, dto: JoinStepDto) {
    return this.change(userId, async (r) => {
      if (r.workspace && r.track !== 'PERSONAL') {
        // A repeated submit of the invitation that was just accepted is not an error
        if (r.track === 'MEMBER') return;
        throw new ConflictException({
          code: 'ONBOARDING_WORKSPACE_EXISTS',
          message:
            'You already set up a workspace. Finish here, then accept the invitation from your account.',
        });
      }
      const who = verifiedIdentity(r.user);
      let token: string | undefined;
      let invitationId = dto.invitationId;
      if (!invitationId) {
        token = extractInvitationToken(dto.link || '') || undefined;
        if (!token) {
          throw new BadRequestException({
            code: 'INVITATION_LINK_INVALID',
            message: 'Paste the full invitation link you received.',
          });
        }
        const preview = await this.invitations.verifyInvitationToken(token);
        if (!preview.workspace || preview.invitationType === 'EXTERNAL_CLIENT') {
          throw new BadRequestException({
            code: 'INVITATION_NOT_A_WORKSPACE',
            message: 'This link does not open a workspace. Open it in your browser instead.',
          });
        }
        invitationId = preview.id;
      }
      // Before joining: the employee record takes the name from the profile
      await this.saveIdentity(r.user, dto);
      const res = await this.invitations.acceptInvitation(
        userId,
        who.phone,
        invitationId as string,
        token,
        who.email || undefined,
      );
      if (!res.workspaceId) return;
      await this.prisma.userOnboarding.update({
        where: { userId },
        data: {
          track: 'MEMBER',
          workspaceId: res.workspaceId,
          currentStep: 'PROFILE',
          completedSteps: r.user.displayName || dto.displayName ? ['WELCOME'] : [],
          skippedSteps: [],
          draft: Prisma.DbNull,
        },
      });
    });
  }

  business(userId: string, dto: BusinessStepDto) {
    return this.change(userId, async (r) => {
      this.assertStep(r, 'BUSINESS');
      this.assertTimeZone(dto.timezone);
      await this.workspaces.updateWorkspace(userId, this.workspaceOf(r).id, {
        businessName: dto.businessName,
        industryType: dto.industry ?? undefined,
        workspaceSize: dto.teamSize ?? undefined,
        timezone: dto.timezone,
      });
      return { step: 'BUSINESS' };
    });
  }

  profile(userId: string, dto: ProfileStepDto) {
    return this.change(userId, async (r) => {
      this.assertStep(r, 'PROFILE');
      this.assertTimeZone(dto.timezone);
      await this.prisma.user.update({
        where: { id: userId },
        data: { displayName: dto.displayName, timezone: dto.timezone },
      });
      return { step: 'PROFILE' };
    });
  }

  team(userId: string) {
    return this.change(userId, async (r) => {
      this.assertStep(r, 'TEAM');
      this.workspaceOf(r);
      return { step: 'TEAM' };
    });
  }

  firstAction(userId: string, dto: FirstActionStepDto) {
    return this.change(userId, async (r) => {
      this.assertStep(r, 'FIRST_ACTION');
      const workspace = this.workspaceOf(r);
      if (r.row.firstActionId) return { step: 'FIRST_ACTION' };
      let id: string;
      if (dto.type === 'TASK') {
        const created = await this.tasks.createUnifiedTasks(userId, workspace.id, {
          title: dto.title,
          assigneeIds: [userId],
          dueDate: dto.dueDate,
          idempotencyKey: `onboarding:${userId}`,
        });
        id = created.primaryTask.id;
      } else {
        id = (
          await this.projects.createProject(userId, workspace.id, {
            name: dto.title,
            dueDate: dto.dueDate,
          })
        ).id;
      }
      return {
        step: 'FIRST_ACTION',
        data: { firstActionType: dto.type, firstActionId: id, firstActionTitle: dto.title },
      };
    });
  }

  skip(userId: string, step: OnboardingStep) {
    return this.change(userId, async (r) => {
      this.assertStep(r, step);
      if (!SKIPPABLE.includes(step) || (step === 'PROFILE' && !r.user.displayName)) {
        throw new BadRequestException({
          code: 'ONBOARDING_STEP_REQUIRED',
          message: 'This step cannot be skipped.',
        });
      }
      // Going past a step that already holds something does not undo it
      if (r.row.completedSteps.includes(step)) return { step };
      if (step !== 'WORKSPACE') return { step, skipped: true };
      if (r.workspace) return { step };
      const personal = await this.personal.getOrCreatePersonalWorkspace(userId);
      return { step, skipped: true, data: { track: 'PERSONAL', workspaceId: personal.id } };
    });
  }

  async saveProgress(userId: string, dto: SaveProgressDto) {
    if (dto.draft && JSON.stringify(dto.draft).length > DRAFT_LIMIT) {
      throw new BadRequestException({
        code: 'DRAFT_TOO_LARGE',
        message: 'This draft is too large to save.',
      });
    }
    return this.change(userId, async (r) => {
      const data: Prisma.UserOnboardingUncheckedUpdateInput = {};
      if (dto.draft && dto.draftStep && r.steps.includes(dto.draftStep)) {
        data.draft = {
          ...((r.row.draft as Record<string, unknown>) || {}),
          [dto.draftStep]: dto.draft,
        } as Prisma.InputJsonObject;
      }
      if (dto.currentStep) {
        this.assertStep(r, dto.currentStep);
        data.currentStep = dto.currentStep;
      }
      if (Object.keys(data).length)
        await this.prisma.userOnboarding.update({ where: { userId }, data });
    });
  }
}

interface Step {
  step: OnboardingStep;
  skipped: boolean;
  data: Prisma.UserOnboardingUncheckedUpdateInput;
}
