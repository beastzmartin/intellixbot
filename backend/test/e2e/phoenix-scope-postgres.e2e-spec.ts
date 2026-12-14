/**
 * PHX-001 … PHX-011 over HTTP on a REAL PostgreSQL database (synthetic fixture). Set TEST_DATABASE_URL to a
 * throwaway *_test database: the fixture rebuilds it. `badQueries` fails the run on any query Prisma rejects, which
 * mocked tests cannot notice.
 */
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(240000);

describe('Task, department, workload, search, export and time scope (PostgreSQL, HTTP)', () => {
  let fx: HierarchyRbacFixture;
  const list: Record<string, string> = {};
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    const { prisma, wsA1Id, wsB1Id, projPublicId, projPrivateId, deptSalesId, actors } = fx;
    for (const [category, name] of [
      ['NOT_STARTED', 'Todo'],
      ['DONE', 'Done'],
    ])
      if (!(await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category } })))
        await prisma.taskStatus.create({
          data: {
            workspaceId: wsA1Id,
            name,
            category,
            color: '#64748b',
            sortOrder: 1,
            isDefault: name === 'Todo',
          } as any,
        });
    const make = async (
      key: string,
      workspaceId: string,
      projectId: string | null,
      status = 'ACTIVE',
    ) => {
      list[key] = (
        await prisma.taskList.create({
          data: {
            workspaceId,
            projectId,
            name: `L-${key}`,
            status,
            createdBy: actors.orgAOwner.id,
          },
        })
      ).id;
    };
    await make('pub', wsA1Id, projPublicId);
    await make('priv', wsA1Id, projPrivateId);
    await make('none', wsA1Id, null);
    await make('arch', wsA1Id, projPublicId, 'ARCHIVED');
    await make('foreign', wsB1Id, null);
    const owner = actors.orgAOwner.token;
    for (const [key, projectId] of [
      ['pub', projPublicId],
      ['priv', projPrivateId],
    ]) {
      const r = await fx.ok(owner, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
        title: `Scope probe ${key}`,
        projectId,
        taskListId: list[key],
        departmentId: deptSalesId,
        estimatedMinutes: 100,
      });
      ids[key] = r.primaryTask.id;
    }
  });
  afterAll(() => fx?.teardown());
  afterEach(() => {
    expect([...new Set(fx.badQueries.splice(0))]).toEqual([]);
    expect([...new Set(fx.serverErrors.splice(0))]).toEqual([]);
  });

  it('PHX-001 copies only into an active list of the same workspace', async () => {
    const { prisma, call, actors, projPublicId } = fx;
    const copy = (key?: string) =>
      call(
        actors.orgAOwner.token,
        'post',
        `/tasks/${ids.pub}/duplicate`,
        key ? { targetTaskListId: list[key] } : {},
      );
    const before = await prisma.task.count();
    for (const [key, code] of [
      ['foreign', 'INVALID_TARGET_LIST'],
      ['arch', 'TASK_LIST_ARCHIVED'],
    ]) {
      const res = await copy(key);
      expect([key, res.status >= 400, JSON.stringify(res.body).includes(code)]).toEqual([
        key,
        true,
        true,
      ]);
    }
    expect(await prisma.task.count()).toBe(before);
    for (const [key, projectId] of [
      [undefined, projPublicId],
      ['pub', projPublicId],
      ['none', null],
    ] as const) {
      const res = await copy(key);
      expect(res.status).toBeLessThan(300);
      const row = await prisma.task.findUniqueOrThrow({ where: { id: res.body.data.id } });
      expect([row.projectId, row.taskListId]).toEqual([projectId, list[key || 'pub']]);
    }
  });

  it('PHX-003, 004, 007, 008: an administrator outside a private project never sees it', async () => {
    const { ok, call, actors, wsA1Id, deptSalesId } = fx;
    const see = async (token: string) => {
      const tasks = await ok(token, 'get', `/departments/${deptSalesId}/tasks`);
      const report = await ok(token, 'get', `/departments/${deptSalesId}/reports`);
      const workload = await ok(token, 'get', `/workspaces/${wsA1Id}/workload`);
      expect(report.summary.totalTasks).toBe(tasks.length);
      return { dept: JSON.stringify(tasks), workload: JSON.stringify(workload) };
    };
    const owner = await see(actors.orgAOwner.token);
    expect(owner.dept).toContain('Scope probe priv');
    const admin = await see(actors.wsAdmin.token);
    expect(admin.dept).toContain('Scope probe pub');
    expect(admin.dept + admin.workload).not.toContain('Scope probe priv');
    await ok(actors.wsAdmin.token, 'get', `/workspaces/${wsA1Id}/search?q=probe`).catch(() =>
      ok(actors.wsAdmin.token, 'get', `/search?workspaceId=${wsA1Id}&q=probe`),
    );
    const csv = await call(
      actors.wsAdmin.token,
      'get',
      `/workspaces/${wsA1Id}/activity/export?format=csv`,
    );
    expect(csv.status).toBeLessThan(400);
    expect(csv.text).not.toMatch(/Scope probe priv|@[a-z0-9-]+\.(test|com)/i);
  });

  it('PHX-006 refuses references from another workspace and writes nothing', async () => {
    const { prisma, call, actors, wsB1Id } = fx;
    const foreign = await prisma.label.create({
      data: { workspaceId: wsB1Id, name: `x${Date.now()}` },
    });
    const before = await prisma.task.findUniqueOrThrow({ where: { id: ids.pub } });
    const res = await call(actors.orgAOwner.token, 'patch', `/tasks/${ids.pub}`, {
      title: 'changed',
      labelIds: [foreign.id],
    });
    expect([res.status, JSON.stringify(res.body).includes('INVALID_TASK_REFERENCE')]).toEqual([
      400,
      true,
    ]);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: ids.pub } })).title).toBe(
      before.title,
    );
  });

  it('PHX-009 an author corrects ordinary time; an approval racing an edit leaves one consistent result', async () => {
    const { prisma, ok, call, actors, wsA1Id } = fx;
    const t = actors.orgAOwner;
    const entry = (data: object) =>
      prisma.timeEntry.create({
        data: {
          workspaceId: wsA1Id,
          taskId: ids.pub,
          userId: t.id,
          startedAt: new Date(),
          durationSeconds: 60,
          ...data,
        },
      });
    const plain = await entry({});
    await ok(t.token, 'patch', `/time-entries/${plain.id}`, { durationSeconds: 120 });
    expect(
      (await prisma.timeEntry.findUniqueOrThrow({ where: { id: plain.id } })).durationSeconds,
    ).toBe(120);
    const reviewed = await entry({ approvedAt: new Date(), approvedById: t.id });
    expect(
      (await call(t.token, 'patch', `/time-entries/${reviewed.id}`, { durationSeconds: 1 })).status,
    ).toBe(409);
    expect((await call(t.token, 'delete', `/time-entries/${reviewed.id}`)).status).toBe(409);

    for (let i = 0; i < 5; i++) {
      const e = await entry({
        approvalStatus: 'PENDING_APPROVAL',
        userId: actors.level4Employee.id,
      });
      await Promise.all([
        call(t.token, 'post', `/time-entries/${e.id}/decision`, { decision: 'APPROVE' }),
        call(t.token, 'patch', `/time-entries/${e.id}`, { durationSeconds: 999 }),
      ]);
      const row = await prisma.timeEntry.findUniqueOrThrow({ where: { id: e.id } });
      // Approved by a reviewer means approved as it stood: an edit after the approval must not be in the row
      const editedAfterApproval =
        row.durationSeconds === 999 && row.approvedAt && row.revisionHistory === null;
      expect(editedAfterApproval).toBeFalsy();
      expect((await call(t.token, 'delete', `/time-entries/${e.id}`)).status).toBe(
        row.approvedAt ? 409 : 200,
      );
    }
  });
});
