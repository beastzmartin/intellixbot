/**
 * Sign-in, delegation, seats and effective access (PHX-012 … PHX-019) on a REAL PostgreSQL database.
 *
 * Uses its own database, `task_management_phx05_test` (create it with `DATABASE_URL=<that url> npx prisma migrate
 * deploy`), or PHX05_TEST_DATABASE_URL. Refuses any database whose name does not end in _test. Synthetic data only;
 * message providers are doubles that count deliveries. Redis is a double, or switched off.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { AuthRepository } from '../../src/modules/auth/services/auth-repository.service';
import { ChallengeService } from '../../src/modules/auth/services/challenge.service';
import { RestrictedScopeService } from '../../src/modules/auth/services/restricted-scope.service';
import { InvitationsService } from '../../src/modules/invitations/services/invitations.service';
import { OrganizationsService } from '../../src/modules/organizations/services/organizations.service';
import { AccountProvisioningService } from '../../src/modules/people/services/account-provisioning.service';
import { PeopleDirectoryService } from '../../src/modules/people/services/people-directory.service';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';
import {
  PermissionKey as P,
  PermissionScope as S,
} from '../../src/modules/rbac/constants/permissions.constant';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { RbacSeedService } from '../../src/modules/rbac/services/rbac-seed.service';
import { RolesService } from '../../src/modules/rbac/services/roles.service';
import { FilesController } from '../../src/modules/integrations/files.controller';
import { ProductivityViewsService } from '../../src/modules/productivity-views/services/productivity-views.service';
import { WorkspacesService } from '../../src/modules/workspaces/services/workspaces.service';

function testUrl(): string {
  if (process.env.PHX05_TEST_DATABASE_URL) return process.env.PHX05_TEST_DATABASE_URL;
  const m = fs
    .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
    .match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '')
    .replace('task_management_dev', 'task_management_phx05_test')
    .replace('localhost', '127.0.0.1');
}
const URL_ = testUrl();
if (!/_test$/.test(URL_.split('?')[0]))
  throw new Error('Refusing to run against a non-test database.');

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const db = prisma as any;
const audit = { logEvent: async () => undefined } as any;
// Database suites build whole workspaces per test; Jest's 5 s default is too short on a small machine
jest.setTimeout(120_000);

/** A shared in-memory stand-in for Redis: versions are shared, publish/subscribe is not delivered. */
function sharedRedis() {
  const data = new Map<string, number>();
  return {
    ready: true,
    isReady() {
      return this.ready;
    },
    getClient: () => ({
      status: 'ready',
      mget: async (...k: string[]) => k.map((x) => data.get(x)?.toString() ?? null),
      incr: async (k: string) => (data.set(k, (data.get(k) || 0) + 1), data.get(k)),
      publish: async () => 0,
    }),
  };
}
const instance = (redis?: unknown) =>
  new AuthorizationService(db, undefined, undefined, undefined, undefined, redis as any);

const authz = instance();
const phones = { normalizeToE164: (p: string) => p } as any;
const seatLimit = new Map<string, number>();
const entitlements = {
  forWorkspace: async (id: string) => ({ limits: { seats: seatLimit.get(id) ?? null } }),
};
/** Seat and lifecycle tests are about quota, so their callers are allowed everything. */
const allowAll = {
  assertPermission: async () => undefined,
  can: async () => true,
  invalidateAndNotify: async () => 1,
  invalidateOrganizationCache: async () => undefined,
  validateDelegationCeiling: async () => undefined,
  getSystemRoleId: async (key: string) => roles[key],
} as any;
const withSeats = <T extends object>(svc: T): T => Object.assign(svc, { entitlements });

const run = `p5${Date.now().toString(36)}`;
let n = 0;
const uid = () => `${run}_${++n}`;
const roles: Record<string, string> = {};
const codeOf = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'OK',
    (e) => e?.getResponse?.()?.code || String(e?.message || e),
  );

const user = () => {
  const id = uid();
  return prisma.user.create({ data: { email: `${id}@example.test`, displayName: id } });
};
async function workspace(seats?: number, extra: Record<string, unknown> = {}) {
  const owner = await user();
  const id = uid();
  const ws = await prisma.workspace.create({
    data: {
      name: id,
      slug: id,
      ownerId: owner.id,
      createdBy: owner.id,
      type: 'TEAM',
      ...extra,
    } as any,
  });
  await member(ws.id, 'OWNER', { userId: owner.id });
  if (seats !== undefined) seatLimit.set(ws.id, seats);
  return { ws, owner };
}
async function member(workspaceId: string, role: string, extra: Record<string, unknown> = {}) {
  const userId = (extra.userId as string) || (await user()).id;
  return prisma.workspaceMembership.create({
    data: {
      workspaceId,
      userId,
      roleId: roles[role] || role,
      status: 'ACTIVE',
      memberType: 'EMPLOYEE',
      ...extra,
    } as any,
  });
}
async function customRole(
  scopeIds: { workspaceId?: string; organizationId?: string },
  grants: Array<[P, S, boolean?]>,
) {
  const keys = await prisma.permission.findMany({
    where: { key: { in: grants.map((g) => g[0]) } },
  });
  const idOf = new Map(keys.map((k) => [k.key, k.id]));
  const id = uid();
  return prisma.role.create({
    data: {
      name: id,
      key: id,
      scope: scopeIds.organizationId ? 'ORGANIZATION' : 'WORKSPACE',
      ...scopeIds,
      permissions: {
        create: grants.map(([key, scope, granted]) => ({
          permissionId: idOf.get(key)!,
          scope,
          granted: granted !== false,
        })),
      },
    },
  });
}
const held = (workspaceId: string) =>
  prisma.workspaceMembership.count({
    where: { workspaceId, status: { in: ['ACTIVE', 'INVITED'] } },
  });
