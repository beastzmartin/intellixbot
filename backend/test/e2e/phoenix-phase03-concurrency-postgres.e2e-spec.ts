/**
 * Phoenix phase 03: the races section 05 did not yet prove (C03, C04, C05, C06, C08, C09), on a REAL PostgreSQL.
 *
 * Uses `task_management_phx05_test` (or PHX05_TEST_DATABASE_URL), migrated with `prisma migrate deploy`. Refuses any
 * database whose name does not end in _test. Synthetic people only; no message is sent and Google is not called:
 * the Google key set is a local RSA key, and tokens are signed with it and checked by the real verification code.
 *
 * Interleavings are forced, not hoped for: one side holds an open transaction with row locks, the test waits until
 * PostgreSQL reports the other side waiting on a lock (pg_stat_activity), then commits. No sleeps.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { AuthRepository } from '../../src/modules/auth/services/auth-repository.service';
import { ChallengeService } from '../../src/modules/auth/services/challenge.service';
import { GoogleOAuthService } from '../../src/modules/auth/services/google-oauth.service';
import {
  PermissionKey as P,
  PermissionScope as S,
} from '../../src/modules/rbac/constants/permissions.constant';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { RbacSeedService } from '../../src/modules/rbac/services/rbac-seed.service';
import { RolesService } from '../../src/modules/rbac/services/roles.service';
import { WorkspacesService } from '../../src/modules/workspaces/services/workspaces.service';

jest.setTimeout(120_000);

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
const run = `p3${Date.now().toString(36)}`;
let n = 0;
const uid = () => `${run}_${++n}`;
const roles: Record<string, string> = {};
const codeOf = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'OK',
    (e) => e?.getResponse?.()?.code || String(e?.message || e),
  );

/** Shared stand-in for Redis versions (publish is not delivered, so only the version check can save us). */
function sharedRedis() {
  const data = new Map<string, number>();
  return {
    isReady: () => true,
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

const user = () => {
  const id = uid();
  return prisma.user.create({ data: { email: `${id}@example.test`, displayName: id } });
};
async function workspace() {
  const owner = await user();
  const id = uid();
  const ws = await prisma.workspace.create({
    data: { name: id, slug: id, ownerId: owner.id, createdBy: owner.id, type: 'TEAM' } as any,
  });
  await member(ws.id, 'OWNER', { userId: owner.id });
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
async function customRole(workspaceId: string, grants: Array<[P, S]>) {
  const keys = await prisma.permission.findMany({
    where: { key: { in: grants.map((g) => g[0]) } },
  });
  const idOf = new Map(keys.map((k) => [k.key, k.id]));
  const id = uid();
  return prisma.role.create({
    data: {
      name: id,
      key: id,
      scope: 'WORKSPACE',
      workspaceId,
      permissions: {
        create: grants.map(([key, scope]) => ({
          permissionId: idOf.get(key)!,
          scope,
          granted: true,
        })),
      },
    },
  });
}

/** Runs `fn` in a transaction and keeps it open (locks held) until `commit()` or `rollback()`. */
async function hold(fn: (tx: any) => Promise<unknown>) {
  let finish!: (ok: boolean) => void;
  const gate = new Promise<boolean>((r) => (finish = r));
  let ready!: () => void;
  const started = new Promise<void>((r) => (ready = r));
  const done = prisma
    .$transaction(
      async (tx) => {
        await fn(tx);
        ready();
        if (!(await gate)) throw new Error('held transaction rolled back');
      },
      { timeout: 60_000, maxWait: 30_000 },
    )
    .catch((e) => e);
  await started;
  return {
    commit: async () => (finish(true), done),
    rollback: async () => (finish(false), done),
  };
}

/** Waits until PostgreSQL shows at least one other session of this database waiting for a row lock. */
async function lockWaiter(): Promise<void> {
  for (let i = 0; i < 500; i++) {
    const [row] = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (Number(row.n) > 0) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('no session ever waited for the held lock');
}

beforeAll(async () => {
  await new RbacSeedService(db).seedPermissionsAndRoles();
  for (const r of await prisma.role.findMany({
    where: { isSystemRole: true, scope: 'WORKSPACE', workspaceId: null },
  }))
    roles[r.key] = r.id;
}, 120_000);
afterAll(() => prisma.$disconnect());

describe('C05 a grant racing the removal of the actor’s own authority (PHX-013)', () => {
  const adminGrants: Array<[P, S]> = [
    [P.WORKSPACE_READ, S.ALL],
    [P.WORKSPACE_ROLES_CREATE, S.ALL],
    [P.WORKSPACE_ROLES_UPDATE, S.ALL],
    [P.WORKSPACE_MEMBERS_MANAGE_ROLES, S.ALL],
    [P.TASK_READ, S.TEAM],
  ];
  async function setup() {
    const { ws, owner } = await workspace();
    const role = await customRole(ws.id, adminGrants);
    const actor = await member(ws.id, role.id);
    const authz = instance();
    return { ws, owner, role, actor, authz, svc: new RolesService(db, authz, audit) };
  }
  const newRole = (svc: RolesService, actor: string, ws: string) =>
    svc.createWorkspaceRole(actor, ws, {
      name: uid(),
      permissionConfigs: [{ key: P.TASK_READ, scope: S.TEAM, granted: true }],
    } as any);
  const rolesIn = (ws: string) => prisma.role.count({ where: { workspaceId: ws } });

  it('control: with nothing in the way the delegated administrator creates the role', async () => {
    const { ws, actor, svc } = await setup();
    const before = await rolesIn(ws.id);
    expect(await codeOf(newRole(svc, actor.userId, ws.id))).toBe('OK');
    expect(await rolesIn(ws.id)).toBe(before + 1);
  });

  it('demotion commits while the grant waits: the grant is refused and nothing is stored', async () => {
    const { ws, actor, authz, svc } = await setup();
    // The actor's rights are cached, as they would be on a busy instance
    expect(await authz.can(actor.userId, P.WORKSPACE_ROLES_CREATE, { workspaceId: ws.id })).toBe(
      true,
    );
    const before = await rolesIn(ws.id);
    const demotion = await hold((tx) =>
      tx.workspaceMembership.update({ where: { id: actor.id }, data: { roleId: roles.VIEWER } }),
    );
    const grant = codeOf(newRole(svc, actor.userId, ws.id));
    await lockWaiter();
    await demotion.commit();
    expect(await grant).toBe('PERMISSION_DENIED');
    expect(await rolesIn(ws.id)).toBe(before);
  });

  it('an edit of the actor’s own role commits while the grant waits: refused', async () => {
    const { ws, role, actor, svc } = await setup();
    const before = await rolesIn(ws.id);
    const perm = await prisma.permission.findUniqueOrThrow({
      where: { key: P.WORKSPACE_ROLES_CREATE },
    });
    const edit = await hold(async (tx) => {
      await tx.role.update({ where: { id: role.id }, data: { name: `${role.name}-edited` } });
      await tx.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: perm.id } });
    });
    const grant = codeOf(newRole(svc, actor.userId, ws.id));
    await lockWaiter();
    await edit.commit();
    expect(await grant).toBe('PERMISSION_DENIED');
    expect(await rolesIn(ws.id)).toBe(before);
  });

  it('a demotion that rolls back does not block a legitimate grant', async () => {
    const { ws, actor, svc } = await setup();
    const demotion = await hold((tx) =>
      tx.workspaceMembership.update({ where: { id: actor.id }, data: { roleId: roles.VIEWER } }),
    );
    const grant = codeOf(newRole(svc, actor.userId, ws.id));
    await lockWaiter();
    await demotion.rollback();
    expect(await grant).toBe('OK');
  });

  it('bulk assignment is fenced the same way', async () => {
    const { ws, actor, svc } = await setup();
    const target = await member(ws.id, 'VIEWER');
    const narrow = await customRole(ws.id, [[P.TASK_READ, S.TEAM]]);
    const demotion = await hold((tx) =>
      tx.workspaceMembership.update({ where: { id: actor.id }, data: { status: 'SUSPENDED' } }),
    );
    const assign = codeOf(
      svc.assignRoleToMembers(actor.userId, ws.id, narrow.id, {
        membershipIds: [target.id],
      } as any),
    );
    await lockWaiter();
    await demotion.commit();
    expect(await assign).not.toBe('OK');
    expect(
      (await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: target.id } })).roleId,
    ).toBe(roles.VIEWER);
  });
});

