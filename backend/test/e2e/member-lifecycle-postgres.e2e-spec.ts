/**
 * Member lifecycle regressions (P0-3, P0-4, P1-4, P2-3, ownership transfer) on a REAL PostgreSQL database.
 *
 * Runs only against a database whose name ends in _test (default `task_management_memberflow_test`; create it with
 * `DATABASE_URL=<that url> npx prisma migrate deploy`). Never the development database. Set
 * MEMBERFLOW_TEST_DATABASE_URL to override.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/core/database/prisma.service';
import { InvitationsService } from '../../src/modules/invitations/services/invitations.service';
import { WorkspacesService } from '../../src/modules/workspaces/services/workspaces.service';
import { AccountProvisioningService } from '../../src/modules/people/services/account-provisioning.service';
import { PhoneService } from '../../src/modules/auth/services/phone.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';

function testUrl(): string {
  if (process.env.MEMBERFLOW_TEST_DATABASE_URL) return process.env.MEMBERFLOW_TEST_DATABASE_URL;
  const m = fs
    .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
    .match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '')
    .replace('task_management_dev', 'task_management_memberflow_test')
    .replace('localhost', '127.0.0.1');
}
const URL_ = testUrl();
if (!/_test(\?|$)/.test(URL_.split('?')[0] + '?'))
  throw new Error('Refusing to run against a non-test database.');

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const db = prisma as unknown as PrismaService;
const RUN = `mf${Date.now().toString(36)}`;
let n = 0;
const uid = () => `${RUN}_${++n}`;

const phones = { normalizeToE164: (p: string) => p } as unknown as PhoneService;
const authz = {
  assertPermission: async () => undefined,
  can: async () => true,
  invalidatePermissionCache: () => undefined,
  invalidateAndNotify: async () => undefined,
  getSystemRoleId: async (key: string) => roles[key],
} as unknown as AuthorizationService;
const audit = { logEvent: async () => undefined } as unknown as AuditService;

const invitations = new InvitationsService(db, phones, authz, audit);
const workspaces = new WorkspacesService(db, authz, audit);
const seatLimit = new Map<string, number | null>();
const entitlements = {
  forWorkspace: async (id: string) => ({
    limits: { seats: seatLimit.has(id) ? seatLimit.get(id) : null },
  }),
};
(invitations as unknown as { entitlements: unknown }).entitlements = entitlements;
(workspaces as unknown as { entitlements: unknown }).entitlements = entitlements;
type ProvisioningArgs = ConstructorParameters<typeof AccountProvisioningService>;
// promoteDraft only uses Prisma and entitlements; the other collaborators are not reached
const unused = {} as never;
const provisioning = new AccountProvisioningService(
  ...([
    db,
    authz,
    audit,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
  ] as ProvisioningArgs),
);
(provisioning as unknown as { entitlements: unknown }).entitlements = entitlements;

const roles: Record<string, string> = {};

async function user(extra: Record<string, unknown> = {}) {
  const id = uid();
  return prisma.user.create({ data: { email: `${id}@example.test`, displayName: id, ...extra } });
}

async function workspace(ownerId: string, seats: number | null) {
  const id = uid();
  const ws = await prisma.workspace.create({
    data: { name: `WS ${id}`, slug: id, ownerId, createdBy: ownerId, type: 'TEAM' } as never,
  });
  await prisma.workspaceMembership.create({
    data: { workspaceId: ws.id, userId: ownerId, roleId: roles.OWNER, status: 'ACTIVE' },
  });
  seatLimit.set(ws.id, seats);
  return ws;
}

function token() {
  const raw = crypto.randomBytes(16).toString('hex');
  return { raw, hash: crypto.createHash('sha256').update(raw).digest('hex') };
}

async function reusableLink(workspaceId: string, invitedBy: string) {
  const t = token();
  const inv = await prisma.invitation.create({
    data: {
      workspaceId,
      roleId: roles.GUEST,
      invitationType: 'GUEST',
      isReusableLink: true,
      tokenHash: t.hash,
      invitedBy,
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 86_400_000),
    } as never,
  });
  return { inv, raw: t.raw };
}

const seatsHeld = (workspaceId: string) =>
  prisma.workspaceMembership.count({
    where: { workspaceId, status: { in: ['ACTIVE', 'INVITED'] } },
  });

describe('member lifecycle (real PostgreSQL)', () => {
  beforeAll(async () => {
    for (const key of ['OWNER', 'ADMIN', 'MEMBER', 'GUEST']) {
      const r = await prisma.role.create({
        data: { name: `${key} ${RUN}`, key, scope: 'WORKSPACE', isSystemRole: false },
      });
      roles[key] = r.id;
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('P0-4 seat capacity on acceptance', () => {
    it('never exceeds the seat limit when many people accept one reusable link at once', async () => {
      const owner = await user();
      const ws = await workspace(owner.id, 3); // owner + 2 free seats
      const link = await reusableLink(ws.id, owner.id);
      const joiners = await Promise.all(Array.from({ length: 20 }, () => user()));

      const results = await Promise.allSettled(
        joiners.map((j) => invitations.acceptInvitation(j.id, null, link.inv.id, link.raw)),
      );
      const ok = results.filter((r) => r.status === 'fulfilled').length;
      const codes = results
        .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
        .map((r) => (r.reason?.getResponse?.() as { code?: string })?.code || String(r.reason));

      expect(ok).toBe(2);
      expect(await seatsHeld(ws.id)).toBe(3);
      // Every refusal is an explained business outcome, never a raw database error
      for (const c of codes)
        expect(['SUBSCRIPTION_SEAT_LIMIT_REACHED', 'INVITATION_ALREADY_PROCESSED']).toContain(c);
      expect(codes.filter((c) => c === 'SUBSCRIPTION_SEAT_LIMIT_REACHED').length).toBeGreaterThan(
        0,
      );
    }, 60_000);

    it('adopting a pending account reuses its reserved seat instead of taking a second one', async () => {
      const owner = await user();
      const ws = await workspace(owner.id, 2);
      const pendingUser = await prisma.user.create({
        data: { displayName: 'Pending person', status: 'PENDING_ACTIVATION' },
      });
      const pending = await prisma.workspaceMembership.create({
        data: {
          workspaceId: ws.id,
          userId: pendingUser.id,
          roleId: roles.MEMBER,
          status: 'INVITED',
          memberType: 'GUEST',
        },
      });
      expect(await seatsHeld(ws.id)).toBe(2); // full
      const email = `${uid()}@example.test`;
      const t = token();
      const inv = await prisma.invitation.create({
        data: {
          workspaceId: ws.id,
          kind: 'ACTIVATION',
          membershipId: pending.id,
          provisionedUserId: pendingUser.id,
          roleId: roles.GUEST,
          invitationType: 'GUEST',
          recipientEmail: email,
          tokenHash: t.hash,
          invitedBy: owner.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 86_400_000),
        } as never,
      });
      const person = await prisma.user.create({
        data: { email, emailVerifiedAt: new Date(), displayName: 'Person' },
      });

      await invitations.acceptInvitation(person.id, null, inv.id, t.raw, email);

      const m = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: pending.id } });
      expect(m.userId).toBe(person.id);
      expect(m.status).toBe('ACTIVE');
      expect(await seatsHeld(ws.id)).toBe(2);
    });

    it('a draft cannot be promoted into a full workspace, and concurrent promotions cannot over-allocate', async () => {
      const owner = await user();
      const ws = await workspace(owner.id, 2); // one free seat
      const drafts = await Promise.all(
        Array.from({ length: 6 }, async () => {
          const u = await prisma.user.create({
            data: { displayName: 'Draft', status: 'PENDING_ACTIVATION' },
          });
          return prisma.workspaceMembership.create({
            data: { workspaceId: ws.id, userId: u.id, roleId: roles.MEMBER, status: 'DRAFT' },
          });
        }),
      );
      const promote = (id: string) =>
        (
          provisioning as unknown as { promoteDraft(w: string, m: string): Promise<void> }
        ).promoteDraft(ws.id, id);
      const results = await Promise.allSettled(drafts.map((d) => promote(d.id)));
      expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
      expect(await seatsHeld(ws.id)).toBe(2);
    }, 30_000);
  });

  describe('P1-4 reactivation does not inherit stale access', () => {
    it('rebuilds scopes, guest permissions, eligibility, modules and overrides from the new invitation', async () => {
      const owner = await user();
      const ws = await workspace(owner.id, null);
      const email = `${uid()}@example.test`;
      const person = await prisma.user.create({
        data: { email, emailVerifiedAt: new Date(), displayName: 'Returner' },
      });
      const old = await prisma.workspaceMembership.create({
        data: {
          workspaceId: ws.id,
          userId: person.id,
          roleId: roles.ADMIN,
          status: 'REMOVED',
          memberType: 'GUEST',
          moduleAccess: JSON.stringify({ hrms: true }),
          scopedProjectIds: JSON.stringify(['old-project']),
          scopedTaskIds: JSON.stringify(['old-task']),
          guestPermissions: JSON.stringify({ upload: true }),
          taskAssignmentEligible: false,
          removedAt: new Date(),
        },
      });
      const perm = await prisma.permission.upsert({
        where: { key: `memberflow.test.${RUN}` },
        create: {
          key: `memberflow.test.${RUN}`,
          name: 'Test',
          category: 'TEST',
          description: 'test',
        } as never,
        update: {},
      });
      await prisma.memberPermissionOverride.create({
        data: {
          workspaceId: ws.id,
          membershipId: old.id,
          permissionId: perm.id,
          effect: 'ALLOW',
          scope: 'ALL',
          grantedBy: owner.id,
        },
      });
      const t = token();
      const inv = await prisma.invitation.create({
        data: {
          workspaceId: ws.id,
          roleId: roles.GUEST,
          invitationType: 'GUEST',
          recipientEmail: email,
          tokenHash: t.hash,
          invitedBy: owner.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 86_400_000),
        } as never,
      });

      await invitations.acceptInvitation(person.id, null, inv.id, t.raw, email);

      const m = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: old.id } });
      expect(m.status).toBe('ACTIVE');
      expect(m.roleId).toBe(roles.GUEST);
      expect(m.moduleAccess).toBeNull();
      expect(m.scopedProjectIds).toBeNull();
      expect(m.scopedTaskIds).toBeNull();
      expect(m.guestPermissions).toBeNull();
      expect(m.taskAssignmentEligible).toBe(true); // the invitation's value, not the stale false
      expect(m.removedAt).toBeNull();
      expect(await prisma.memberPermissionOverride.count({ where: { membershipId: old.id } })).toBe(
        0,
      );
    });
  });

  describe('P0-3 / P2-3 departure releases operational state', () => {
    it('leaving releases module seats, workspace teams and watchers, keeps history, and repoints the active workspace', async () => {
      const owner = await user();
      const ws = await workspace(owner.id, null);
      const other = await workspace(owner.id, null);
      const member = await user();
      const mem = await prisma.workspaceMembership.create({
        data: { workspaceId: ws.id, userId: member.id, roleId: roles.MEMBER, status: 'ACTIVE' },
      });
      await prisma.workspaceMembership.create({
        data: { workspaceId: other.id, userId: member.id, roleId: roles.MEMBER, status: 'ACTIVE' },
      });
      await prisma.moduleSeatAssignment.create({
        data: { workspaceId: ws.id, moduleCode: 'hrms', userId: member.id },
      });
      await prisma.moduleSeatAssignment.create({
        data: { workspaceId: other.id, moduleCode: 'hrms', userId: member.id },
      });
      const org = await prisma.organization.create({
        data: { name: `Org ${RUN}`, slug: uid(), ownerId: owner.id, createdBy: owner.id } as never,
      });
      await prisma.workspace.update({ where: { id: ws.id }, data: { organizationId: org.id } });
      const team = await prisma.team.create({
        data: {
          organizationId: org.id,
          workspaceId: ws.id,
          name: 'Team',
          slug: uid(),
          createdBy: owner.id,
        },
      });
      await prisma.teamMember.create({ data: { teamId: team.id, userId: member.id } });
      const status = await prisma.taskStatus.create({
        data: { workspaceId: ws.id, name: 'Open', category: 'ACTIVE' } as never,
      });
      const doneStatus = await prisma.taskStatus.create({
        data: { workspaceId: ws.id, name: 'Done', category: 'DONE' } as never,
      });
      const mk = (statusId: string, key: string) =>
        prisma.task.create({
          data: {
            workspaceId: ws.id,
            taskKey: key,
            taskNumber: ++n,
            title: key,
            statusId,
            createdBy: owner.id,
            ownerId: owner.id,
          } as never,
        });
      const openTask = await mk(status.id, `${RUN}-1`);
      const doneTask = await mk(doneStatus.id, `${RUN}-2`);
      for (const t of [openTask, doneTask]) {
        await prisma.taskAssignment.create({
          data: { workspaceId: ws.id, taskId: t.id, userId: member.id, assignedBy: owner.id },
        });
      }
      await prisma.taskWatcher.create({
        data: { workspaceId: ws.id, taskId: openTask.id, userId: member.id },
      });
      await prisma.userWorkspacePreference.create({
        data: { userId: member.id, lastActiveWorkspaceId: ws.id },
      });

      const res = await workspaces.leaveWorkspace(member.id, ws.id);

      expect(res.nextWorkspaceId).toBe(other.id);
      const after = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: mem.id } });
      expect(after.status).toBe('REMOVED');
      expect(
        await prisma.moduleSeatAssignment.count({
          where: { workspaceId: ws.id, userId: member.id },
        }),
      ).toBe(0);
      expect(
        await prisma.moduleSeatAssignment.count({
          where: { workspaceId: other.id, userId: member.id },
        }),
      ).toBe(1);
      expect(await prisma.teamMember.count({ where: { teamId: team.id, userId: member.id } })).toBe(
        0,
      );
      expect(
        await prisma.taskWatcher.count({ where: { workspaceId: ws.id, userId: member.id } }),
      ).toBe(0);
      // Voluntary departure never reassigns work: both assignments stay as history
      expect(
        await prisma.taskAssignment.count({ where: { workspaceId: ws.id, userId: member.id } }),
      ).toBe(2);
      const pref = await prisma.userWorkspacePreference.findUniqueOrThrow({
        where: { userId: member.id },
      });
      expect(pref.lastActiveWorkspaceId).toBe(other.id);
    });

    it('administrator removal can unassign open tasks while completed work stays attributed', async () => {
      const owner = await user();
      const ws = await workspace(owner.id, null);
      const member = await user();
      const mem = await prisma.workspaceMembership.create({
        data: { workspaceId: ws.id, userId: member.id, roleId: roles.MEMBER, status: 'ACTIVE' },
      });
      const open = await prisma.taskStatus.create({
        data: { workspaceId: ws.id, name: 'Open', category: 'ACTIVE' } as never,
      });
      const done = await prisma.taskStatus.create({
        data: { workspaceId: ws.id, name: 'Done', category: 'DONE' } as never,
      });
      const a = await prisma.task.create({
        data: {
          workspaceId: ws.id,
          taskKey: `${RUN}-a`,
          taskNumber: ++n,
          title: 'a',
          statusId: open.id,
          createdBy: owner.id,
          ownerId: owner.id,
        } as never,
      });
      const b = await prisma.task.create({
        data: {
          workspaceId: ws.id,
          taskKey: `${RUN}-b`,
          taskNumber: ++n,
          title: 'b',
          statusId: done.id,
          createdBy: owner.id,
          ownerId: owner.id,
        } as never,
      });
      for (const t of [a, b]) {
        await prisma.taskAssignment.create({
          data: { workspaceId: ws.id, taskId: t.id, userId: member.id, assignedBy: owner.id },
        });
      }
      await prisma.userWorkspacePreference.create({
        data: { userId: member.id, lastActiveWorkspaceId: ws.id },
      });

      await workspaces.removeMember(owner.id, ws.id, mem.id, { unassignOpenTasks: true });

      expect(
        await prisma.taskAssignment.count({ where: { taskId: a.id, userId: member.id } }),
      ).toBe(0);
      expect(
        await prisma.taskAssignment.count({ where: { taskId: b.id, userId: member.id } }),
      ).toBe(1);
      const pref = await prisma.userWorkspacePreference.findUniqueOrThrow({
        where: { userId: member.id },
      });
      expect(pref.lastActiveWorkspaceId).toBeNull();
    });
  });

  describe('ownership transfer protection', () => {
    it('refuses a guest recipient', async () => {
      const owner = await user();
      const ws = await workspace(owner.id, null);
      const guest = await user();
      await prisma.workspaceMembership.create({
        data: {
          workspaceId: ws.id,
          userId: guest.id,
          roleId: roles.GUEST,
          status: 'ACTIVE',
          memberType: 'GUEST',
        },
      });
      await expect(workspaces.transferOwnership(owner.id, ws.id, guest.id)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'RECIPIENT_NOT_ELIGIBLE_OWNER' }),
      });
      expect((await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } })).ownerId).toBe(
        owner.id,
      );
    });

    it('two concurrent transfers by the same owner cannot both succeed', async () => {
      const owner = await user();
      const ws = await workspace(owner.id, null);
      const [x, y] = await Promise.all([user(), user()]);
      for (const u of [x, y]) {
        await prisma.workspaceMembership.create({
          data: { workspaceId: ws.id, userId: u.id, roleId: roles.MEMBER, status: 'ACTIVE' },
        });
      }
      const results = await Promise.allSettled([
        workspaces.transferOwnership(owner.id, ws.id, x.id),
        workspaces.transferOwnership(owner.id, ws.id, y.id),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
      const final = await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } });
      expect([x.id, y.id]).toContain(final.ownerId);
      const owners = await prisma.workspaceMembership.count({
        where: { workspaceId: ws.id, roleId: roles.OWNER },
      });
      expect(owners).toBe(1);
    });
  });
});