async function openLink(scope: Record<string, string>, roleId: string, reusable = true) {
  const raw = crypto.randomBytes(16).toString('hex');
  const inv = await prisma.invitation.create({
    data: {
      ...scope,
      roleId,
      invitationType: 'EMPLOYEE',
      isReusableLink: reusable,
      tokenHash: crypto.createHash('sha256').update(raw).digest('hex'),
      invitedBy: (await user()).id,
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 86_400_000),
    } as any,
  });
  return { inv, raw };
}

beforeAll(async () => {
  await new RbacSeedService(db).seedPermissionsAndRoles();
  for (const r of await prisma.role.findMany({
    where: { isSystemRole: true, scope: 'WORKSPACE', workspaceId: null },
  }))
    roles[r.key] = r.id;
}, 120_000);
afterAll(() => prisma.$disconnect());

describe('PHX-017 one resend, one delivery', () => {
  const sent: string[] = [];
  let deliver = true;
  const svc = new ChallengeService(
    new AuthRepository(db),
    {
      isDevTestOtpEnabled: () => false,
      getRuntimeTimings: async () => ({ expirySeconds: 300, resendSeconds: 60 }),
      createChallengeCrypto: (_id: string) => ({
        otp: '000000',
        otpHash: 'hash',
        expiresAt: new Date(Date.now() + 300_000),
        resendAvailableAt: new Date(Date.now() + 60_000),
      }),
    } as any,
    { formatForIntellix: (x: string) => x, maskPhoneNumber: () => '***' } as any,
    { consume: async () => undefined, checkOtpRequestRateLimits: async () => undefined } as any,
    {
      isOtpDeliveryConfigured: () => true,
      sendAuthenticationOtp: async (to: string) => {
        await new Promise((r) => setTimeout(r, 20));
        if (deliver) sent.push(to);
        return { success: deliver, status: deliver ? 'SENT' : 'FAILED' };
      },
    } as any,
    {} as any,
    audit,
    { get: (_k: string, d: unknown) => d } as any,
  );
  const meta = { ipAddress: '10.0.0.1', userAgent: 'test' };
  const challenge = async (extra: Record<string, unknown> = {}) =>
    prisma.otpChallenge.create({
      data: {
        channel: 'WHATSAPP',
        phoneNumber: `+1${uid()}`,
        otpHash: 'x',
        purpose: 'LOGIN',
        status: 'SENT',
        maxAttempts: 5,
        requestIp: '10.0.0.1',
        expiresAt: new Date(Date.now() + 60_000),
        resendAvailableAt: new Date(Date.now() - 1000),
        ...extra,
      } as any,
    });

  it('ten parallel resends send one code and leave one usable challenge', async () => {
    const c = await challenge();
    sent.length = 0;
    const codes = await Promise.all(
      Array.from({ length: 10 }, () => codeOf(svc.resend(c.id, meta))),
    );
    expect(codes.filter((x) => x === 'OK')).toHaveLength(1);
    expect(new Set(codes.filter((x) => x !== 'OK'))).toEqual(new Set(['OTP_REPLACED']));
    expect(sent).toEqual([c.phoneNumber]);
    const usable = await prisma.otpChallenge.findMany({
      where: {
        phoneNumber: c.phoneNumber,
        status: { in: ['PENDING_SEND', 'SENT', 'DELIVERY_UNKNOWN'] },
      },
    });
    expect(usable).toHaveLength(1);
    expect(usable[0].id).not.toBe(c.id);
  });

  it('keeps the cooldown, and lets the person ask again after a failed delivery', async () => {
    const early = await challenge({ resendAvailableAt: new Date(Date.now() + 30_000) });
    expect(await codeOf(svc.resend(early.id, meta))).toBe('OTP_RESEND_COOLDOWN');
    const c = await challenge();
    deliver = false;
    expect(await codeOf(svc.resend(c.id, meta))).toBe('OTP_DELIVERY_FAILED');
    deliver = true;
    expect(await codeOf(svc.resend(c.id, meta))).toBe('OK');
  });

  it('a delivery answer that arrives late does not revive a replaced code', async () => {
    const c = await challenge({ status: 'INVALIDATED' });
    await new AuthRepository(db).markChallengeSubmitted(c.id, {
      status: 'SENT',
      providerMessageId: 'm',
    });
    expect((await prisma.otpChallenge.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'INVALIDATED',
    );
  });
});

describe('PHX-016 committed access reaches every instance', () => {
  const grants: Array<[P, S]> = [
    [P.WORKSPACE_READ, S.ALL],
    [P.TASK_READ, S.TEAM],
    [P.TASK_UPDATE, S.TEAM],
    [P.TASK_DELETE, S.TEAM],
  ];
  const modes: Array<[string, () => [AuthorizationService, AuthorizationService]]> = [
    [
      'Redis up (double)',
      () => {
        const r = sharedRedis();
        return [instance(r), instance(r)];
      },
    ],
    [
      'Redis down (PostgreSQL revisions)',
      () => [instance({ isReady: () => false }), instance({ isReady: () => false })],
    ],
  ];

  it.each(modes)('%s: removing one grant from a role', async (_name, make) => {
    const [a, b] = make();
    const { ws, owner } = await workspace();
    const role = await customRole({ workspaceId: ws.id }, grants);
    const m = await member(ws.id, role.id);
    const ctx = { workspaceId: ws.id };
    for (const i of [a, b])
      expect(await i.getEffectiveScope(m.userId, P.TASK_DELETE, ctx)).toBe(S.TEAM);

    await new RolesService(db, a, audit).updateWorkspaceRole(owner.id, ws.id, role.id, {
      permissionConfigs: grants
        .filter(([k]) => k !== P.TASK_DELETE)
        .map(([key, scope]) => ({ key, scope, granted: true })),
    } as any);

    for (const i of [a, b]) {
      expect(await codeOf(i.assertPermission(m.userId, P.TASK_DELETE, ctx))).toBe(
        'PERMISSION_DENIED',
      );
      expect(await i.getEffectiveScope(m.userId, P.TASK_UPDATE, ctx)).toBe(S.TEAM);
      expect(await i.can(m.userId, P.WORKSPACE_READ, ctx)).toBe(true);
    }
  });

  it.each(modes)('%s: downgrading one member', async (_name, make) => {
    const [a, b] = make();
    const { ws, owner } = await workspace();
    const m = await member(ws.id, 'MANAGER', { memberType: 'MANAGER' });
    const ctx = { workspaceId: ws.id };
    for (const i of [a, b]) expect(await i.can(m.userId, P.TASK_ASSIGN, ctx)).toBe(true);
    await new WorkspacesService(db, a, audit).updateMemberRole(owner.id, ws.id, m.id, roles.VIEWER);
    for (const i of [a, b]) {
      expect(await i.can(m.userId, P.TASK_ASSIGN, ctx)).toBe(false);
      expect(await i.can(m.userId, P.TASK_READ, ctx)).toBe(true);
    }
  });

  it.each(modes)(
    '%s: organization role edit reaches people without a workspace membership',
    async (_n, make) => {
      const [a, b] = make();
      const orgOwner = await user();
      const org = await prisma.organization.create({
        data: { name: uid(), slug: uid(), ownerId: orgOwner.id, createdBy: orgOwner.id },
      });
      const { ws } = await workspace(undefined, {
        organizationId: org.id,
        visibility: 'ORGANIZATION',
        type: 'ORGANIZATION',
      });
      const role = await customRole({ organizationId: org.id }, [
        [P.WORKSPACE_MEMBERS_READ, S.ALL],
        [P.WORKSPACE_READ, S.ALL],
      ]);
      const person = await user();
      const om = await prisma.organizationMembership.create({
        data: { organizationId: org.id, userId: person.id, roleId: role.id },
      });
      const ctx = { workspaceId: ws.id };
      for (const i of [a, b])
        expect(await i.can(person.id, P.WORKSPACE_MEMBERS_READ, ctx)).toBe(true);
      await new RolesService(db, a, audit).updateOrganizationRole(orgOwner.id, org.id, role.id, {
        permissionConfigs: [{ key: P.WORKSPACE_READ, scope: S.ALL, granted: true }],
      } as any);
      for (const i of [a, b]) {
        expect(await i.can(person.id, P.WORKSPACE_MEMBERS_READ, ctx)).toBe(false);
        expect(await i.can(person.id, P.WORKSPACE_READ, ctx)).toBe(true);
      }
      await new OrganizationsService(db, a, audit).suspendMember(orgOwner.id, org.id, om.id);
      for (const i of [a, b]) expect(await i.can(person.id, P.WORKSPACE_READ, ctx)).toBe(false);
    },
  );
});

describe('PHX-016 invitations follow the current membership', () => {
  const svc = (a: any = allowAll) => withSeats(new InvitationsService(db, phones, a, audit));

  it('an open link changes nothing for an active member and is not used up', async () => {
    const { ws } = await workspace();
    const admin = await member(ws.id, 'ADMIN', { memberType: 'ADMIN' });
    const link = await openLink({ workspaceId: ws.id }, roles.VIEWER);
    const res: any = await svc().acceptInvitation(admin.userId, null, link.inv.id, link.raw);
    expect(res.alreadyMember).toBe(true);
    expect(
      (await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: admin.id } })).roleId,
    ).toBe(roles.ADMIN);
    expect(
      (await prisma.invitation.findUniqueOrThrow({ where: { id: link.inv.id } })).useCount,
    ).toBe(0);
  });

  it('organization invitations respect ownership, suspension and a closed organization', async () => {
    const owner = await user();
    const org = await prisma.organization.create({
      data: { name: uid(), slug: uid(), ownerId: owner.id, createdBy: owner.id },
    });
    const role = await customRole({ organizationId: org.id }, [[P.ORGANIZATION_READ, S.ALL]]);
    const join = async (id: string) => {
      const l = await openLink({ organizationId: org.id }, role.id, false);
      return codeOf(svc().acceptInvitation(id, null, l.inv.id, l.raw));
    };
    expect(await join(owner.id)).toBe('ALREADY_ORGANIZATION_OWNER');
    const suspended = await user();
    await prisma.organizationMembership.create({
      data: { organizationId: org.id, userId: suspended.id, roleId: role.id, status: 'SUSPENDED' },
    });
    expect(await join(suspended.id)).toBe('MEMBERSHIP_SUSPENDED');
    expect(await join((await user()).id)).toBe('OK');
    await prisma.organization.update({ where: { id: org.id }, data: { status: 'SUSPENDED' } });
    expect(await join((await user()).id)).toBe('INVITATION_SCOPE_CLOSED');
  });
});

