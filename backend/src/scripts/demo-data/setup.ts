import { INestApplicationContext } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { AuthRepository } from '../../modules/auth/services/auth-repository.service';
import { PhoneService } from '../../modules/auth/services/phone.service';
import { resolveAttendancePolicy } from '../../modules/hr/domain/attendance-calculator';
import { AttendancePoliciesService } from '../../modules/hr/services/attendance-policies.service';
import { HrmsCompensationService } from '../../modules/hrms/services/hrms-compensation.service';
import { HrmsExpensesBenefitsService } from '../../modules/hrms/services/hrms-expenses-benefits.service';
import { HrmsLeaveService } from '../../modules/hrms/services/hrms-leave.service';
import { HrmsStatutoryService } from '../../modules/hrms/services/hrms-statutory.service';
import { NotificationChannelType } from '../../modules/notifications/constants/notification.types';
import { NotificationPolicyService } from '../../modules/notifications/services/notification-policy.service';
import { AllowancesService } from '../../modules/saas/core/allowances.service';
import { SubscriptionsService } from '../../modules/saas/core/subscriptions.service';
import { ModularAdminService } from '../../modules/saas/modular/modular-admin.service';
import { AdminContext, permissionsOf } from '../../modules/saas/platform/platform-admin.guard';
import { TaskStatusesService } from '../../modules/task-statuses/services/task-statuses.service';
import { WorkspacesService } from '../../modules/workspaces/services/workspaces.service';
import {
  COMPLIMENTARY_YEARS,
  DEMO_ACCOUNT,
  DEMO_KEY_PREFIX,
  DEMO_MARKER_KEY,
  EXTERNAL_CHANNELS,
  GENERATOR_VERSION,
  MODULE_CODES,
  SizeProfile,
  TIMEZONE,
} from './config';
import { WorkspaceContext } from './context';
import { IndustryDefinition } from './industry-types';
import { plannedHeadcount } from './plan-org';

const REASON = 'Demo data generator: fictional sales-demo workspace owned by the demo account';

export interface DemoMarker {
  generator: 'intellix-demo';
  version: number;
  seed: string;
  industry: string;
  size: string;
  anchorAt: string;
  status: 'SETTING_UP' | 'WRITING' | 'COMPLETE';
  completedModels: string[];
  counts?: Record<string, number>;
  updatedAt: string;
}

export function creationKeyFor(seed: string, industry: string): string {
  return `${DEMO_KEY_PREFIX}${seed}:${industry}`;
}

export function readMarker(settings: string | null | undefined): DemoMarker | null {
  if (!settings) return null;
  try {
    const parsed = JSON.parse(settings) as Record<string, unknown>;
    const m = parsed?.[DEMO_MARKER_KEY] as DemoMarker | undefined;
    return m && m.generator === 'intellix-demo' ? m : null;
  } catch {
    return null;
  }
}

export async function writeMarker(
  prisma: PrismaClient,
  workspaceId: string,
  patch: Partial<DemoMarker>,
): Promise<DemoMarker> {
  const ws = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: { settings: true, creationKey: true },
  });
  if (!ws.creationKey?.startsWith(DEMO_KEY_PREFIX))
    throw new Error(
      `Refusing to mark workspace ${workspaceId}: it was not created by the demo generator.`,
    );
  let settings: Record<string, unknown> = {};
  try {
    settings = ws.settings ? (JSON.parse(ws.settings) as Record<string, unknown>) : {};
  } catch {
    settings = {};
  }
  const next = {
    ...(settings[DEMO_MARKER_KEY] as DemoMarker),
    ...patch,
    updatedAt: new Date().toISOString(),
  } as DemoMarker;
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { settings: JSON.stringify({ ...settings, [DEMO_MARKER_KEY]: next }) },
  });
  return next;
}

/** The platform owner, acting for audited admin operations (same approach as seed-billing-catalog). */
export async function platformActor(prisma: PrismaService): Promise<AdminContext> {
  const owner = await prisma.platformAdmin.findFirst({
    where: {
      status: 'ACTIVE',
      OR: [{ isPrimaryOwner: true }, { role: { key: 'PLATFORM_OWNER' } }],
    },
    include: { role: true, user: true },
  });
  if (!owner) throw new Error('No active platform owner found; run grant-platform-owner first.');
  return {
    userId: owner.userId,
    adminId: owner.id,
    roleKey: owner.role.key,
    roleName: owner.role.name,
    isPrimaryOwner: owner.isPrimaryOwner,
    permissions: permissionsOf(owner),
    label: `${owner.user.displayName || 'Owner'} (demo data generator)`,
  };
}

/**
 * Finds or creates the demo account. It is created without a password: the owner sets one through
 * Forgot password, so the generator never knows it. An existing account is reused as it is.
 */
