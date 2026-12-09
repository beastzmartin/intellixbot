import { PrismaClient } from '@prisma/client';
import { resolveAttendancePolicy } from '../../src/modules/hr/domain/attendance-calculator';
import {
  DEFAULT_LEAVE_TYPES,
  getIsoWeekdayForKey,
} from '../../src/modules/hrms/domain/workforce-calculator';
import { SIZES, SizeProfile } from '../../src/scripts/demo-data/config';
import { keyId, WorkspaceContext } from '../../src/scripts/demo-data/context';
import { holidaysForYear } from '../../src/scripts/demo-data/holidays';
import { findIndustry, INDUSTRIES } from '../../src/scripts/demo-data/industries';
import { IndustryDefinition } from '../../src/scripts/demo-data/industry-types';
import { CITIES, SYNTHETIC_EMAIL_DOMAIN } from '../../src/scripts/demo-data/names';
import { buildWorkspacePlan } from '../../src/scripts/demo-data/plan';
import { apportion } from '../../src/scripts/demo-data/plan-org';
import { demoId, Rng } from '../../src/scripts/demo-data/random';
import { resolveResetTarget } from '../../src/scripts/demo-data/reset';
import { readMarker } from '../../src/scripts/demo-data/setup';

const ANCHOR = new Date('2026-12-09T08:30:00.000Z'); // 14:00 IST
const TINY: SizeProfile = { name: 'small', people: 0.12, days: 21, projects: 0.25, tasks: 0.1 };

function ctxFor(
  def: IndustryDefinition,
  size: SizeProfile = TINY,
  seed = 'test-seed',
): WorkspaceContext {
  const id = (k: string) => keyId({ seed, industry: def }, `t:${k}`);
  return {
    seed,
    industry: def,
    size,
    anchorAt: ANCHOR,
    workspaceId: id('ws'),
    ownerUserId: id('owner'),
    ownerEmployeeId: id('owner-emp'),
    roleIds: Object.fromEntries(
      ['OWNER', 'MANAGER', 'DEPARTMENT_HEAD', 'HR_MANAGER', 'HR_EXECUTIVE', 'MEMBER'].map((k) => [
        k,
        id(k),
      ]),
    ),
    statusIds: {
      backlog: 's-backlog',
      todo: 's-todo',
      doing: 's-doing',
      review: 's-review',
      done: 's-done',
      cancelled: 's-cancelled',
    },
    leaveTypes: DEFAULT_LEAVE_TYPES.map((l) => ({
      id: `lt-${l.code}`,
      code: l.code,
      name: l.name,
      isPaid: l.isPaid,
      annualQuota: l.defaultAnnualQuota,
      prorate: true,
      accrualFrequency: l.accrualFrequency,
    })),
    expenseCategories: ['TRAVEL', 'MEALS', 'INTERNET'].map((c) => ({
      id: `ec-${c}`,
      code: c,
      name: c,
    })),
    policy: resolveAttendancePolicy({
      employee: { id: 'x' },
      policies: [],
      workspaceSettings: { workStartTime: def.shifts[0].start, workEndTime: def.shifts[0].end },
    }),
  };
}