describe('PHX-015 every transition competes for the same seats', () => {
  const unused = {} as never;
  const workspaces = withSeats(new WorkspacesService(db, allowAll, audit));
  const invitations = withSeats(new InvitationsService(db, phones, allowAll, audit));
  const provisioning = withSeats(
    new AccountProvisioningService(
      ...([db, allowAll, audit, ...Array(9).fill(unused)] as unknown as ConstructorParameters<
        typeof AccountProvisioningService
      >),
    ),
  );
  const people = withSeats(
    new PeopleDirectoryService(
      db,
      allowAll,
      audit,
      unused,
      { assertWorkspaceReferences: async () => undefined } as any,
      unused,
      workspaces,
      unused,
      unused,
    ),
  );
  (people as any).changed = async () => undefined;
  (people as any).detail = async () => undefined;

  it('one free seat, six competing transitions at once: exactly one succeeds', async () => {
    for (let round = 0; round < 25; round++) {
      const orgOwner = await user();
      const org = await prisma.organization.create({
        data: { name: uid(), slug: uid(), ownerId: orgOwner.id, createdBy: orgOwner.id },
      });
      const { ws, owner } = await workspace(2, { organizationId: org.id });
      const suspended = await member(ws.id, 'MEMBER', { status: 'SUSPENDED' });
      const deactivated = await member(ws.id, 'MEMBER', { status: 'DEACTIVATED' });
      const expired = await member(ws.id, 'GUEST', { status: 'EXPIRED', memberType: 'GUEST' });
      const draft = await member(ws.id, 'MEMBER', { status: 'DRAFT' });
      const viaOrg = await member(ws.id, 'MEMBER', {
        status: 'SUSPENDED',
        suspensionReason: 'ORG_SUSPENDED',
      });
      const orgRole = await customRole({ organizationId: org.id }, [[P.ORGANIZATION_READ, S.ALL]]);
      const om = await prisma.organizationMembership.create({
        data: {
          organizationId: org.id,
          userId: viaOrg.userId,
          roleId: orgRole.id,
          status: 'SUSPENDED',
        },
      });
      const joiner = await user();
      const link = await openLink({ workspaceId: ws.id }, roles.MEMBER);

      const codes = await Promise.all([
        codeOf(workspaces.reactivateMember(owner.id, ws.id, suspended.id)),
        codeOf(workspaces.reactivateMember(owner.id, ws.id, deactivated.id)),
        codeOf(
          people.updateAccess(owner.id, ws.id, expired.id, {
            accessExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          } as any),
        ),
        codeOf((provisioning as any).promoteDraft(ws.id, draft.id)),
        codeOf(invitations.acceptInvitation(joiner.id, null, link.inv.id, link.raw)),
        withSeats(new OrganizationsService(db, allowAll, audit))
          .reactivateMember(owner.id, org.id, om.id)
          .then((r: any) =>
            r.restoredWorkspaceIds.length ? 'OK' : 'SUBSCRIPTION_SEAT_LIMIT_REACHED',
          ),
      ]);
      expect(await held(ws.id)).toBe(2);
      expect(codes.filter((c) => c === 'OK')).toHaveLength(1);
      expect(new Set(codes.filter((c) => c !== 'OK'))).toEqual(
        new Set(['SUBSCRIPTION_SEAT_LIMIT_REACHED']),
      );
    }
  }, 180_000);

  it('conversion keeps the seat, clears guest rights and protects administrators', async () => {
    const { ws, owner } = await workspace(2);
    const guest = await member(ws.id, 'GUEST', { memberType: 'GUEST' });
    const perm = await prisma.permission.findUniqueOrThrow({ where: { key: P.TASK_READ } });
    await prisma.memberPermissionOverride.create({
      data: {
        workspaceId: ws.id,
        membershipId: guest.id,
        permissionId: perm.id,
        effect: 'ALLOW',
        scope: 'ALL',
        grantedBy: owner.id,
      },
    });
    const convert = (id: string) =>
      codeOf(
        workspaces.convertGuestToMember(owner.id, ws.id, id, {
          memberType: 'EMPLOYEE',
          roleId: roles.MEMBER,
        } as any),
      );
    expect(await convert(guest.id)).toBe('OK');
    expect(await held(ws.id)).toBe(2);
    expect(await prisma.memberPermissionOverride.count({ where: { membershipId: guest.id } })).toBe(
      0,
    );
    const invited = await member(ws.id, 'GUEST', { memberType: 'GUEST', status: 'INVITED' });
    expect(await convert(invited.id)).toBe('MEMBER_NOT_ACTIVE');
    const admin = await member(ws.id, 'ADMIN', { memberType: 'ADMIN' });
    expect(await convert(admin.id)).toBe('NOT_A_GUEST');
  });
});