export async function ensureDemoAccount(
  app: INestApplicationContext,
  opts: { adoptPhoneAccount?: boolean; emailOnly?: boolean } = {},
): Promise<{ userId: string; created: boolean; phone: string | null }> {
  const prisma = app.get(PrismaService);
  const email = DEMO_ACCOUNT.email.toLowerCase();
  const byEmail = await prisma.user.findFirst({ where: { email } });
  if (opts.emailOnly) {
    // Owner's choice on production (2026-12-09): the demo phone stays with the account that already has
    // it; the demo account is e-mail only and verifies its own phone once at first sign-in.
    if (byEmail) {
      if (byEmail.status !== 'ACTIVE')
        throw new Error(`Demo account ${byEmail.id} is ${byEmail.status}; not using it.`);
      if (!byEmail.emailVerifiedAt)
        await prisma.user.update({
          where: { id: byEmail.id },
          data: { emailVerifiedAt: new Date() },
        });
      return { userId: byEmail.id, created: false, phone: byEmail.phoneNumber };
    }
    const now = new Date();
    const user = await app.get(AuthRepository).createUser({
      email,
      emailVerifiedAt: now,
      displayName: DEMO_ACCOUNT.displayName,
      termsAcceptedAt: now,
      onboardingCompletedAt: now,
      timezone: TIMEZONE,
      status: 'ACTIVE',
    });
    return { userId: user.id, created: true, phone: null };
  }
  const phone = app.get(PhoneService).normalizeToE164(DEMO_ACCOUNT.phone, '+91');
  const byPhone = await prisma.user.findFirst({ where: { phoneNumber: phone } });
  if (byEmail && byPhone && byEmail.id !== byPhone.id) {
    throw new Error(
      `The demo e-mail and phone belong to two different accounts (${byEmail.id}, ${byPhone.id}). Resolve this by hand first.`,
    );
  }
  if (!byEmail && byPhone) {
    // Another account already uses the phone (on a fresh database the app's boot-time admin seed may
    // have created it). Never turn an existing account into the demo account by surprise.
    const admin = await prisma.platformAdmin.findFirst({
      where: { userId: byPhone.id },
      select: { id: true },
    });
    if (admin)
      throw new Error(
        `The demo phone belongs to platform admin account ${byPhone.id}; refusing to use it as the demo account.`,
      );
    if (!opts.adoptPhoneAccount) {
      throw new Error(
        `The demo phone already belongs to account ${byPhone.id} ("${byPhone.displayName || 'no name'}") without the demo e-mail. Re-run with --adopt-phone-account only if that account is the demo account.`,
      );
    }
  }
  const existing = byEmail || byPhone;
  if (existing) {
    if (existing.status !== 'ACTIVE')
      throw new Error(`Demo account ${existing.id} is ${existing.status}; not using it.`);
    // Fill only what is missing; contacts the owner confirmed they control
    const data: Record<string, unknown> = {};
    if (!existing.email) Object.assign(data, { email, emailVerifiedAt: new Date() });
    else if (existing.email === email && !existing.emailVerifiedAt)
      data.emailVerifiedAt = new Date();
    if (!existing.phoneNumber && !byPhone)
      Object.assign(data, { phoneNumber: phone, phoneVerifiedAt: new Date() });
    if (Object.keys(data).length) await prisma.user.update({ where: { id: existing.id }, data });
    return { userId: existing.id, created: false, phone };
  }
  const now = new Date();
  const user = await app.get(AuthRepository).createUser({
    email,
    emailVerifiedAt: now,
    phoneNumber: phone,
    phoneVerifiedAt: now,
    displayName: DEMO_ACCOUNT.displayName,
    termsAcceptedAt: now,
    onboardingCompletedAt: now,
    timezone: TIMEZONE,
    status: 'ACTIVE',
  });
  return { userId: user.id, created: true, phone };
}

/** Makes sure the demo account may own all the demo workspaces (an audited admin grant, no payment). */
export async function ensureWorkspaceAllowance(
  app: INestApplicationContext,
  admin: AdminContext,
  userId: string,
  toCreate: number,
): Promise<number> {
  if (toCreate <= 0) return 0;
  const a = await app.get(AllowancesService).workspaces(userId);
  if (a.limit === null) return 0;
  const missing = a.owned + toCreate - a.limit;
  if (missing <= 0) return 0;
  await app
    .get(ModularAdminService)
    .grantAllowance(admin, { kind: 'WORKSPACE', userId, quantity: missing, reason: REASON });
  return missing;
}