describe('C06 suspension racing a removal or an invitation (PHX-016)', () => {
  const workspaces = () => {
    const allow = {
      assertPermission: async () => undefined,
      can: async () => true,
      invalidateAndNotify: async () => 1,
      invalidatePermissionCache: () => undefined,
      invalidateOrganizationCache: async () => undefined,
      validateDelegationCeiling: async () => undefined,
    } as any;
    return new WorkspacesService(db, allow, audit);
  };

  it('a removal committed while the suspension waits is not overwritten', async () => {
    const { ws, owner } = await workspace();
    const m = await member(ws.id, 'MEMBER');
    const removal = await hold((tx) =>
      tx.workspaceMembership.update({ where: { id: m.id }, data: { status: 'REMOVED' } }),
    );
    const suspend = codeOf(workspaces().suspendMember(owner.id, ws.id, m.id));
    await lockWaiter();
    await removal.commit();
    expect(await suspend).toBe('MEMBERSHIP_CHANGED');
    expect(
      (await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: m.id } })).status,
    ).toBe('REMOVED');
  });

  it('control: an active member with nothing in the way is suspended, once', async () => {
    const { ws, owner } = await workspace();
    const m = await member(ws.id, 'MEMBER');
    const [a, b] = await Promise.all([
      codeOf(workspaces().suspendMember(owner.id, ws.id, m.id)),
      codeOf(workspaces().suspendMember(owner.id, ws.id, m.id)),
    ]);
    // Both read ACTIVE; the second finds SUSPENDED already, which is the same end state
    expect([a, b].filter((x) => x === 'OK').length).toBeGreaterThanOrEqual(1);
    const row = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: m.id } });
    expect(row.status).toBe('SUSPENDED');
  });
});