describe('PHX-013 people delegate only what they hold', () => {
  async function delegate(grants: Array<[P, S, boolean?]>) {
    const { ws, owner } = await workspace();
    const role = await customRole({ workspaceId: ws.id }, [
      [P.WORKSPACE_READ, S.ALL],
      [P.WORKSPACE_ROLES_CREATE, S.ALL],
      [P.WORKSPACE_ROLES_UPDATE, S.ALL],
      [P.WORKSPACE_MEMBERS_MANAGE_ROLES, S.ALL],
      [P.PERMISSIONS_MANAGE, S.ALL],
      [P.INVITATION_EDIT, S.ALL],
      ...grants,
    ]);
    const m = await member(ws.id, role.id);
    return { ws, owner, role, actor: m.userId, svc: new RolesService(db, authz, audit) };
  }
  const cfg = (key: P, scope?: S, granted = true) => ({
    permissionConfigs: [{ key, scope, granted }],
  });

  it('create and clone: permission, scope, missing scope, denied entries and system keys', async () => {
    const { ws, actor, svc } = await delegate([[P.TASK_READ, S.TEAM]]);
    const create = (extra: object) =>
      codeOf(svc.createWorkspaceRole(actor, ws.id, { name: uid(), ...extra } as any));
    expect(await create(cfg(P.TASK_READ, S.TEAM))).toBe('OK');
    expect(await create(cfg(P.TASK_READ, S.ALL))).toBe('SCOPE_DELEGATION_DENIED');
    expect(await create(cfg(P.TASK_READ))).toBe('SCOPE_DELEGATION_DENIED');
    expect(await create(cfg(P.TASK_DELETE, S.OWN))).toBe('PERMISSION_DELEGATION_DENIED');
    expect(await create(cfg(P.WORKSPACE_DELETE, S.ALL))).toBe('OWNER_ONLY_PERMISSION_PROTECTED');
    expect(await create({ key: 'ADMIN', ...cfg(P.TASK_READ, S.TEAM) })).toBe('ROLE_KEY_RESERVED');

    const source = await customRole({ workspaceId: ws.id }, [
      [P.TASK_READ, S.TEAM],
      [P.TASK_DELETE, S.ALL, false],
    ]);
    const clone = await svc.duplicateWorkspaceRole(actor, ws.id, source.id, { name: uid() } as any);
    const denied = (clone as any).permissions.find((x: any) => x.permission.key === P.TASK_DELETE);
    expect(denied.granted).toBe(false);
  });

  it("assignment: a wider role, a NO_ACCESS actor grant and another workspace's role are refused", async () => {
    const { ws, actor } = await delegate([
      [P.TASK_READ, S.TEAM],
      [P.TASK_UPDATE, S.NO_ACCESS],
    ]);
    const assign = async (g: Array<[P, S, boolean?]>, where = ws.id) =>
      codeOf(
        authz.validateDelegationCeiling(actor, (await customRole({ workspaceId: where }, g)).id, {
          workspaceId: ws.id,
        }),
      );
    expect(await assign([[P.TASK_READ, S.OWN]])).toBe('OK');
    expect(await assign([[P.TASK_READ, S.ALL]])).toBe('SCOPE_DELEGATION_DENIED');
    expect(await assign([[P.TASK_READ, S.SELECTED_PROJECTS]])).toBe('SCOPE_DELEGATION_DENIED');
    expect(await assign([[P.TASK_UPDATE, S.OWN]])).toBe('PERMISSION_DELEGATION_DENIED');
    expect(await assign([[P.TASK_UPDATE, S.ALL, false]])).toBe('OK');
    expect(await assign([[P.TASK_READ, S.OWN]], (await workspace()).ws.id)).toBe(
      'INVALID_WORKSPACE_REFERENCE',
    );
  });

  it('reset: refused when the defaults exceed the actor, allowed for the owner, never for OWNER', async () => {
    const { ws, owner, actor, svc } = await delegate([]);
    const override = async (key: string) =>
      prisma.role.create({
        data: { workspaceId: ws.id, key, name: uid(), scope: 'WORKSPACE', isSystemRole: true },
      });
    const admin = await override('ADMIN');
    expect(await codeOf(svc.resetWorkspaceRoleToDefault(actor, ws.id, admin.id))).toBe(
      'PERMISSION_DELEGATION_DENIED',
    );
    expect(await prisma.rolePermission.count({ where: { roleId: admin.id } })).toBe(0);
    expect(await codeOf(svc.resetWorkspaceRoleToDefault(owner.id, ws.id, admin.id))).toBe('OK');
    const own = await override('OWNER');
    expect(await codeOf(svc.resetWorkspaceRoleToDefault(owner.id, ws.id, own.id))).toBe(
      'OWNER_ROLE_PROTECTED',
    );
  });

  it('organization roles follow the same rule', async () => {
    const orgOwner = await user();
    const org = await prisma.organization.create({
      data: { name: uid(), slug: uid(), ownerId: orgOwner.id, createdBy: orgOwner.id },
    });
    const role = await customRole({ organizationId: org.id }, [
      [P.ORGANIZATION_ROLES_CREATE, S.ALL],
      [P.WORKSPACE_READ, S.OWN],
      [P.WORKSPACE_MEMBERS_READ, S.ALL, false],
    ]);
    const actor = await user();
    await prisma.organizationMembership.create({
      data: { organizationId: org.id, userId: actor.id, roleId: role.id },
    });
    const svc = new RolesService(db, authz, audit);
    const create = (key: P, scope: S, granted = true) =>
      codeOf(
        svc.createOrganizationRole(actor.id, org.id, {
          name: uid(),
          ...cfg(key, scope, granted),
        } as any),
      );
    expect(await create(P.WORKSPACE_READ, S.OWN)).toBe('OK');
    expect(await create(P.WORKSPACE_READ, S.ALL)).toBe('SCOPE_DELEGATION_DENIED');
    expect(await create(P.WORKSPACE_MEMBERS_READ, S.OWN)).toBe('PERMISSION_DELEGATION_DENIED');
    expect(await create(P.ORGANIZATION_DELETE, S.ALL)).toBe('OWNER_ONLY_PERMISSION_PROTECTED');
  });

  it('editing an invitation and lifting a personal denial are grants too', async () => {
    const { ws, actor, svc } = await delegate([[P.TASK_READ, S.TEAM]]);
    const link = await openLink({ workspaceId: ws.id }, roles.VIEWER, false);
    const inv = new InvitationsService(db, phones, authz, audit);
    const edit = (key: P, scope: S) =>
      codeOf(
        inv.updateInvitation(actor, link.inv.id, {
          customPermissions: [{ permissionKey: key, effect: 'ALLOW', scope }],
        } as any),
      );
    expect(await edit(P.TASK_DELETE, S.ALL)).toBe('PERMISSION_DELEGATION_DENIED');
    expect(await edit(P.TASK_READ, S.TEAM)).toBe('OK');

    const target = await member(
      ws.id,
      (await customRole({ workspaceId: ws.id }, [[P.TASK_DELETE, S.ALL]])).id,
    );
    const perm = await prisma.permission.findUniqueOrThrow({ where: { key: P.TASK_DELETE } });
    await prisma.memberPermissionOverride.create({
      data: {
        workspaceId: ws.id,
        membershipId: target.id,
        permissionId: perm.id,
        effect: 'DENY',
        scope: 'NO_ACCESS',
        grantedBy: 'owner',
      },
    });
    expect(
      await codeOf(
        svc.setMemberPermissionOverrides(actor, ws.id, target.id, { overrides: [] } as any),
      ),
    ).toBe('PERMISSION_DELEGATION_DENIED');
    expect(
      await prisma.memberPermissionOverride.count({ where: { membershipId: target.id } }),
    ).toBe(1);
  });
});

