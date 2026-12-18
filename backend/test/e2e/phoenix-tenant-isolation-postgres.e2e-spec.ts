/**
 * Project Phoenix phase 02: tenant isolation, inherited privacy and hidden-data invariance over HTTP on a REAL
 * PostgreSQL database with synthetic records. Set TEST_DATABASE_URL to a throwaway *_test database (it is emptied).
 * Every refusal is paired with the allowed case, and refusals are checked for side effects.
 */
import * as request from 'supertest';
import {
  createHierarchyRbacFixture,
  FixtureActor,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(300000);

const HOUR = 3600;
const DAY = 86_400_000;

describe('Phoenix phase 02 tenant isolation (PostgreSQL, HTTP)', () => {
  let fx: HierarchyRbacFixture;
  let seq = 5000;
  let todo: string;
  let done: string;
  const list: Record<string, string> = {};
  /** Private root > child > grandchild > great-grandchild. Only the root names its project. */
  let tree: string[] = [];

  const mk = async (over: Record<string, any> = {}): Promise<string> => {
    const { assignees, ...data } = over;
    const n = ++seq;
    const row = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        taskListId: list.none,
        taskNumber: n,
        taskKey: `SYN-${n}`,
        title: `Synthetic ${n}`,
        statusId: todo,
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.orgAOwner.id,
        ...data,
      } as any,
    });
    for (const userId of assignees || [])
      await fx.prisma.taskAssignment.create({
        data: { workspaceId: row.workspaceId, taskId: row.id, userId, assignedBy: row.createdBy },
      });
    return row.id;
  };
  const log = (taskId: string, userId: string, seconds: number, over: object = {}) =>
    fx.prisma.timeEntry.create({
      data: {
        workspaceId: fx.wsA1Id,
        taskId,
        userId,
        startedAt: new Date(),
        endedAt: new Date(),
        durationSeconds: seconds,
        ...over,
      },
    });
  const counts = async () => {
    const p = fx.prisma;
    const [tasks, assignments, outbox, approvals, notifications, activity] = await Promise.all([
      p.task.count(),
      p.taskAssignment.count(),
      p.outboxEvent.count(),
      p.approvalRequest.count(),
      p.notification.count(),
      p.taskActivity.count(),
    ]);
    return { tasks, assignments, outbox, approvals, notifications, activity };
  };
  const service = async (file: string, name: string): Promise<any> =>
    fx.app.get((await import(`../../src/modules/${file}`))[name], { strict: false });
  const useRole = async (who: FixtureActor, configs: object[]) => {
    const { ok, prisma, wsA1Id, actors } = fx;
    const role = await ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/roles`, {
      name: `Synthetic role ${++seq}`,
      permissionConfigs: [{ key: 'workspace.read', granted: true, scope: 'ALL' }, ...configs],
    });
    const where = { workspaceId_userId: { workspaceId: wsA1Id, userId: who.id } };
    const before = await prisma.workspaceMembership.findUniqueOrThrow({ where });
    const authz = await service('rbac/services/authorization.service', 'AuthorizationService');
    await prisma.workspaceMembership.update({ where, data: { roleId: role.id } });
    authz.invalidatePermissionCache(wsA1Id);
    return async () => {
      await prisma.workspaceMembership.update({ where, data: { roleId: before.roleId } });
      authz.invalidatePermissionCache(wsA1Id);
    };
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    const { prisma, wsA1Id, wsB1Id, projPublicId, projPrivateId, projRestrictedId, actors } = fx;
    const status = async (category: string, name: string) =>
      (
        (await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category } })) ||
        (await prisma.taskStatus.create({
          data: {
            workspaceId: wsA1Id,
            name,
            category,
            color: '#64748b',
            sortOrder: 1,
            isDefault: category === 'NOT_STARTED',
          } as any,
        }))
      ).id;
    todo = await status('NOT_STARTED', 'Todo');
    done = await status('DONE', 'Done');
    for (const [key, workspaceId, projectId, state] of [
      ['pub', wsA1Id, projPublicId, 'ACTIVE'],
      ['priv', wsA1Id, projPrivateId, 'ACTIVE'],
      ['res', wsA1Id, projRestrictedId, 'ACTIVE'],
      ['none', wsA1Id, null, 'ACTIVE'],
      ['arch', wsA1Id, projPublicId, 'ARCHIVED'],
      ['foreign', wsB1Id, null, 'ACTIVE'],
    ] as const)
      list[key] = (
        await prisma.taskList.create({
          data: {
            workspaceId,
            projectId,
            name: `L-${key}`,
            status: state,
            createdBy: actors.orgAOwner.id,
          },
        })
      ).id;
    tree = [];
    for (let i = 0; i < 4; i++)
      tree.push(
        await mk({
          title: `Nested secret ${i}`,
          projectId: i === 0 ? projPrivateId : null,
          taskListId: i === 0 ? list.priv : list.none,
          parentTaskId: tree[i - 1] ?? null,
          createdBy: actors.level2Manager.id,
          ownerId: actors.level2Manager.id,
        }),
      );
  });
  afterAll(() => fx?.teardown());
  afterEach(() => {
    expect([...new Set(fx.badQueries.splice(0))]).toEqual([]);
    expect([...new Set(fx.serverErrors.splice(0))]).toEqual([]);
  });

  describe('PHX-001 destinations of copies and moves', () => {
    it('refuses a copy into a list the person may not use, and leaves no trace of it', async () => {
      const { call, actors, projPublicId } = fx;
      const source = await mk({
        projectId: projPublicId,
        taskListId: list.pub,
        assignees: [actors.level4Employee.id],
      });
      await mk({ projectId: projPublicId, taskListId: list.pub, parentTaskId: source });
      const before = await counts();
      for (const key of ['priv', 'foreign', 'arch']) {
        const res = await call(actors.wsAdmin.token, 'post', `/tasks/${source}/duplicate`, {
          targetTaskListId: list[key],
        });
        expect([key, res.status >= 400 && res.status < 500]).toEqual([key, true]);
      }
      expect(await counts()).toEqual(before);
      const ok = await call(actors.wsAdmin.token, 'post', `/tasks/${source}/duplicate`, {
        targetTaskListId: list.pub,
      });
      expect(ok.status).toBeLessThan(300);
      expect((await counts()).tasks).toBe(before.tasks + 2);
    });

    it('a list archived while the copy is being written stops the whole copy', async () => {
      const { prisma, call, actors, projPublicId, wsA1Id } = fx;
      const target = await prisma.taskList.create({
        data: { workspaceId: wsA1Id, projectId: projPublicId, name: 'Race', createdBy: actors.orgAOwner.id },
      });
      const source = await mk({ projectId: projPublicId, taskListId: list.pub });
      let copying: Promise<any> | undefined;
      const before = await counts();
      await prisma.$transaction(
        async (tx) => {
          await tx.taskList.update({ where: { id: target.id }, data: { status: 'ARCHIVED' } });
          copying = call(actors.orgAOwner.token, 'post', `/tasks/${source}/duplicate`, {
            targetTaskListId: target.id,
          });
          // Held until the copy is seen waiting on this row, not for a guessed time
          for (let i = 0; i < 100; i++) {
            const [{ n }] = await prisma.$queryRaw<Array<{ n: bigint }>>`
              SELECT count(*) AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%task_lists%'`;
            if (Number(n) > 0) return;
            await new Promise((r) => setTimeout(r, 50));
          }
          throw new Error('The copy never reached the destination lock');
        },
        { timeout: 15000 },
      );
      expect((await copying!).status).toBe(409);
      expect(await counts()).toEqual(before);
    });

    it('a move follows the same rules: no foreign, archived or mismatching destination', async () => {
      const { prisma, call, actors, projPublicId, projPrivateId, projRestrictedId, wsA1Id } = fx;
      const id = await mk({ projectId: projPublicId, taskListId: list.pub });
      const group = await prisma.projectTaskGroup.create({
        data: {
          workspaceId: wsA1Id,
          projectId: projRestrictedId,
          name: 'Other group',
          createdBy: actors.orgAOwner.id,
        } as any,
      });
      for (const body of [
        { detachFromProject: true, targetTaskListId: list.foreign },
        { targetTaskListId: list.arch },
        { targetProjectId: projPublicId, targetTaskListId: list.priv },
        { targetProjectId: projPublicId, targetTaskListId: list.pub, targetTaskGroupId: group.id },
      ]) {
        const res = await call(actors.orgAOwner.token, 'post', `/tasks/${id}/move`, body);
        expect([body, res.status >= 400 && res.status < 500]).toEqual([body, true]);
        const row = await prisma.task.findUniqueOrThrow({ where: { id } });
        expect([row.projectId, row.taskListId, row.taskGroupId]).toEqual([projPublicId, list.pub, null]);
      }
      const res = await call(actors.orgAOwner.token, 'post', `/tasks/${id}/move`, {
        targetProjectId: projPrivateId,
        targetTaskListId: list.priv,
      });
      expect(res.status).toBeLessThan(300);
    });

    it('moving a task takes its whole tree along', async () => {
      const { prisma, ok, actors, projPublicId, projPrivateId } = fx;
      const ids: string[] = [];
      for (let i = 0; i < 4; i++)
        ids.push(
          await mk({ projectId: projPublicId, taskListId: list.pub, parentTaskId: ids[i - 1] ?? null }),
        );
      await ok(actors.orgAOwner.token, 'post', `/tasks/${ids[0]}/move`, {
        targetProjectId: projPrivateId,
        targetTaskListId: list.priv,
      });
      const rows = await prisma.task.findMany({ where: { id: { in: ids } } });
      expect(rows.map((r) => [r.projectId, r.taskListId])).toEqual(
        ids.map(() => [projPrivateId, list.priv]),
      );
      expect((await fx.call(actors.wsAdmin.token, 'get', `/tasks/${ids[3]}`)).status).toBe(403);
    });

    it('a part of the tree that belongs to another private project stays private when its parent moves', async () => {
      const { prisma, ok, call, actors, projPublicId, projPrivateId, projRestrictedId } = fx;
      const root = await mk({ projectId: projRestrictedId, taskListId: list.res });
      const secret = await mk({ projectId: projPrivateId, taskListId: list.priv, parentTaskId: root });
      const below = await mk({ parentTaskId: secret });
      await ok(actors.orgAOwner.token, 'post', `/tasks/${root}/move`, {
        targetProjectId: projPublicId,
        targetTaskListId: list.pub,
      });
      expect((await prisma.task.findUniqueOrThrow({ where: { id: secret } })).projectId).toBe(projPrivateId);
      for (const id of [secret, below])
        expect((await call(actors.wsAdmin.token, 'get', `/tasks/${id}`)).status).toBe(403);
      expect((await call(actors.wsAdmin.token, 'get', `/tasks/${root}`)).status).toBe(200);
    });

    it('an edit form that still names the old list moves the task into the new project properly', async () => {
      const { prisma, ok, actors, projPublicId, projRestrictedId } = fx;
      const id = await mk({ projectId: projPublicId, taskListId: list.pub });
      await ok(actors.orgAOwner.token, 'patch', `/tasks/${id}`, {
        title: 'Moved by the form',
        projectId: projRestrictedId,
        taskListId: list.pub,
      });
      const row = await prisma.task.findUniqueOrThrow({ where: { id }, include: { taskList: true } });
      expect([row.projectId, row.taskList?.projectId]).toEqual([projRestrictedId, projRestrictedId]);
    });
  });

  describe('PHX-002 subtasks inherit the privacy of every task above them', () => {
    it('gives the same answer by task, comment, attachment and time entry, at every depth', async () => {
      const { prisma, call, actors, wsA1Id } = fx;
      const admin = actors.wsAdmin.token;
      const member = actors.level2Manager.token;
      for (const [depth, id] of tree.entries()) {
        const author = actors.level2Manager.id;
        const comment = await prisma.taskComment.create({
          data: { workspaceId: wsA1Id, taskId: id, authorId: author, content: 'secret words' },
        });
        const file = await prisma.taskAttachment.create({
          data: {
            workspaceId: wsA1Id,
            taskId: id,
            uploadedBy: author,
            storageKey: `synthetic/${id}`,
            originalFileName: `nested-secret-file-${depth}.txt`,
            mimeType: 'text/plain',
            sizeBytes: 3,
          },
        });
        const entry = await log(id, author, 60);
        const read = [
          `/tasks/${id}`,
          `/tasks/${id}/comments`,
          `/tasks/${id}/attachments`,
          `/tasks/${id}/time-entries`,
          `/tasks/${id}/dependencies`,
          `/tasks/${id}/relationships`,
          `/tasks/${id}/watchers`,
          `/tasks/${id}/custom-fields`,
          `/tasks/${id}/approval`,
        ];
        for (const route of read) {
          expect([depth, route, (await call(admin, 'get', route)).status]).toEqual([depth, route, 403]);
          expect([depth, route, (await call(member, 'get', route)).status]).toEqual([depth, route, 200]);
        }
        for (const route of [
          `/comments/${comment.id}`,
          `/attachments/${file.id}`,
          `/time-entries/${entry.id}`,
        ])
          expect([depth, route, (await call(admin, 'delete', route)).status]).toEqual([depth, route, 403]);
        // Following a task one cannot open would deliver its news
        expect([depth, (await call(admin, 'post', `/tasks/${id}/watchers`, {})).status]).toEqual([depth, 403]);
        expect(await prisma.taskWatcher.count({ where: { taskId: id } })).toBe(0);
        expect((await prisma.taskComment.findUniqueOrThrow({ where: { id: comment.id } })).deletedAt).toBeNull();
        expect((await prisma.taskAttachment.findUniqueOrThrow({ where: { id: file.id } })).deletedAt).toBeNull();
        expect((await prisma.timeEntry.findUniqueOrThrow({ where: { id: entry.id } })).deletedAt).toBeNull();
      }
    });

    it('keeps the tree out of task lists, searches, presets and time lists', async () => {
      const { ok, actors, wsA1Id } = fx;
      const look = async (token: string) =>
        JSON.stringify([
          await ok(token, 'post', '/tasks/query', { workspaceId: wsA1Id, includeSubtasks: true, limit: 200 }),
          await ok(token, 'get', `/search?workspaceId=${wsA1Id}&q=nested`),
          await ok(token, 'get', `/workspaces/${wsA1Id}/views/preset/PENDING_WORK`),
          await ok(token, 'get', `/workspaces/${wsA1Id}/time-entries`),
          await ok(token, 'get', `/workspaces/${wsA1Id}/activity`),
        ]);
      expect(await look(actors.wsAdmin.token)).not.toMatch(/nested.secret/i);
      const owner = await look(actors.orgAOwner.token);
      for (let i = 0; i < 4; i++) expect(owner).toContain(`Nested secret ${i}`);
    });

    it('a link from an open task does not name the hidden one', async () => {
      const { prisma, ok, actors, wsA1Id, projPublicId } = fx;
      const open = await mk({ projectId: projPublicId, taskListId: list.pub });
      for (const predecessorTaskId of [tree[0], tree[3]])
        await prisma.taskDependency.create({
          data: {
            workspaceId: wsA1Id,
            predecessorTaskId,
            successorTaskId: open,
            createdBy: actors.orgAOwner.id,
          },
        });
      for (const targetTaskId of [tree[0], tree[3]])
        await prisma.taskRelationship.create({
          data: {
            workspaceId: wsA1Id,
            sourceTaskId: open,
            targetTaskId,
            relationshipType: 'RELATED_TO',
            createdBy: actors.orgAOwner.id,
          },
        });
      const see = async (token: string) => ({
        text: JSON.stringify(await ok(token, 'get', `/tasks/${open}`)),
        dependencies: (await ok(token, 'get', `/tasks/${open}/dependencies`)).predecessors.length,
        relationships: (await ok(token, 'get', `/tasks/${open}/relationships`)).length,
      });
      const admin = await see(actors.wsAdmin.token);
      expect(admin.text).not.toContain('Nested secret');
      expect(admin).toMatchObject({ dependencies: 0, relationships: 0 });
      const owner = await see(actors.orgAOwner.token);
      expect(owner.text).toContain('Nested secret');
      expect(owner).toMatchObject({ dependencies: 2, relationships: 2 });
    });

    it('work outside every project keeps its own rule, and a broken chain opens nothing', async () => {
      const { prisma, call, actors } = fx;
      const root = await mk({ title: 'Workspace task' });
      const child = await mk({ parentTaskId: root });
      for (const id of [root, child])
        expect((await call(actors.wsAdmin.token, 'get', `/tasks/${id}`)).status).toBe(200);
      await prisma.task.update({ where: { id: root }, data: { parentTaskId: child } });
      expect((await call(actors.wsAdmin.token, 'get', `/tasks/${child}`)).status).toBe(403);
      await prisma.task.update({ where: { id: root }, data: { parentTaskId: null } });
    });
  });

  describe('PHX-003 and PHX-004 departments and workload', () => {
    it('three visible and two hidden tasks count as three everywhere', async () => {
      const { prisma, ok, actors, wsA1Id, deptOpsId, projPublicId, projPrivateId } = fx;
      const who = actors.level4Employee;
      await prisma.departmentMember.create({
        data: { departmentId: deptOpsId, userId: who.id, departmentRole: 'MEMBER', addedBy: who.id } as any,
      });
      const past = new Date(Date.now() - 3 * DAY);
      const at = (projectId: string | null, l: string, over = {}) =>
        mk({ projectId, taskListId: l, departmentId: deptOpsId, assignees: [who.id], ...over });
      await at(projPublicId, list.pub, { statusId: done, completedAt: new Date() });
      await at(projPublicId, list.pub, { dueDate: past });
      const moving = await at(null, list.none, { dueDate: past });
      await at(projPrivateId, list.priv, { dueDate: past, title: 'Hidden dept' });
      await at(projPrivateId, list.priv, { statusId: done, title: 'Hidden dept' });

      const see = async (token: string) => {
        const all = await ok(token, 'get', `/workspaces/${wsA1Id}/departments`);
        const rows = Array.isArray(all) ? all : all.data;
        const card = rows.find((d: any) => d.id === deptOpsId).taskStats;
        const one = await ok(token, 'get', `/departments/${deptOpsId}`);
        const tasks = await ok(token, 'get', `/departments/${deptOpsId}/tasks`);
        const report = (await ok(token, 'get', `/departments/${deptOpsId}/reports`)).summary;
        const people = await ok(token, 'get', `/departments/${deptOpsId}/members`);
        const analytics = await ok(token, 'get', `/departments/${deptOpsId}/analytics`);
        expect(one.taskStats).toEqual(card);
        expect(one._count.tasks).toBe(card.totalTasks);
        expect([tasks.length, report.totalTasks, analytics.totalTasks]).toEqual(
          Array(3).fill(card.totalTasks),
        );
        expect([report.overdueTasks, report.completionRate]).toEqual([
          card.overdueTasks,
          card.progressPercentage,
        ]);
        return {
          ...card,
          hidden: JSON.stringify(tasks).includes('Hidden dept'),
          active: people.find((m: any) => m.userId === who.id).activeTasks,
        };
      };
      const admin = await see(actors.wsAdmin.token);
      expect(admin).toMatchObject({
        totalTasks: 3,
        completedTasks: 1,
        pendingTasks: 2,
        overdueTasks: 2,
        progressPercentage: 33,
        hidden: false,
      });
      const owner = await see(actors.orgAOwner.token);
      expect(owner).toMatchObject({ totalTasks: 5, completedTasks: 2, overdueTasks: 3, hidden: true });
      expect(owner.active - admin.active).toBe(1);

      await ok(actors.orgAOwner.token, 'post', `/tasks/${moving}/move`, {
        targetProjectId: projPrivateId,
        targetTaskListId: list.priv,
        assigneeConflictResolution: 'KEEP',
      });
      expect(await see(actors.wsAdmin.token)).toMatchObject({ totalTasks: 2, overdueTasks: 1 });
    });

    it('120 visible and 300 hidden minutes are 120 for one reader and 420 for the other', async () => {
      const { ok, actors, wsA1Id, projPublicId, projPrivateId } = fx;
      const who = actors.customDenyUser.id;
      await mk({ projectId: projPublicId, taskListId: list.pub, estimatedMinutes: 120, assignees: [who] });
      const hidden = await mk({
        projectId: projPrivateId,
        taskListId: list.priv,
        estimatedMinutes: 300,
        assignees: [who],
      });
      const row = async (token: string, q = '') =>
        (await ok(token, 'get', `/workspaces/${wsA1Id}/workload${q}`)).members.find(
          (m: any) => m.userId === who,
        );
      const base = await row(actors.wsAdmin.token);
      const full = await row(actors.orgAOwner.token);
      expect([base.allocatedMinutes, full.allocatedMinutes]).toEqual([120, 420]);
      await fx.prisma.task.update({ where: { id: hidden }, data: { estimatedMinutes: 900 } });
      await log(hidden, who, 9 * HOUR);
      expect(await row(actors.wsAdmin.token)).toEqual(base);
      expect((await row(actors.orgAOwner.token)).allocatedMinutes).toBe(full.allocatedMinutes + 600);
      // A filter narrows; it never opens the project, and people without work stay listed
      const filtered = await row(actors.wsAdmin.token, `?projectId=${projPrivateId}`);
      expect([filtered.allocatedMinutes, filtered.taskCount]).toEqual([0, 0]);
    });
  });

  it('section 22: changing only hidden work changes nothing an outsider can see', async () => {
    const { prisma, ok, call, actors, wsA1Id, deptSalesId, projPublicId, projPrivateId } = fx;
    const who = actors.level4Employee.id;
    const visible = await mk({
      projectId: projPublicId,
      taskListId: list.pub,
      departmentId: deptSalesId,
      assignees: [who],
      title: 'Invariance open',
    });
    await log(visible, who, 2 * HOUR);
    await ok(actors.orgAOwner.token, 'post', `/projects/${projPublicId}/members`, {
      members: [{ userId: who, role: 'MEMBER' }],
    });
    const board = await ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/dashboards`, {
      name: 'Synthetic board',
      visibility: 'WORKSPACE',
    });
    for (const widgetType of ['KPI_CARD', 'TASK_LIST', 'BAR_CHART'])
      await ok(actors.orgAOwner.token, 'post', `/dashboards/${board.id}/widgets`, {
        widgetType,
        title: widgetType,
      });

    const volatile = /^(computedAt|durationMs|generatedAt|refreshedAt|startDate|endDate|cacheHit|runId|lastActiveAt|updatedAt|dayStartUtc|dayEndUtc|now|asOf|timeframe|lastSeenAt|storageUsageBytes|storageUsageMb|serverTime|timestamp)$/;
    const stable = (v: any) => JSON.stringify(v, (k, x) => (volatile.test(k) ? undefined : x));
    const surfaces: Array<[string, 'get' | 'post', string, object?]> = [
      ['task list', 'post', '/tasks/query', { workspaceId: wsA1Id, includeSubtasks: true, limit: 200 }],
      ['departments', 'get', `/workspaces/${wsA1Id}/departments`],
      ['department', 'get', `/departments/${deptSalesId}`],
      ['department members', 'get', `/departments/${deptSalesId}/members`],
      ['department tasks', 'get', `/departments/${deptSalesId}/tasks`],
      ['department report', 'get', `/departments/${deptSalesId}/reports`],
      ['department analytics', 'get', `/departments/${deptSalesId}/analytics`],
      ['workspace insights', 'get', `/workspaces/${wsA1Id}/analytics/insights`],
      ['workload', 'get', `/workspaces/${wsA1Id}/workload`],
      ['project workload', 'get', `/projects/${projPublicId}/workload`],
      ['project overview', 'get', `/projects/${projPublicId}/overview`],
      ['project report', 'get', `/projects/${projPublicId}/reports`],
      ['workspace overview', 'get', `/workspaces/${wsA1Id}/overview`],
      ['dashboard', 'get', `/workspaces/${wsA1Id}/dashboards/overview?fresh=1`],
      ['dashboard filters', 'get', `/workspaces/${wsA1Id}/dashboards/filters/options`],
      ['action centre', 'get', `/workspaces/${wsA1Id}/dashboards/action-center`],
      ['dashboard summary', 'get', `/workspaces/${wsA1Id}/dashboard-summary`],
      ['custom board', 'post', `/dashboards/${board.id}/query`],
      ['overdue preset', 'get', `/workspaces/${wsA1Id}/views/preset/OVERDUE`],
      ['search', 'get', `/search?workspaceId=${wsA1Id}&q=invariance`],
      ['time entries', 'get', `/workspaces/${wsA1Id}/time-entries`],
      ['activity', 'get', `/workspaces/${wsA1Id}/activity`],
      ['activity counts', 'get', `/workspaces/${wsA1Id}/activity/counts`],
      ['activity export', 'get', `/workspaces/${wsA1Id}/activity/export?format=csv`],
      ['task report', 'get', `/workspaces/${wsA1Id}/reports/tasks`],
      ['department report centre', 'get', `/workspaces/${wsA1Id}/reports/departments`],
      ['employee report', 'get', `/workspaces/${wsA1Id}/reports/employees`],
      ['project report centre', 'get', `/workspaces/${wsA1Id}/reports/projects`],
      ['time report', 'get', `/workspaces/${wsA1Id}/reports/time-logs`],
      ['report filters', 'get', `/workspaces/${wsA1Id}/reports/metadata`],
    ];
    const see = async (token: string) => {
      const out: Record<string, string> = {};
      for (const [name, method, route, body] of surfaces) {
        const res = await call(token, method, route, body);
        // A refusal carries only a request id that differs every time
        out[name] = res.status < 300 ? `${res.status} ${stable(res.body?.data ?? res.text)}` : `${res.status}`;
      }
      return out;
    };
    const outsiders = { admin: actors.wsAdmin, head: actors.level1Vp };
    const before: Record<string, Record<string, string>> = {};
    for (const [k, a] of Object.entries(outsiders)) before[k] = await see(a.token);
    const owner = await see(actors.orgAOwner.token);
    const answered = Object.entries(before.admin).filter(([, v]) => !v.startsWith('200'));
    expect(answered).toEqual([]);

    const same = async (step: string) => {
      for (const [k, a] of Object.entries(outsiders)) {
        const now = await see(a.token);
        // The first differing characters, so that a failure says what leaked
        const changed = Object.keys(now)
          .filter((name) => now[name] !== before[k][name])
          .map((name) => {
            const [a, b] = [before[k][name], now[name]];
            let i = 0;
            while (a[i] === b[i] && i < a.length) i++;
            return `${name}: ${a.slice(Math.max(0, i - 80), i + 60)} => ${b.slice(Math.max(0, i - 80), i + 60)}`;
          });
        expect([step, k, changed]).toEqual([step, k, []]);
      }
    };
    const hidden = await mk({
      projectId: projPrivateId,
      taskListId: list.priv,
      departmentId: deptSalesId,
      assignees: [who],
      priority: 'URGENT',
      estimatedMinutes: 300,
      title: 'Invariance hidden',
    });
    const nested = await mk({
      parentTaskId: await mk({ parentTaskId: hidden, departmentId: deptSalesId, assignees: [who] }),
      departmentId: deptSalesId,
      assignees: [who],
      title: 'Invariance hidden nested',
    });
    await prisma.taskActivity.create({
      data: {
        workspaceId: wsA1Id,
        taskId: nested,
        actorId: actors.level2Manager.id,
        activityType: 'task.title.updated',
        newValue: 'Invariance hidden nested',
      },
    });
    await same('hidden task created');
    const changedForOwner = await see(actors.orgAOwner.token);
    for (const name of ['task list', 'departments', 'workload', 'project workload', 'workspace overview', 'search'])
      expect([name, changedForOwner[name] !== owner[name]]).toEqual([name, true]);

    await log(hidden, who, 5 * HOUR);
    await log(nested, who, HOUR);
    await same('hidden time logged');
    await prisma.task.updateMany({
      where: { id: { in: [hidden, nested] } },
      data: { dueDate: new Date(Date.now() - 2 * DAY) },
    });
    await same('hidden task overdue');
    await prisma.task.updateMany({
      where: { id: { in: [hidden, nested] } },
      data: { statusId: done, completedAt: new Date() },
    });
    await same('hidden task completed');
  });

  it('section 20: a kept dashboard is not shown after access to a project was taken away', async () => {
    const { prisma, ok, actors, wsA1Id, projPrivateId } = fx;
    const who = actors.wsAdmin;
    const link = await prisma.projectMember.create({
      data: { workspaceId: wsA1Id, projectId: projPrivateId, userId: who.id, role: 'MEMBER', addedBy: actors.orgAOwner.id },
    });
    await mk({ projectId: projPrivateId, taskListId: list.priv, title: 'Cached secret', dueDate: new Date(Date.now() - DAY), priority: 'URGENT' });
    const look = async () => JSON.stringify(await ok(who.token, 'get', `/workspaces/${wsA1Id}/dashboards/overview`));
    expect(await look()).toContain('Executive Private Vault');
    await prisma.projectMember.delete({ where: { id: link.id } });
    expect(await look()).not.toMatch(/Executive Private Vault|Cached secret/);
  });

  describe('PHX-005 employee documents', () => {
    const upload = (token: string, route: string, fields: Record<string, string> = {}) => {
      fx.limiter.memoryStore.clear();
      let r = request(fx.app.getHttpServer())
        .post(`/api/v1${route}`)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', Buffer.from('synthetic'), { filename: 'doc.pdf', contentType: 'application/pdf' });
      for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
      return r;
    };
    const storage = () =>
      service('integrations/platform-storage.service', 'PlatformStorageService');

    it('checks the employee before anything is stored, by every route', async () => {
      const { prisma, call, actors, wsA1Id } = fx;
      const s = await storage();
      const put = jest.spyOn(s, 'uploadFile');
      const del = jest.spyOn(s, 'deleteObject');
      const base = `/workspaces/${wsA1Id}/employees`;
      const target = actors.level1Vp.employeeId!;
      const okDoc = await upload(actors.wsAdmin.token, `${base}/${target}/documents`);
      expect(okDoc.status).toBe(201);
      const docId = okDoc.body.data.id;
      put.mockClear();

      // May see everybody, may manage only their own team
      const restore = await useRole(actors.multiWsUser, [
        { key: 'employees.view', granted: true, scope: 'ALL' },
        { key: 'employees.manage', granted: true, scope: 'TEAM' },
      ]);
      const hr = actors.multiWsUser.token;
      expect((await upload(hr, `${base}/${target}/documents`)).status).toBe(403);
      expect((await call(hr, 'delete', `${base}/${target}/documents/${docId}`)).status).toBe(403);
      await restore();

      // The general upload route is not a way around it, for anybody
      for (const who of [actors.level4Employee, actors.wsAdmin]) {
        const res = await upload(who.token, `/workspaces/${wsA1Id}/files/upload`, {
          entityType: 'EMPLOYEE_DOCUMENT',
          entityId: target,
        });
        expect(res.status).toBe(403);
      }
      expect((await call(actors.level4Employee.token, 'delete', `/files/assets/${docId}`)).status).toBe(403);
      // Another employee's document, and another workspace's
      const other = actors.level3Lead.employeeId!;
      expect(
        (await call(actors.wsAdmin.token, 'delete', `${base}/${other}/documents/${docId}`)).status,
      ).toBe(404);
      expect(
        (await call(actors.orgBOwner.token, 'delete', `/workspaces/${fx.wsB1Id}/employees/${target}/documents/${docId}`))
          .status,
      ).toBeGreaterThanOrEqual(403);
      expect(put).not.toHaveBeenCalled();
      expect(del).not.toHaveBeenCalled();
      expect((await prisma.storedFileAsset.findUniqueOrThrow({ where: { id: docId } })).deletedAt).toBeNull();

      expect((await call(actors.wsAdmin.token, 'delete', `${base}/${target}/documents/${docId}`)).status).toBe(200);
      const general = await upload(actors.level4Employee.token, `/workspaces/${wsA1Id}/files/upload`);
      expect(general.status).toBe(201);
      jest.restoreAllMocks();
    });

    it('a new version that cannot be recorded leaves the valid file in place and no stray object', async () => {
      const { prisma, actors, wsA1Id } = fx;
      const docs = await service('hrms/services/hrms-documents.service', 'HrmsDocumentsService');
      jest.spyOn((docs as any).access, 'assertAccess').mockResolvedValue({
        scope: 'ALL',
        roleKey: 'OWNER',
        isOwner: true,
      } as never);
      const file = (body: string) => ({
        originalname: 'contract.pdf',
        mimetype: 'application/pdf',
        size: body.length,
        buffer: Buffer.from(body),
      });
      const owner = actors.orgAOwner.id;
      const doc = await docs.uploadDocument(
        owner,
        wsA1Id,
        actors.level4Employee.employeeId!,
        { title: 'Synthetic contract', category: 'CONTRACT' },
        file('one'),
      );
      const live = () =>
        prisma.storedFileAsset.findMany({
          where: { entityType: 'HRMS_DOCUMENT', deletedAt: null },
          select: { id: true },
        });
      const before = await live();
      const real = (docs as any).prisma.$transaction;
      (docs as any).prisma.$transaction = async () => {
        throw new Error('synthetic database failure');
      };
      await expect(docs.uploadNewVersion(owner, wsA1Id, doc.id, file('two'))).rejects.toThrow('synthetic');
      (docs as any).prisma.$transaction = real;
      expect(await live()).toEqual(before);
      const row = await prisma.hrmsEmployeeDocument.findUniqueOrThrow({ where: { id: doc.id } });
      expect([row.currentVersion, row.currentAssetId]).toEqual([1, before[0].id]);
      expect((await docs.uploadNewVersion(owner, wsA1Id, doc.id, file('two'))).currentVersion).toBe(2);
      jest.restoreAllMocks();
    });
  });

  it('PHX-006 references are checked on every route that writes them, and a refusal changes nothing', async () => {
    const { prisma, call, ok, actors, wsA1Id, wsB1Id, projPublicId, projPrivateId } = fx;
    const t = actors.orgAOwner.token;
    const id = await mk({ projectId: projPublicId, taskListId: list.pub });
    const label = (workspaceId: string) =>
      prisma.label.create({ data: { workspaceId, name: `lab-${++seq}` } });
    const [mine, foreign] = [await label(wsA1Id), await label(wsB1Id)];
    const friend = actors.level4Employee.id;
    const stranger = actors.orgBOwner.id;
    await ok(t, 'put', `/tasks/${id}/labels`, { labelIds: [mine.id] });
    await ok(t, 'put', `/tasks/${id}/watchers`, { userIds: [friend] });
    const milestone = await prisma.milestone.create({
      data: {
        workspaceId: wsA1Id,
        projectId: projPrivateId,
        title: 'Other project',
        targetDate: new Date(),
        createdBy: actors.orgAOwner.id,
      },
    });
    const workflow = await prisma.approvalWorkflow.create({
      data: { workspaceId: wsB1Id, name: 'Foreign', stages: '[]' },
    });
    const state = async () => ({
      ...(await counts()),
      task: await prisma.task.findUniqueOrThrow({ where: { id } }),
      labels: (await prisma.taskLabel.findMany({ where: { taskId: id } })).map((l) => l.labelId),
      watchers: (await prisma.taskWatcher.findMany({ where: { taskId: id } })).map((w) => w.userId),
    });
    const before = await state();
    const attempts: Array<['put' | 'patch' | 'post', string, object]> = [
      ['put', `/tasks/${id}/labels`, { labelIds: [mine.id, foreign.id] }],
      ['put', `/tasks/${id}/watchers`, { userIds: [friend, stranger] }],
      ['post', `/tasks/${id}/watchers`, { userId: stranger }],
      ['patch', `/tasks/${id}`, { title: 'x', watcherIds: [friend, stranger] }],
      ['patch', `/tasks/${id}`, { title: 'x', milestoneId: milestone.id }],
      ['patch', `/tasks/${id}`, { title: 'x', approvalWorkflowId: workflow.id }],
      ['patch', `/tasks/${id}`, { title: 'x', ownerId: stranger }],
      ['post', `/tasks/${id}/subtasks`, { title: 'x', ownerId: stranger }],
      ['post', `/tasks/${id}/reparent`, { parentTaskId: '00000000-0000-4000-8000-000000000000' }],
      ['post', `/workspaces/${wsA1Id}/task-templates`, { name: 'x', scopeType: 'PROJECT', projectId: wsB1Id, templateData: {} }],
    ];
    for (const [method, route, body] of attempts) {
      const res = await call(t, method, route, body);
      expect([route, body, res.status >= 400 && res.status < 500]).toEqual([route, body, true]);
    }
    expect(await state()).toEqual(before);
    // Repeats count once, an empty list clears, a field left out stays
    await ok(t, 'patch', `/tasks/${id}`, { labelIds: [mine.id, mine.id] });
    expect((await state()).labels).toEqual([mine.id]);
    await ok(t, 'patch', `/tasks/${id}`, { title: 'Kept' });
    expect((await state()).watchers).toEqual([friend]);
    await ok(t, 'patch', `/tasks/${id}`, { labelIds: [], watcherIds: [] });
    expect([(await state()).labels, (await state()).watchers]).toEqual([[], []]);
  });

  it('PHX-007 search returns what the person could open, and forgets what they lost', async () => {
    const { prisma, ok, actors, wsA1Id, projPublicId, projRestrictedId } = fx;
    const who = actors.privateCreator;
    const own = await mk({ title: 'Findme mine', createdBy: who.id, ownerId: who.id });
    await mk({ title: 'Findme restricted', projectId: projRestrictedId, taskListId: list.res });
    await prisma.taskList.create({
      data: { workspaceId: wsA1Id, name: 'Findme list of the owner', createdBy: actors.orgAOwner.id },
    });
    await prisma.projectAttachment.create({
      data: {
        workspaceId: wsA1Id,
        projectId: projRestrictedId,
        uploadedBy: actors.orgAOwner.id,
        storageKey: 'synthetic/find',
        originalFileName: 'findme-internal.txt',
        mimeType: 'text/plain',
        sizeBytes: 1,
      } as any,
    });
    const find = (a: FixtureActor) =>
      ok(a.token, 'get', `/search?workspaceId=${wsA1Id}&q=findme`).then((r) => ({
        tasks: r.tasks.map((t: any) => t.title).sort(),
        lists: r.taskLists.length,
        files: r.files.length,
      }));
    expect((await find(actors.orgAOwner)).tasks).toEqual(['Findme mine', 'Findme restricted']);
    expect(await find(who)).toEqual({ tasks: ['Findme mine'], lists: 0, files: 0 });
    const link = await prisma.projectMember.create({
      data: { workspaceId: wsA1Id, projectId: projRestrictedId, userId: who.id, role: 'MEMBER', addedBy: actors.orgAOwner.id } as any,
    });
    const restore = await useRole(who, [
      { key: 'task.read', granted: true, scope: 'ALL' },
      { key: 'project.read', granted: true, scope: 'ALL' },
    ]);
    expect((await find(who)).tasks).toEqual(['Findme mine', 'Findme restricted']);
    await prisma.projectMember.delete({ where: { id: link.id } });
    expect(await find(who)).toMatchObject({ tasks: ['Findme mine'], files: 0 });
    await restore();
    expect(own && projPublicId).toBeTruthy();
    const outsider = await fx.call(actors.orgBOwner.token, 'get', `/search?workspaceId=${wsA1Id}&q=findme`);
    expect(outsider.status).toBe(403);
  });

  it('PHX-008 reading the activity feed is not the right to download it; cells stay text', async () => {
    const { prisma, call, ok, actors, wsA1Id, projPublicId } = fx;
    const route = `/workspaces/${wsA1Id}/activity/export?format=csv`;
    const nasty = '=HYPERLINK("http://example.invalid"),\n"quoted", ünïcode';
    const id = await mk({ projectId: projPublicId, taskListId: list.pub, title: nasty });
    await prisma.taskActivity.create({
      data: { workspaceId: wsA1Id, taskId: id, actorId: actors.orgAOwner.id, activityType: 'task.title.updated', newValue: '  +1+1' },
    });
    const restore = await useRole(actors.multiWsUser, [
      { key: 'activity.view', granted: true, scope: 'ALL' },
      { key: 'task.read', granted: true, scope: 'ALL' },
      { key: 'project.read', granted: true, scope: 'ALL' },
    ]);
    await ok(actors.multiWsUser.token, 'get', `/workspaces/${wsA1Id}/activity`);
    for (const format of ['csv', 'json']) {
      const denied = await call(actors.multiWsUser.token, 'get', route.replace('csv', format));
      expect([format, denied.status, /Synthetic|HYPERLINK/.test(denied.text)]).toEqual([format, 403, false]);
    }
    await restore();
    const res = await call(actors.wsAdmin.token, 'get', route);
    expect(res.status).toBe(200);
    const rows: string[][] = [[]];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < res.text.length; i++) {
      const c = res.text[i];
      if (quoted && c === '"' && res.text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = !quoted;
      else if (!quoted && c === ',') rows[rows.length - 1].push(cell), (cell = '');
      else if (!quoted && c === '\r') continue;
      else if (!quoted && c === '\n') rows[rows.length - 1].push(cell), (cell = ''), rows.push([]);
      else cell += c;
    }
    rows[rows.length - 1].push(cell);
    expect(new Set(rows.map((r) => r.length))).toEqual(new Set([rows[0].length]));
    const title = rows[0].indexOf('Task Title');
    const value = rows[0].indexOf('New Value');
    expect(rows.find((r) => r[title].includes('HYPERLINK'))![title]).toBe(`'${nasty}`);
    expect(rows.some((r) => r[value] === `'  +1+1`)).toBe(true);
    expect(rows.slice(1).every((r) => r[rows[0].indexOf('Actor Phone/Email')] === '')).toBe(true);
  });

  it('PHX-009 colleagues on one task see only the time they may see, and the totals agree', async () => {
    const { ok, actors, wsA1Id, projPublicId } = fx;
    const [a, b] = [actors.level4Employee, actors.level3Lead];
    const id = await mk({ projectId: projPublicId, taskListId: list.pub, assignees: [a.id, b.id] });
    await log(id, a.id, 100);
    await log(id, b.id, 1000);
    const total = async (token: string) => {
      const one = await ok(token, 'get', `/tasks/${id}/time-entries`);
      const all = (await ok(token, 'get', `/workspaces/${wsA1Id}/time-entries`)).filter((e: any) => e.taskId === id);
      const sum = (rows: any[]) => rows.reduce((s, e) => s + e.durationSeconds, 0);
      expect(sum(all)).toBe(sum(one));
      return sum(one);
    };
    expect(await total(a.token)).toBe(100);
    expect(await total(actors.orgAOwner.token)).toBe(1100);
  });

  it('PHX-010 a personal template belongs to its author; project templates follow their project', async () => {
    const { prisma, ok, call, actors, wsA1Id, projPrivateId } = fx;
    const route = `/workspaces/${wsA1Id}/task-templates`;
    const make = (a: FixtureActor, scopeType: string, projectId?: string) =>
      ok(a.token, 'post', route, { name: `T ${scopeType}`, scopeType, projectId, templateData: { title: 'x' } });
    const personal = await make(actors.wsAdmin, 'PERSONAL');
    const shared = await make(actors.wsAdmin, 'WORKSPACE');
    const secret = await make(actors.level2Manager, 'PROJECT', projPrivateId);
    const names = async (a: FixtureActor) => (await ok(a.token, 'get', route)).map((t: any) => t.id);
    expect(await names(actors.orgAOwner)).toEqual(expect.arrayContaining([shared.id, secret.id]));
    expect(await names(actors.orgAOwner)).not.toContain(personal.id);
    expect(await names(actors.wsAdmin)).not.toContain(secret.id);
    expect((await call(actors.orgAOwner.token, 'delete', `/task-templates/${personal.id}`)).status).toBe(403);
    expect((await call(actors.wsAdmin.token, 'delete', `/task-templates/${secret.id}`)).status).toBe(403);
    const tasks = await prisma.task.count({ where: { deletedAt: null } });
    for (const [a, id] of [
      [actors.wsAdmin, personal.id],
      [actors.orgAOwner, shared.id],
      [actors.wsAdmin, personal.id],
    ] as const)
      expect((await call(a.token, 'delete', `/task-templates/${id}`)).status).toBeLessThan(300);
    expect(await prisma.task.count({ where: { deletedAt: null } })).toBe(tasks);
  });

  describe('PHX-011 map allowances', () => {
    const DAY_KEY = () => new Date().toISOString().slice(0, 10);
    let WEEK_KEY: () => string;
    const used = async (workspaceId?: string) =>
      (workspaceId
        ? await fx.prisma.locationWorkspaceProviderUsage.findFirst({ where: { workspaceId, period: WEEK_KEY(), kind: 'PLACES_AUTOCOMPLETE' } })
        : await fx.prisma.locationProviderUsage.findFirst({ where: { day: DAY_KEY(), kind: 'PLACES_AUTOCOMPLETE' } })
      )?.calls ?? 0;
    let google: any;
    let provider: jest.SpyInstance;
    let platform: any;
    const search = (workspaceId: string) =>
      google.autocomplete('synthetic', workspaceId, { input: 'Marina' }).then(
        () => 'OK',
        (e: any) => e?.response?.code ?? String(e),
      );

    beforeAll(async () => {
      WEEK_KEY = (await import('../../src/modules/location-intelligence/services/location-quota.service')).usageWeek;
      google = await service('location-intelligence/services/location-google.service', 'LocationGoogleService');
      platform = { googlePlacesDailyLimit: 100, googlePlacesWorkspaceWeeklyLimit: 3 };
      jest.spyOn(google.access, 'platformConfig').mockImplementation(async () => platform);
      jest.spyOn(google, 'assertPlaces').mockResolvedValue(undefined);
      jest.spyOn(google, 'serverKey').mockResolvedValue('synthetic-key');
      // The provider answers slowly enough for parallel requests to overlap. No real request is ever made.
      provider = jest.spyOn(global, 'fetch').mockImplementation(
        (async () => {
          await new Promise((r) => setTimeout(r, 20));
          return { ok: true, status: 200, json: async () => ({ suggestions: [] }) };
        }) as any,
      );
    });
    afterAll(() => jest.restoreAllMocks());

    it('one workspace at its limit leaves the other its own, and parallel requests cannot pass the last place', async () => {
      const { wsA1Id, wsB1Id } = fx;
      const results = await Promise.all(Array.from({ length: 12 }, () => search(wsA1Id)));
      expect(results.filter((r) => r === 'OK')).toHaveLength(3);
      expect(new Set(results)).toEqual(new Set(['OK', 'GOOGLE_WORKSPACE_WEEKLY_LIMIT']));
      expect(provider).toHaveBeenCalledTimes(3);
      expect([await used(wsA1Id), await used()]).toEqual([3, 3]);
      expect(await search(wsB1Id)).toBe('OK');
      expect([await used(wsA1Id), await used(wsB1Id), await used()]).toEqual([3, 1, 4]);
    });

    it('the platform limit still holds for everybody, and a refusal gives the workspace its call back', async () => {
      const { wsA1Id, wsB1Id } = fx;
      provider.mockClear();
      platform = { googlePlacesDailyLimit: 5, googlePlacesWorkspaceWeeklyLimit: 5 };
      const results = await Promise.all([wsA1Id, wsB1Id, wsA1Id, wsB1Id].map(search));
      expect(results.filter((r) => r === 'OK')).toHaveLength(1);
      expect(results.filter((r) => r === 'GOOGLE_DAILY_LIMIT')).toHaveLength(3);
      expect(provider).toHaveBeenCalledTimes(1);
      expect([(await used(wsA1Id)) + (await used(wsB1Id)), await used()]).toEqual([5, 5]);
    });

    it('a workspace allowance lasts the week: a new day does not refill it, a new week does', async () => {
      const { prisma, wsA1Id } = fx;
      platform = { googlePlacesDailyLimit: 100, googlePlacesWorkspaceWeeklyLimit: (await used(wsA1Id)) + 1 };
      expect(await search(wsA1Id)).toBe('OK');
      expect(await search(wsA1Id)).toBe('GOOGLE_WORKSPACE_WEEKLY_LIMIT');
      // The platform's day starts over; the workspace's week does not
      await prisma.locationProviderUsage.updateMany({ where: { day: DAY_KEY() }, data: { day: '2020-01-01' } });
      expect(await search(wsA1Id)).toBe('GOOGLE_WORKSPACE_WEEKLY_LIMIT');
      await prisma.locationWorkspaceProviderUsage.updateMany({ where: { workspaceId: wsA1Id }, data: { period: '2020-01-06' } });
      expect(await search(wsA1Id)).toBe('OK');
    });

    it('a failed call stays counted, and without counters no call is made', async () => {
      const { prisma, wsA1Id } = fx;
      platform = { googlePlacesDailyLimit: 100, googlePlacesWorkspaceWeeklyLimit: 100 };
      const before = await used(wsA1Id);
      provider.mockImplementationOnce((async () => ({ ok: false, status: 500, json: async () => ({}) })) as any);
      expect(await search(wsA1Id)).toBe('GOOGLE_PLACES_FAILED');
      const row = await prisma.locationWorkspaceProviderUsage.findFirstOrThrow({ where: { workspaceId: wsA1Id, period: WEEK_KEY() } });
      expect([row.calls, row.failures]).toEqual([before + 1, 1]);

      provider.mockClear();
      const down = jest.spyOn(google.quota.prisma, '$transaction').mockRejectedValue(new Error('counters unavailable'));
      expect(await search(wsA1Id)).toBe('GOOGLE_USAGE_UNAVAILABLE');
      down.mockRestore();
      expect(provider).not.toHaveBeenCalled();
    });
  });

  describe('PHX-039 shared reports', () => {
    const create = (over: object = {}) =>
      fx.ok(fx.actors.wsAdmin.token, 'post', `/workspaces/${fx.wsA1Id}/reports`, {
        name: 'Synthetic report',
        category: 'TASK',
        reportType: 'TASK',
        queryConfig: { datePreset: 'THIS_MONTH' },
        visibility: 'PRIVATE',
        ...over,
      });

    it('a link opens the report while it is shared, and neither it nor an older file opens it afterwards', async () => {
      const { ok, call, actors, wsA1Id } = fx;
      const base = `/workspaces/${wsA1Id}/reports`;
      const author = actors.wsAdmin.token;
      const reader = actors.orgAOwner;
      const report = await create();
      const on = () =>
        ok(author, 'post', `${base}/${report.id}/share`, {
          generateShareLink: true,
          sharedWithUserIds: [reader.id],
        });
      const first = (await on()).shareToken;
      const open = (token: string) => call(reader.token, 'get', `${base}/shared/${token}`);
      const opened = await open(first);
      expect([opened.status, opened.headers['cache-control']]).toEqual([200, 'private, no-store']);
      const file = await ok(reader.token, 'post', `${base}/${report.id}/export`, { format: 'CSV' });
      const download = () =>
        call(reader.token, 'get', `${base}/${report.id}/exports/${file.downloadToken}/download`);
      expect((await download()).status).toBe(200);

      await ok(author, 'patch', `${base}/${report.id}`, { visibility: 'PRIVATE' });
      const shut = await open(first);
      const unknown = await open('0'.repeat(32));
      expect([shut.status, shut.body.error?.code]).toEqual([404, unknown.body.error?.code]);
      expect((await download()).status).toBe(404);
      expect((await call(author, 'get', `${base}/${report.id}`)).status).toBe(200);

      // Sharing again makes a new link: the old address stays closed
      const second = (await on()).shareToken;
      expect(second).not.toBe(first);
      expect([(await open(first)).status, (await open(second)).status]).toEqual([404, 200]);
      await ok(author, 'post', `${base}/${report.id}/share`, { generateShareLink: false });
      expect((await open(second)).status).toBe(404);
    });

    it('a link without named recipients works for people who may read reports, and for nobody outside', async () => {
      const { ok, call, actors, wsA1Id, wsB1Id } = fx;
      const report = await create();
      const { shareToken } = await ok(
        actors.wsAdmin.token,
        'post',
        `/workspaces/${wsA1Id}/reports/${report.id}/share`,
        { generateShareLink: true },
      );
      const open = (a: FixtureActor, ws = wsA1Id) =>
        call(a.token, 'get', `/workspaces/${ws}/reports/shared/${shareToken}`).then((r) => r.status);
      expect(await open(actors.orgAOwner)).toBe(200);
      expect(await open(actors.orgBOwner)).toBe(403);
      expect(await open(actors.orgBOwner, wsB1Id)).toBe(404);
    });
  });
});