describe('C08 an old permission read finishing after a committed change (PHX-016)', () => {
  it.each([
    ['Redis versions (double)', () => sharedRedis()],
    ['Redis down: PostgreSQL revisions', () => ({ isReady: () => false })],
  ])('%s: the late, stale result is never used', async (_n, makeRedis) => {
    const { ws, owner } = await workspace();
    const m = await member(ws.id, 'MANAGER', { memberType: 'MANAGER' });
    const redis = makeRedis();
    const a = instance(redis);

    // Instance B reads the membership, then stalls before storing the result
    let release!: () => void;
    const stalled = new Promise<void>((r) => (release = r));
    let read!: () => void;
    const didRead = new Promise<void>((r) => (read = r));
    let first = true;
    const slowDb = new Proxy(db, {
      get(target, prop) {
        if (prop !== 'workspace') return target[prop];
        return new Proxy(target.workspace, {
          get(w, wp) {
            if (wp !== 'findUnique') return w[wp];
            return async (args: any) => {
              const res = await w.findUnique(args);
              if (first && args?.include?.members) {
                first = false;
                read();
                await stalled;
              }
              return res;
            };
          },
        });
      },
    });
    const b = new AuthorizationService(
      slowDb,
      undefined,
      undefined,
      undefined,
      undefined,
      redis as any,
    );

    const lateAnswer = b.can(m.userId, P.TASK_ASSIGN, { workspaceId: ws.id });
    await didRead;
    await new WorkspacesService(db, a, audit).updateMemberRole(owner.id, ws.id, m.id, roles.VIEWER);
    release();
    // The read began before the change, so its own answer may be the old one; what matters is what is kept
    await lateAnswer;
    expect(await b.can(m.userId, P.TASK_ASSIGN, { workspaceId: ws.id })).toBe(false);
    expect(await a.can(m.userId, P.TASK_ASSIGN, { workspaceId: ws.id })).toBe(false);
    expect(await b.can(m.userId, P.TASK_READ, { workspaceId: ws.id })).toBe(true);
  });
});