describe('PHX-019 lists, detail and batch agree on projects', () => {
  it('gives every kind of person one answer, including a former creator', async () => {
    const { ws, owner } = await workspace();
    const access = new ProjectAccessService(db, authz);
    const project = (visibility: string, createdBy = owner.id) =>
      prisma.project.create({
        data: {
          workspaceId: ws.id,
          name: uid(),
          slug: uid(),
          identifierPrefix: 'P',
          visibility,
          ownerId: owner.id,
          createdBy,
        } as any,
      });
    const projectGrants: Array<[P, S]> = [
      [P.WORKSPACE_READ, S.ALL],
      [P.PROJECT_READ, S.ALL],
    ];
    const editor = await customRole({ workspaceId: ws.id }, [
      ...projectGrants,
      [P.PROJECT_UPDATE, S.ALL],
    ]);
    const teamManager = await customRole({ workspaceId: ws.id }, [
      ...projectGrants,
      [P.PROJECT_MANAGE_MEMBERS, S.TEAM],
    ]);
    const manager = await customRole({ workspaceId: ws.id }, [
      ...projectGrants,
      [P.PROJECT_MANAGE_MEMBERS, S.ALL],
    ]);
    const people = {
      owner: owner.id,
      admin: (await member(ws.id, 'ADMIN', { memberType: 'ADMIN' })).userId,
      editsAll: (await member(ws.id, editor.id)).userId,
      managesTeam: (await member(ws.id, teamManager.id)).userId,
      managesAll: (await member(ws.id, manager.id)).userId,
      creator: (await member(ws.id, 'MEMBER')).userId,
      guest: (await member(ws.id, 'GUEST', { memberType: 'GUEST' })).userId,
      client: (await member(ws.id, 'GUEST', { memberType: 'EXTERNAL_CLIENT' })).userId,
    };
    const restricted = await project('RESTRICTED', people.creator);
    const secret = await project('PRIVATE', people.creator);
    const open = await project('PUBLIC');
    const row = await prisma.projectMember.create({
      data: {
        workspaceId: ws.id,
        projectId: secret.id,
        userId: people.creator,
        role: 'MANAGER',
        addedBy: owner.id,
      },
    });

    const answers = async (who: string) => {
      const list = await access.getAccessibleProjectIds(who, ws.id);
      const batch = await access.evaluateBatchPermissions(who, ws.id, [
        restricted,
        secret,
        open,
      ] as any);
      const out: Record<string, boolean> = {};
      for (const [name, p] of Object.entries({ restricted, secret, open })) {
        const detail = await access.evaluateProjectAccess(who, p.id).then(
          (e) => e.canView,
          () => false,
        );
        expect({
          name,
          list: list.includes(p.id),
          batch: Boolean(batch.get(p.id)?.projectRole),
        }).toEqual({ name, list: detail, batch: detail });
        out[name] = detail;
      }
      return out;
    };
    const opens = async () =>
      Object.fromEntries(
        await Promise.all(
          Object.entries(people).map(async ([k, v]) => {
            const a = await answers(v);
            return [
              k,
              Object.keys(a)
                .filter((x) => a[x])
                .join('+') || 'none',
            ];
          }),
        ),
      );
    expect(await opens()).toMatchObject({
      owner: 'restricted+secret+open',
      admin: 'restricted+open',
      // By default custom roles see only the public projects they are connected to
      managesAll: 'restricted',
      editsAll: 'none',
      managesTeam: 'none',
      creator: expect.stringContaining('secret'),
      guest: 'none',
      client: 'none',
    });
    // Removed from the project: having created it no longer opens it
    await prisma.projectMember.delete({ where: { id: row.id } });
    expect((await opens()).creator).not.toMatch(/secret|restricted/);
  });
});