describe('demo data generator — industry definitions', () => {
  it('defines 20 distinct, well-formed industries', () => {
    expect(INDUSTRIES).toHaveLength(20);
    expect(new Set(INDUSTRIES.map((i) => i.code)).size).toBe(20);
    expect(new Set(INDUSTRIES.map((i) => i.name)).size).toBe(20);
    for (const def of INDUSTRIES) {
      const shiftCodes = new Set(def.shifts.map((s) => s.code));
      expect(shiftCodes.size).toBe(def.shifts.length);
      for (const d of def.departments) {
        expect(d.roles.length).toBeGreaterThanOrEqual(3);
        for (const s of d.shifts) expect(shiftCodes.has(s)).toBe(true);
      }
      for (const c of def.cities) expect(CITIES[c]).toBeDefined();
      for (const p of def.projects)
        for (const d of p.departments) expect(def.departments.map((x) => x.name)).toContain(d);
      expect(new Set(def.projects.map((p) => p.prefix)).size).toBe(def.projects.length);
    }
  });

  it('adds up to about 1,500 people, 200 projects and 8,000 tasks at full size', () => {
    const people = INDUSTRIES.reduce((s, i) => s + i.headcount, 0);
    expect(people).toBeGreaterThanOrEqual(1400);
    expect(people).toBeLessThanOrEqual(1600);
    const projects = INDUSTRIES.reduce((s, i) => s + Math.max(2, Math.round(i.headcount / 7.6)), 0);
    expect(projects).toBeGreaterThanOrEqual(180);
    expect(projects).toBeLessThanOrEqual(220);
    expect(Math.round(people * 5.3)).toBeGreaterThanOrEqual(7500);
  });

  it('finds industries case-insensitively', () => {
    expect(findIndustry('retail')?.code).toBe('RETAIL');
    expect(findIndustry('nope')).toBeUndefined();
  });
});