/** Turns off every channel that can leave the platform, for this workspace and the demo account. */
async function lockDownNotifications(
  app: INestApplicationContext,
  workspaceId: string,
  ownerId: string,
  admin: AdminContext,
): Promise<void> {
  const policy = app.get(NotificationPolicyService);
  const actor = { userId: admin.userId, label: admin.label };
  for (const channel of EXTERNAL_CHANNELS) {
    await policy.updatePlatformWorkspacePolicy(
      workspaceId,
      channel as NotificationChannelType,
      { isEnabled: false, isForcedDisabled: true, reason: REASON },
      actor,
    );
    await policy.updateConsent(
      ownerId,
      {
        workspaceId,
        channel: channel as NotificationChannelType,
        status: 'OPTED_OUT',
        source: 'DEMO_GENERATOR',
      },
      actor,
    );
  }
  const prisma = app.get(PrismaService);
  await prisma.workspaceSettings.updateMany({
    where: { workspaceId },
    data: {
      emailNotifications: false,
      whatsappNotifications: false,
      taskReminders: false,
      attendanceAlerts: false,
      invitationNotifications: false,
    },
  });
}

export interface PreparedWorkspace {
  ctx: WorkspaceContext;
  created: boolean;
  marker: DemoMarker;
}

/** Creates (or finds) one demo workspace through the app's services and returns the planner context. */
export async function prepareWorkspace(
  app: INestApplicationContext,
  args: {
    industry: IndustryDefinition;
    seed: string;
    size: SizeProfile;
    demoUserId: string;
    admin: AdminContext;
    anchorAt?: Date;
  },
): Promise<PreparedWorkspace> {
  const prisma = app.get(PrismaService);
  const def = args.industry;
  const creationKey = creationKeyFor(args.seed, def.code);
  let ws = await prisma.workspace.findUnique({ where: { creationKey } });
  let created = false;
  if (ws) {
    if (ws.ownerId !== args.demoUserId)
      throw new Error(
        `${creationKey} exists but is owned by another account; refusing to touch it.`,
      );
  } else {
    const result = await app.get(WorkspacesService).createWorkspace(
      args.demoUserId,
      {
        name: def.name,
        type: 'BUSINESS',
        slug: `demo-${def.code.toLowerCase().replace(/_/g, '-')}`,
        description: `Demo workspace — fictional company. ${def.tagline}`,
        businessName: def.legalName,
        industryType: def.industryType,
        country: 'IN',
        workspaceSize: def.headcount > 100 ? '101-500' : def.headcount > 50 ? '51-100' : '11-50',
        color: def.color,
        icon: def.icon,
        timezone: TIMEZONE,
        currency: 'INR',
        dateFormat: 'DD/MM/YYYY',
        timeFormat: '12H',
      } as never,
      true,
      creationKey,
    );
    ws = await prisma.workspace.findUniqueOrThrow({ where: { id: (result as { id: string }).id } });
    created = true;
  }
  const workspaceId = ws.id;
  const previous = readMarker(ws.settings);
  const anchorAt = previous ? new Date(previous.anchorAt) : args.anchorAt || new Date();
  const marker = await writeMarker(prisma, workspaceId, {
    generator: 'intellix-demo',
    version: GENERATOR_VERSION,
    seed: args.seed,
    industry: def.code,
    size: args.size.name,
    anchorAt: anchorAt.toISOString(),
    status: previous?.status === 'COMPLETE' ? 'COMPLETE' : 'SETTING_UP',
    completedModels: previous?.completedModels || [],
  });

  // Nothing may leave the platform: lock channels before any step that could notify
  await lockDownNotifications(app, workspaceId, args.demoUserId, args.admin);

  // Working week and hours follow the industry's first shift
  const first = def.shifts[0];
  const working = [1, 2, 3, 4, 5, 6, 7].filter((d) => !def.weeklyOff.includes(d as never));
  await prisma.workspaceSettings.updateMany({
    where: { workspaceId },
    data: {
      workingDays: JSON.stringify(working),
      weeklyHolidays: JSON.stringify(def.weeklyOff),
      workStartTime: first.start,
      workEndTime: first.end,
    },
  });

  // Billing: every module, complimentary, with seats for everyone; extra member slots granted by admin
  const headcount = plannedHeadcount(def, args.size);
  const seats = headcount + 10;
  const admin = app.get(ModularAdminService);
  await app.get(SubscriptionsService).ensure(workspaceId);
  const items = await prisma.subscriptionItem.findMany({
    where: { workspaceId, status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE'] } },
  });
  const sub = await prisma.workspaceSubscription.findUnique({ where: { workspaceId } });
  const covered =
    MODULE_CODES.every((c) => items.some((i) => i.moduleCode === c && i.seats >= seats)) &&
    sub?.status === 'COMPLIMENTARY';
  if (!covered) {
    const endsAt = new Date(anchorAt);
    endsAt.setUTCFullYear(endsAt.getUTCFullYear() + COMPLIMENTARY_YEARS);
    await admin.grantComplimentary(args.admin, workspaceId, {
      modules: MODULE_CODES.map((code) => ({ code, seats })),
      endsAt: endsAt.toISOString(),
      reason: REASON,
    });
  }
  const members = await app.get(AllowancesService).members(workspaceId);
  if (members.limit !== null && members.limit < headcount + 1) {
    await admin.grantAllowance(args.admin, {
      kind: 'MEMBER',
      workspaceId,
      quantity: headcount + 1 - members.limit,
      reason: REASON,
    });
  }

  // The app's own defaults: statuses, leave types and policies, attendance policy, payroll and expense setup
  await app.get(TaskStatusesService).ensureDefaultStatuses(workspaceId);
  await app.get(HrmsLeaveService).ensureDefaultLeaveSetup(workspaceId);
  await app
    .get(AttendancePoliciesService)
    .ensureDefaultPolicyForWorkspace(workspaceId, args.demoUserId);
  await app.get(HrmsCompensationService).ensureDefaultComponents(workspaceId);
  await app.get(HrmsStatutoryService).ensureSettings(workspaceId);
  await app.get(HrmsExpensesBenefitsService).ensureDefaultExpenseCategories(workspaceId);

  const ctx = await loadContext(prisma, {
    workspaceId,
    ownerUserId: args.demoUserId,
    industry: def,
    seed: args.seed,
    size: args.size,
    anchorAt,
  });
  return { ctx, created, marker };
}

/** Reads the ids the planner needs from a prepared workspace. */
export async function loadContext(
  prisma: PrismaClient,
  a: {
    workspaceId: string;
    ownerUserId: string;
    industry: IndustryDefinition;
    seed: string;
    size: SizeProfile;
    anchorAt: Date;
  },
): Promise<WorkspaceContext> {
  const [roles, statuses, leaveTypes, policies, categories, ownerEmployee, settings] =
    await Promise.all([
      prisma.role.findMany({
        where: { scope: 'WORKSPACE', workspaceId: null, isSystemRole: true },
        select: { id: true, key: true },
      }),
      prisma.taskStatus.findMany({ where: { workspaceId: a.workspaceId, projectId: null } }),
      prisma.hrmsLeaveType.findMany({
        where: { workspaceId: a.workspaceId, deletedAt: null, isActive: true },
      }),
      prisma.hrmsLeavePolicy.findMany({
        where: { workspaceId: a.workspaceId, scopeType: 'WORKSPACE', deletedAt: null },
      }),
      prisma.hrmsExpenseCategory.findMany({
        where: { workspaceId: a.workspaceId, isActive: true },
      }),
      prisma.employee.findFirst({ where: { workspaceId: a.workspaceId, userId: a.ownerUserId } }),
      prisma.workspaceSettings.findUnique({ where: { workspaceId: a.workspaceId } }),
    ]);
  const status = (name: string, category: string) =>
    (statuses.find((s) => s.name === name) || statuses.find((s) => s.category === category))?.id;
  const statusIds = {
    backlog: status('Backlog', 'NOT_STARTED'),
    todo: status('To Do', 'NOT_STARTED'),
    doing: status('In Progress', 'ACTIVE'),
    review: status('In Review', 'ACTIVE'),
    done: status('Done', 'DONE'),
    cancelled: status('Cancelled', 'CANCELLED'),
  };
  if (Object.values(statusIds).some((v) => !v))
    throw new Error(`Workspace ${a.workspaceId} is missing default task statuses.`);
  const roleIds = Object.fromEntries(roles.map((r) => [r.key, r.id]));
  if (!roleIds.MEMBER) throw new Error('System role MEMBER not found; is the RBAC seed applied?');
  return {
    seed: a.seed,
    industry: a.industry,
    size: a.size,
    anchorAt: a.anchorAt,
    workspaceId: a.workspaceId,
    ownerUserId: a.ownerUserId,
    ownerEmployeeId: ownerEmployee?.id ?? null,
    roleIds,
    statusIds: statusIds as WorkspaceContext['statusIds'],
    leaveTypes: leaveTypes.map((lt) => {
      const p = policies.find((x) => x.leaveTypeId === lt.id);
      return {
        id: lt.id,
        code: lt.code,
        name: lt.name,
        isPaid: lt.isPaid,
        annualQuota: Number(p?.annualQuotaDays ?? 0),
        prorate: p?.prorateOnJoin ?? true,
        accrualFrequency: p?.accrualFrequency ?? 'NONE',
      };
    }),
    expenseCategories: categories.map((c) => ({ id: c.id, code: c.code, name: c.name })),
    policy: resolveAttendancePolicy({
      employee: { id: 'workspace-default' },
      policies: [],
      workspaceSettings: {
        workStartTime: settings?.workStartTime,
        workEndTime: settings?.workEndTime,
        attendanceRules: settings?.attendanceRules,
      },
      referenceDate: a.anchorAt,
    }),
  };
}