describe('PHX-014 external clients stay out of internal task routes', () => {
  it('blocks every route that names a task or its parts, and leaves other people alone', async () => {
    const { ws, owner } = await workspace();
    const status = await prisma.taskStatus.create({
      data: { workspaceId: ws.id, name: uid(), category: 'ACTIVE' } as any,
    });
    const task = () =>
      prisma.task.create({
        data: {
          workspaceId: ws.id,
          title: 'Deliverable',
          taskNumber: ++n,
          taskKey: uid(),
          statusId: status.id,
          createdBy: owner.id,
          ownerId: owner.id,
          visibility: 'CLIENT_VISIBLE',
        } as any,
      });
    const [t, inner] = [await task(), await task()];
    const ids = {
      taskId: t.id,
      attachmentId: (
        await prisma.taskAttachment.create({
          data: {
            workspaceId: ws.id,
            taskId: t.id,
            uploadedBy: owner.id,
            storageKey: uid(),
            originalFileName: 'internal.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 1,
          } as any,
        })
      ).id,
      commentId: (
        await prisma.taskComment.create({
          data: {
            workspaceId: ws.id,
            taskId: t.id,
            authorId: owner.id,
            content: 'internal',
          } as any,
        })
      ).id,
      entryId: (
        await prisma.timeEntry.create({
          data: { workspaceId: ws.id, taskId: t.id, userId: owner.id, startedAt: new Date() },
        })
      ).id,
      dependencyId: (
        await prisma.taskDependency.create({
          data: {
            workspaceId: ws.id,
            predecessorTaskId: t.id,
            successorTaskId: inner.id,
            createdBy: owner.id,
          },
        })
      ).id,
    };
    const guard = new RestrictedScopeService(db);
    const client = await member(ws.id, 'GUEST', {
      memberType: 'EXTERNAL_CLIENT',
      scopedTaskIds: JSON.stringify([t.id]),
    });
    const guest = await member(ws.id, 'GUEST', {
      memberType: 'GUEST',
      scopedTaskIds: JSON.stringify([t.id]),
    });
    const employee = await member(ws.id, 'MEMBER');
    for (const [name, id] of Object.entries(ids)) {
      expect([name, await codeOf(guard.assertRoute(client.userId, { [name]: id }))]).toEqual([
        name,
        'CLIENT_PORTAL_ONLY',
      ]);
      expect([name, await codeOf(guard.assertRoute(employee.userId, { [name]: id }))]).toEqual([
        name,
        'OK',
      ]);
      // A guest given one task may use it, but not a link that also reaches another one
      expect([name, await codeOf(guard.assertRoute(guest.userId, { [name]: id }))]).toEqual([
        name,
        name === 'dependencyId' ? 'OUTSIDE_GRANTED_SCOPE' : 'OK',
      ]);
    }
    // Ids that belong to another module's records are not this check's business
    expect(await codeOf(guard.assertRoute(client.userId, { commentId: 'an-idea-comment' }))).toBe(
      'OK',
    );
  });

  it('opens and finds the shared deliverable, and nothing internal next to it', async () => {
    const { ws, owner } = await workspace();
    const other = await user();
    const client = await member(ws.id, 'GUEST', { memberType: 'EXTERNAL_CLIENT' });
    const staff = await member(ws.id, 'ADMIN', { memberType: 'ADMIN' });
    const project = await prisma.project.create({
      data: {
        workspaceId: ws.id,
        name: uid(),
        slug: uid(),
        identifierPrefix: 'P',
        visibility: 'PUBLIC',
        ownerId: owner.id,
        createdBy: owner.id,
      } as any,
    });
    const company = () =>
      prisma.client.create({
        data: { workspaceId: ws.id, name: uid(), createdBy: owner.id } as any,
      });
    const [mine, theirs] = [await company(), await company()];
    const link = await prisma.projectClient.create({
      data: {
        workspaceId: ws.id,
        projectId: project.id,
        clientId: mine.id,
        userId: client.userId,
        status: 'ACTIVE',
        permissionsJson: '{}',
      },
    });
    const file = async (name: string, visibility: string, extra = {}) => {
      const f = await prisma.projectAttachment.create({
        data: {
          workspaceId: ws.id,
          projectId: project.id,
          uploadedBy: owner.id,
          storageKey: uid(),
          originalFileName: `${run}-${name}`,
          mimeType: 'application/pdf',
          sizeBytes: 1,
          visibility,
          ...extra,
        },
      });
      return { name, storageKey: f.storageKey };
    };
    const files = [
      await file('shared', 'CLIENT_VISIBLE'),
      await file('for-me', 'SELECTED_CLIENTS', { visibleClientIds: JSON.stringify([mine.id]) }),
      await file('for-others', 'SELECTED_CLIENTS', {
        visibleClientIds: JSON.stringify([theirs.id]),
      }),
      await file('internal', 'INTERNAL_ONLY'),
      await file('no-download', 'CLIENT_VISIBLE', { downloadEnabled: false }),
    ];
    const access = new ProjectAccessService(db, authz);
    const controller: any = new FilesController(
      { assertWorkspaceIsolation: () => undefined } as any,
      authz,
      db,
      undefined,
      { get: () => access } as any,
    );
    const opens = async (userId: string) => {
      const out: string[] = [];
      for (const f of files)
        if (
          (await codeOf(
            controller.assertCanReadAsset(userId, {
              workspaceId: ws.id,
              entityType: 'PROJECT_ATTACHMENT',
              entityId: project.id,
              storageKey: f.storageKey,
            }),
          )) === 'OK'
        )
          out.push(f.name);
      return out;
    };
    const search = new ProductivityViewsService(db, authz, audit, access);
    const finds = async (userId: string) =>
      ((await search.searchWorkspace(userId, ws.id, run)) as any).files
        .map((f: any) => f.originalFileName.replace(`${run}-`, ''))
        .sort();

    expect(await opens(client.userId)).toEqual(['shared', 'for-me']);
    expect(await finds(client.userId)).toEqual(['for-me', 'shared']);
    expect(await opens(staff.userId)).toHaveLength(5);
    expect(await finds(staff.userId)).toHaveLength(5);
    expect(await opens(other.id)).toEqual([]);
    // Ending the link ends the access
    await prisma.projectClient.update({ where: { id: link.id }, data: { status: 'REVOKED' } });
    expect(await opens(client.userId)).toEqual([]);
    expect(await finds(client.userId)).toEqual([]);
  });

  it('cannot be turned into staff through a role change', async () => {
    const { ws, owner } = await workspace();
    const client = await member(ws.id, 'GUEST', { memberType: 'EXTERNAL_CLIENT' });
    const svc = new RolesService(db, authz, audit);
    const res = await svc.assignRoleToMembers(owner.id, ws.id, roles.MEMBER, {
      membershipIds: [client.id],
    } as any);
    expect(res.updatedCount).toBe(0);
    expect(
      await codeOf(
        new WorkspacesService(db, authz, audit).updateMemberRole(
          owner.id,
          ws.id,
          client.id,
          roles.MEMBER,
        ),
      ),
    ).toBe('USE_CONVERSION');
  });
});