describe('demo data generator — building blocks', () => {
  it('derives stable ids and random streams from the seed', () => {
    expect(demoId('a', 'k')).toBe(demoId('a', 'k'));
    expect(demoId('a', 'k')).not.toBe(demoId('b', 'k'));
    expect(demoId('a', 'k')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    const a = new Rng('s');
    const b = new Rng('s');
    expect([a.next(), a.next(), a.int(1, 9)]).toEqual([b.next(), b.next(), b.int(1, 9)]);
  });

  it('apportions headcount exactly, with a minimum per share', () => {
    expect(apportion(10, [0.5, 0.3, 0.2]).reduce((x, y) => x + y, 0)).toBe(10);
    expect(apportion(3, [0.9, 0.05, 0.05])).toEqual([1, 1, 1]);
  });

  it('lists each holiday date once and keeps national days exact', () => {
    const h = holidaysForYear(2026, [{ name: 'Company Day', date: '08-15' }]);
    expect(h.find((x) => x.date === '2026-08-15')?.name).toBe('Independence Day');
    expect(new Set(h.map((x) => x.date)).size).toBe(h.length);
  });

  it('reads only markers written by the generator', () => {
    expect(
      readMarker(JSON.stringify({ demoData: { generator: 'intellix-demo', seed: 's' } }))?.seed,
    ).toBe('s');
    expect(readMarker(JSON.stringify({ demoData: { generator: 'other' } }))).toBeNull();
    expect(readMarker('not json')).toBeNull();
    expect(readMarker(null)).toBeNull();
  });
});

describe('demo data generator — plans', () => {
  const def = findIndustry('HOSPITAL')!;
  const plan = buildWorkspacePlan(ctxFor(def));

  it('is deterministic for the same seed and anchor', () => {
    const again = buildWorkspacePlan(ctxFor(def));
    expect(again.tables.counts()).toEqual(plan.tables.counts());
    expect(again.tables.get('attendanceRecord').slice(0, 50)).toEqual(
      plan.tables.get('attendanceRecord').slice(0, 50),
    );
    const other = buildWorkspacePlan(ctxFor(def, TINY, 'another-seed'));
    expect(other.org.employees.map((e) => e.fullName)).not.toEqual(
      plan.org.employees.map((e) => e.fullName),
    );
  });

  it('never gives synthetic people a way to sign in or be contacted', () => {
    for (const u of plan.tables.get('user')) {
      expect(u.email ?? null).toBeNull();
      expect(u.phoneNumber ?? null).toBeNull();
    }
    for (const e of plan.tables.get('employee')) expect(e.phoneNumber ?? null).toBeNull();
    for (const c of plan.tables.get('hrmsCandidate'))
      expect(c.email.endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`)).toBe(true);
    for (const n of plan.tables.get('notification')) expect(n.channel).toBe('IN_APP');
  });

  it('uses unique ids and keys within each table', () => {
    for (const model of [
      'user',
      'employee',
      'attendanceRecord',
      'task',
      'leaveRequest',
      'project',
    ] as const) {
      const ids = plan.tables.get(model).map((r) => (r as { id?: string }).id);
      expect(new Set(ids).size).toBe(ids.length);
    }
    const keys = plan.tables.get('task').map((t) => t.taskKey);
    expect(new Set(keys).size).toBe(keys.length);
    const codes = plan.tables.get('employee').map((e) => e.employeeCode);
    expect(new Set(codes).size).toBe(codes.length);
    const att = plan.tables
      .get('attendanceRecord')
      .map((a) => `${a.employeeId}:${(a.date as Date).toISOString()}`);
    expect(new Set(att).size).toBe(att.length);
  });

  it('keeps attendance consistent with employment, leave and time', () => {
    const emp = new Map(plan.tables.get('employee').map((e) => [e.id!, e]));
    const approved = plan.tables
      .get('leaveRequest')
      .filter((l) => l.status === 'APPROVED' && l.durationMode === 'FULL_DAY');
    for (const a of plan.tables.get('attendanceRecord')) {
      const e = emp.get(a.employeeId)!;
      const day = a.date as Date;
      expect(day.getTime()).toBeGreaterThanOrEqual((e.joiningDate as Date).getTime());
      if (e.exitDate) expect(day.getTime()).toBeLessThanOrEqual((e.exitDate as Date).getTime());
      if (a.checkInAt)
        expect((a.checkInAt as Date).getTime()).toBeLessThanOrEqual(ANCHOR.getTime());
      if (a.checkInAt && a.checkOutAt)
        expect((a.checkOutAt as Date).getTime()).toBeGreaterThan((a.checkInAt as Date).getTime());
      if (a.status === 'ON_LEAVE') expect(a.reconciledLeaveId).toBeTruthy();
      const onLeave = approved.some(
        (l) =>
          l.employeeId === a.employeeId &&
          day >= (l.startDate as Date) &&
          day <= (l.endDate as Date),
      );
      if (onLeave && !a.isHoliday && !a.isWeeklyOff)
        expect(['PRESENT', 'LATE']).not.toContain(a.status);
    }
    // Nobody punches in during an approved or pending full-day leave (holidays inside it included)
    const away = plan.tables
      .get('leaveRequest')
      .filter((l) => ['APPROVED', 'PENDING'].includes(l.status!) && l.durationMode === 'FULL_DAY');
    for (const a of plan.tables.get('attendanceRecord')) {
      const day = a.date as Date;
      if (
        away.some(
          (l) =>
            l.employeeId === a.employeeId &&
            day >= (l.startDate as Date) &&
            day <= (l.endDate as Date),
        )
      )
        expect(a.checkInAt ?? null).toBeNull();
      expect(Array.isArray(a.riskFlags)).toBe(true);
    }
    const statuses = new Set(plan.tables.get('attendanceRecord').map((a) => a.status));
    expect(statuses.has('PRESENT')).toBe(true);
    expect(statuses.has('WEEKLY_OFF')).toBe(true);
  });

  it('keeps leave balances non-negative', () => {
    for (const b of plan.tables.get('hrmsLeaveBalance')) {
      if (b.leaveTypeId === 'lt-UNPAID') continue;
      const credits = Number(b.allocated ?? 0) + Number(b.accrued ?? 0);
      const debits = Number(b.used ?? 0) + Number(b.pending ?? 0);
      expect(credits - debits).toBeGreaterThanOrEqual(-0.001);
    }
  });

  it('builds tasks that follow their status and point at members', () => {
    const members = new Set(plan.tables.get('workspaceMembership').map((m) => m.userId));
    const owner = ctxFor(def).ownerUserId;
    for (const t of plan.tables.get('task')) {
      if (t.statusId === 's-done') {
        expect(t.completedAt).toBeTruthy();
        expect((t.completedAt as Date).getTime()).toBeLessThanOrEqual(ANCHOR.getTime());
      } else expect(t.completedAt ?? null).toBeNull();
    }
    for (const a of plan.tables.get('taskAssignment'))
      expect(members.has(a.userId) || a.userId === owner).toBe(true);
  });

  it('gives 24×7 rosters a weekly day off', () => {
    const security = buildWorkspacePlan(ctxFor(findIndustry('SECURITY_SERVICES')!));
    const byEmp = new Map<string, number>();
    for (const a of security.tables.get('attendanceRecord'))
      if (a.isWeeklyOff) byEmp.set(a.employeeId, (byEmp.get(a.employeeId) || 0) + 1);
    expect(byEmp.size).toBeGreaterThan(0);
    for (const a of security.tables
      .get('attendanceRecord')
      .filter((x) => x.isWeeklyOff)
      .slice(0, 20)) {
      expect(
        getIsoWeekdayForKey((a.date as Date).toISOString().slice(0, 10)),
      ).toBeGreaterThanOrEqual(1);
    }
  });

  it('scales with the size profile', () => {
    const small = buildWorkspacePlan(ctxFor(def, SIZES.small));
    expect(small.org.employees.length).toBeLessThan(def.headcount);
    expect(small.org.employees.length).toBeGreaterThanOrEqual(def.departments.length);
  });
});

describe('demo data generator — reset safety', () => {
  const demoUser = 'demo-user';
  const prisma = (ws: Record<string, unknown> | null): PrismaClient =>
    ({
      workspace: { findUnique: jest.fn().mockResolvedValue(ws) },
      workspaceMembership: {
        findMany: jest.fn().mockResolvedValue([{ userId: 'synthetic' }, { userId: 'real' }]),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'synthetic',
            email: null,
            phoneNumber: null,
            passwordCredential: null,
            workspaceMemberships: [{ workspaceId: 'ws' }],
          },
          {
            id: 'real',
            email: 'a@b.c',
            phoneNumber: null,
            passwordCredential: null,
            workspaceMemberships: [{ workspaceId: 'ws' }],
          },
        ]),
      },
    }) as unknown as PrismaClient;
  const marker = JSON.stringify({ demoData: { generator: 'intellix-demo', industry: 'RETAIL' } });

  it('refuses workspaces the generator did not create', async () => {
    await expect(
      resolveResetTarget(
        prisma({ id: 'ws', name: 'Real Co', creationKey: null, settings: null, ownerId: demoUser }),
        'ws',
        demoUser,
      ),
    ).rejects.toThrow(/not created by the demo generator/);
    await expect(
      resolveResetTarget(
        prisma({
          id: 'ws',
          name: 'Real Co',
          creationKey: 'onboarding:x',
          settings: marker,
          ownerId: demoUser,
        }),
        'ws',
        demoUser,
      ),
    ).rejects.toThrow(/not created by the demo generator/);
  });

  it('refuses demo workspaces owned by someone else', async () => {
    await expect(
      resolveResetTarget(
        prisma({
          id: 'ws',
          name: 'Demo',
          creationKey: 'intellix-demo:s:RETAIL',
          settings: marker,
          ownerId: 'someone',
        }),
        'ws',
        demoUser,
      ),
    ).rejects.toThrow(/not owned by the demo account/);
  });

  it('only removes people without contacts or other memberships', async () => {
    const t = await resolveResetTarget(
      prisma({
        id: 'ws',
        name: 'Demo',
        creationKey: 'intellix-demo:s:RETAIL',
        settings: marker,
        ownerId: demoUser,
      }),
      'ws',
      demoUser,
    );
    expect(t.syntheticUserIds).toEqual(['synthetic']);
  });
});