describe('C09 a role change that rolls back (PHX-013, PHX-016)', () => {
  it('stores nothing, advertises nothing, and leaves every instance on the old rights', async () => {
    const { ws, owner } = await workspace();
    const role = await customRole(ws.id, [
      [P.WORKSPACE_READ, S.ALL],
      [P.TASK_READ, S.TEAM],
    ]);
    const m = await member(ws.id, role.id);
    const redis = sharedRedis();
    const [a, b] = [instance(redis), instance(redis)];
    const ctx = { workspaceId: ws.id };
    for (const i of [a, b]) expect(await i.can(m.userId, P.TASK_DELETE, ctx)).toBe(false);
    const revBefore = (await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } }))
      .permissionRevision;

    // Make the write fail half way: a trigger refuses new grants for this one role only
    const fn = `phx03_fail_${run}`;
    await prisma.$executeRawUnsafe(
      `CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger AS $$ BEGIN
         IF NEW.role_id = '${role.id}' THEN RAISE EXCEPTION 'forced rollback'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER ${fn} BEFORE INSERT ON role_permissions FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
    );
    try {
      const out = await codeOf(
        new RolesService(db, a, audit).updateWorkspaceRole(owner.id, ws.id, role.id, {
          permissionConfigs: [
            { key: P.WORKSPACE_READ, scope: S.ALL, granted: true },
            { key: P.TASK_READ, scope: S.TEAM, granted: true },
            { key: P.TASK_DELETE, scope: S.TEAM, granted: true },
          ],
        } as any),
      );
      expect(out).not.toBe('OK');
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${fn} ON role_permissions`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${fn}()`);
    }

    const stored = await prisma.rolePermission.count({ where: { roleId: role.id } });
    expect(stored).toBe(2);
    const revAfter = (await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } }))
      .permissionRevision;
    expect(revAfter).toBe(revBefore);
    for (const i of [a, b]) {
      expect(await i.can(m.userId, P.TASK_DELETE, ctx)).toBe(false);
      expect(await i.can(m.userId, P.TASK_READ, ctx)).toBe(true);
    }
  });
});

describe('C03 resend racing verification of the same code (PHX-017-A)', () => {
  const svc = new ChallengeService(
    new AuthRepository(db),
    {
      isDevTestOtpEnabled: () => false,
      getRuntimeTimings: async () => ({ expirySeconds: 300, resendSeconds: 60 }),
      createChallengeCrypto: () => ({
        otp: '000000',
        otpHash: 'hash',
        expiresAt: new Date(Date.now() + 300_000),
        resendAvailableAt: new Date(Date.now() + 60_000),
      }),
      verifyOtpHash: (_id: string, _to: string, _p: string, otp: string) => otp === '000000',
    } as any,
    { formatForIntellix: (x: string) => x, maskPhoneNumber: () => '***' } as any,
    { consume: async () => undefined, checkOtpRequestRateLimits: async () => undefined } as any,
    {
      isOtpDeliveryConfigured: () => true,
      sendAuthenticationOtp: async () => ({ success: true, status: 'SENT' }),
    } as any,
    {} as any,
    audit,
    { get: (_k: string, d: unknown) => d } as any,
  );
  const meta = { ipAddress: '10.0.0.1', userAgent: 'test' };

  it('25 rounds: exactly one side wins, and never a signed-in person plus a live replacement', async () => {
    const outcomes = new Map<string, number>();
    for (let round = 0; round < 25; round++) {
      const c = await prisma.otpChallenge.create({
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
        } as any,
      });
      const [v, r] = await Promise.all([
        codeOf(svc.verify({ challengeId: c.id, otp: '000000', purposes: ['LOGIN' as any], meta })),
        codeOf(svc.resend(c.id, meta)),
      ]);
      const key = `verify=${v} resend=${r}`;
      outcomes.set(key, (outcomes.get(key) || 0) + 1);
      expect([v, r].filter((x) => x === 'OK')).toHaveLength(1);
      const live = await prisma.otpChallenge.count({
        where: {
          phoneNumber: c.phoneNumber,
          status: { in: ['PENDING_SEND', 'SENT', 'DELIVERY_UNKNOWN'] },
        },
      });
      expect(live).toBe(v === 'OK' ? 0 : 1);
      // The losing verifier is told the truth, not "too many attempts"
      if (v !== 'OK') expect(v).toBe('OTP_REPLACED');
    }
    // Printed into the evidence log
    // eslint-disable-next-line no-console
    console.log('C03 outcomes', Object.fromEntries(outcomes));
  });
});

describe('C04 one native Google challenge, used at once from several places (PHX-017-B)', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
  const CLIENT = 'phx03-client';
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = (claims: object) => {
    const now = Math.floor(Date.now() / 1000);
    const body = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({
      iss: 'https://accounts.google.com',
      aud: CLIENT,
      sub: `g-${uid()}`,
      exp: now + 600,
      iat: now,
      email: `${uid()}@example.test`,
      email_verified: true,
      ...claims,
    })}`;
    return `${body}.${crypto.sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`;
  };
  let sessions = 0;
  const repo = new AuthRepository(db);
  const svc = new GoogleOAuthService(
    {
      get: (k: string, d: unknown) => (({ 'auth.google.clientId': CLIENT }) as any)[k] ?? d,
    } as any,
    repo,
    {
      registrationRequired: async () => {
        sessions++;
        return { registrationRequired: true, registrationToken: 'r' };
      },
    } as any,
    { assertAccountActive: async () => undefined, complete: async () => (sessions++, {}) } as any,
    { record: () => undefined } as any,
  );
  const meta = { ipAddress: '10.0.0.2', userAgent: 'test' };

  beforeAll(() => {
    jest.spyOn(global, 'fetch').mockImplementation((async () => ({
      ok: true,
      json: async () => ({ keys: [jwk] }),
    })) as any);
  });
  afterAll(() => jest.restoreAllMocks());

  it('eight parallel submissions of one valid token and challenge: one sign-in', async () => {
    const { challengeToken, nonce } = await svc.startNative();
    const idToken = token({ nonce });
    sessions = 0;
    const codes = await Promise.all(
      Array.from({ length: 8 }, () => codeOf(svc.nativeLogin({ idToken, challengeToken }, meta))),
    );
    expect(codes.filter((c) => c === 'OK')).toHaveLength(1);
    expect(new Set(codes.filter((c) => c !== 'OK'))).toEqual(new Set(['GOOGLE_CHALLENGE_INVALID']));
    expect(sessions).toBe(1);
  });

  it('refuses a nonce from another session, a missing nonce, an expired challenge and a forged signature', async () => {
    const mine = await svc.startNative();
    const theirs = await svc.startNative();
    expect(
      await codeOf(
        svc.nativeLogin(
          { idToken: token({ nonce: theirs.nonce }), challengeToken: mine.challengeToken },
          meta,
        ),
      ),
    ).toBe('GOOGLE_SIGN_IN_FAILED');
    expect(
      await codeOf(
        svc.nativeLogin({ idToken: token({}), challengeToken: mine.challengeToken }, meta),
      ),
    ).toBe('GOOGLE_SIGN_IN_FAILED');
    // A forged token: right claims, wrong key
    const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const good = token({ nonce: mine.nonce }).split('.');
    const forged = `${good[0]}.${good[1]}.${crypto
      .sign('RSA-SHA256', Buffer.from(`${good[0]}.${good[1]}`), other)
      .toString('base64url')}`;
    expect(
      await codeOf(svc.nativeLogin({ idToken: forged, challengeToken: mine.challengeToken }, meta)),
    ).toBe('GOOGLE_SIGN_IN_FAILED');
    // Wrong audience
    expect(
      await codeOf(
        svc.nativeLogin(
          {
            idToken: token({ nonce: mine.nonce, aud: 'someone-else' }),
            challengeToken: mine.challengeToken,
          },
          meta,
        ),
      ),
    ).toBe('GOOGLE_SIGN_IN_FAILED');
    // The failures above did not use the challenge up: the right token still works once
    expect(
      await codeOf(
        svc.nativeLogin(
          { idToken: token({ nonce: mine.nonce }), challengeToken: mine.challengeToken },
          meta,
        ),
      ),
    ).toBe('OK');
    // Expired challenge
    const late = await svc.startNative();
    await prisma.authTicket.updateMany({
      where: { tokenHash: AuthRepository.hashToken(late.challengeToken) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(
      await codeOf(
        svc.nativeLogin(
          { idToken: token({ nonce: late.nonce }), challengeToken: late.challengeToken },
          meta,
        ),
      ),
    ).toBe('GOOGLE_CHALLENGE_INVALID');
  });
});
