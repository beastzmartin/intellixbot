import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { AutomationRuntimeService } from '../../src/modules/automations/runtime/automation-runtime.service';
import { AutomationStudioService } from '../../src/modules/automations/runtime/automation-studio.service';
import { AUTOMATION_CLOCK, Clock } from '../../src/modules/automations/runtime/runtime.types';
import { DomainPackService } from '../../src/modules/automations/domain/domain-pack.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { MeteringService } from '../../src/modules/saas/core/metering.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { ApprovalEngineService } from '../../src/modules/approvals/services/approval-engine.service';
import { GeofenceService } from '../../src/modules/location-intelligence/services/geofence.service';

/**
 * Automation Studio Part 5 on PostgreSQL 16: real domain producers (HTTP project and department writes, the task
 * service, the approval engine, the geofence service, the metering service and the overdue sweep) drive Studio rules
 * through the registry and two workers. Every module checks the intended effect, a denied or revoked principal, a
 * second workspace and duplicate delivery. Own *_test database; the fixture truncates it.
 *
 * TEST_DATABASE_URL=<…/task_management_domainpack_test> npx jest --config ./test/jest-e2e.json \
 *   test/e2e/automation-domain-pack-postgres.e2e-spec.ts
 */
jest.setTimeout(240000);

describe('Automation Studio Part 5 — cross-module triggers and actions (PostgreSQL)', () => {
  let fx: HierarchyRbacFixture;
  let runtime: AutomationRuntimeService;
  let studio: AutomationStudioService;
  let pack: DomainPackService;
  let outbox: OutboxService;
  let clock: Clock;
  let nowMs = Date.now();
  let ws: string;
  let owner: string;
  let listId: string;
  let todoId: string;
  let seq = 9000;
  let startBalance = 0;
  let startLedger = 0;

  const node = (
    id: string,
    key: string,
    config: Record<string, unknown> = {},
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    kind: key.includes('.trigger.')
      ? 'TRIGGER'
      : key.includes('.condition.')
        ? 'CONDITION'
        : 'ACTION',
    capability: { key, version: 1 },
    config,
    ...extra,
  });
  const edge = (from: string, to: string, port = 'next') => ({
    id: `${from}-${to}-${port}`,
    from,
    to,
    port,
  });
  const def = (nodes: unknown[], edges: unknown[]) => ({
    schemaVersion: 1,
    scope: { type: 'WORKSPACE', id: null },
    policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
    nodes,
    edges,
  });
  const publish = async (
    actor: string,
    name: string,
    definition: Record<string, unknown>,
    workspace = ws,
  ) => {
    const created = await studio.createStudioRule(actor, workspace, { name, definition });
    await studio.publish(actor, created.ruleId, { expectedRevision: 1 });
    return created.ruleId;
  };
  const pause = (ruleId: string) =>
    fx.prisma.automationRule.update({ where: { id: ruleId }, data: { status: 'PAUSED' } });
  const runsOf = (ruleId: string) =>
    fx.prisma.automationRun.findMany({
      where: { ruleId },
      include: { steps: true },
      orderBy: { createdAt: 'asc' },
    });
  const drain = async (rounds = 12) => {
    for (let i = 0; i < rounds; i++) {
      const [a, b] = await Promise.all([runtime.tick('worker-A'), runtime.tick('worker-B')]);
      if (
        a.executed +
          b.executed +
          a.woken +
          b.woken +
          a.timedOut +
          b.timedOut +
          a.recovered +
          b.recovered ===
        0
      )
        return;
    }
  };
  const advance = (seconds: number) => (nowMs += seconds * 1000);
  const newTask = (
    title: string,
    extra: Record<string, unknown> = {},
    workspace = ws,
    list = listId,
    status = todoId,
  ) =>
    fx.prisma.task.create({
      data: {
        workspaceId: workspace,
        taskListId: list,
        taskNumber: ++seq,
        taskKey: `DP-${seq}`,
        title,
        priority: 'LOW',
        statusId: status,
        createdBy: owner,
        ownerId: owner,
        ...extra,
      },
    });
  const balance = async () =>
    (await fx.prisma.wallet.findMany({ where: { workspaceId: ws } })).reduce(
      (n, w) => n + w.balanceMinor,
      0,
    );
  const notices = (title: string) =>
    fx.prisma.notification.findMany({
      where: { workspaceId: ws, title },
      select: { recipientUserId: true },
    });
  const refusedReason = async (eventId: string) =>
    (
      (await fx.prisma.automationEventInbox.findUnique({ where: { eventId } }))?.envelope as
        Record<string, unknown> | undefined
    )?.refused;
  const setMembership = async (userId: string, status: string, workspace = ws) => {
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: workspace, userId } },
      data: { status },
    });
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspace, userId, false);
  };
  const ensureStatus = async (workspace: string, category: string, name: string) =>
    (
      (await fx.prisma.taskStatus.findFirst({ where: { workspaceId: workspace, category } })) ||
      (await fx.prisma.taskStatus.create({
        data: {
          workspaceId: workspace,
          name,
          category,
          color: '#64748b',
          sortOrder: 1,
          isDefault: category === 'NOT_STARTED',
        },
      }))
    ).id;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    runtime = fx.app.get(AutomationRuntimeService);
    studio = fx.app.get(AutomationStudioService);
    pack = fx.app.get(DomainPackService);
    outbox = fx.app.get(OutboxService);
    clock = fx.app.get(AUTOMATION_CLOCK) as Clock;
    clock.now = () => new Date(nowMs);
    ws = fx.wsA1Id;
    owner = fx.actors.orgAOwner.id;
    todoId = await ensureStatus(ws, 'NOT_STARTED', 'Open');
    listId = (
      await fx.prisma.taskList.create({
        data: { workspaceId: ws, name: 'Domain pack', createdBy: owner },
      })
    ).id;
    for (const w of [fx.wsA1Id, fx.wsA2Id]) {
      await fx.prisma.workspaceSubscription.updateMany({
        where: { workspaceId: w },
        data: {
          overrides: JSON.stringify({
            grant: [
              'automation',
              'tasks',
              'projects',
              'approvals',
              'reports',
              'departments',
              'hrms',
              'employees',
            ],
            limits: { automations_max: 500, automation_runs: 100000 },
          }),
        },
      });
      fx.app.get(EntitlementsService).invalidate(w);
    }
    // Billing permissions are gated by the workspace module list (KNOWN_ISSUES AUTO-RT-006): enable billing here
    const wsRow = await fx.prisma.workspace.findUniqueOrThrow({
      where: { id: ws },
      select: { enabledModules: true },
    });
    const mods = JSON.parse(wsRow.enabledModules || 'null') as string[] | null;
    if (mods && !mods.includes('billing')) {
      await fx.prisma.workspace.update({
        where: { id: ws },
        data: { enabledModules: JSON.stringify([...mods, 'billing']) },
      });
    }
    const settings = await fx.prisma.workspaceSettings.findUnique({ where: { workspaceId: ws } });
    const smods = JSON.parse(settings?.enabledModules || 'null') as string[] | null;
    if (smods && !smods.includes('billing')) {
      await fx.prisma.workspaceSettings.update({
        where: { workspaceId: ws },
        data: { enabledModules: JSON.stringify([...smods, 'billing']) },
      });
    }
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws, owner, false);
    startBalance = await balance();
    startLedger = await fx.prisma.walletTransaction.count({ where: { workspaceId: ws } });
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('publishes a module matrix and truthful capability states to both clients', async () => {
    const res = await fx.call(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${ws}/automations/module-matrix`,
    );
    expect(res.status).toBe(200);
    const rows = res.body.data?.rows ?? res.body.rows;
    const byItem = (s: string) => rows.find((r: { item: string }) => r.item.startsWith(s));
    expect(byItem('Project created').state).toBe('AVAILABLE');
    expect(byItem('Subtask created')).toMatchObject({ state: 'DEFERRED', capabilityId: null });
    expect(byItem('Subtask created').dependency).toMatch(/task\.subtask\.created/);
    // Location is off in this workspace: the trigger is listed but cannot be published
    expect(byItem('Geofence entry')).toMatchObject({
      state: 'UNAVAILABLE',
      reasons: ['INTEGRATION_NOT_CONNECTED'],
    });
    expect(byItem('Attendance notification').capabilityId).toBe(
      'attendance.action.flag_exception@1',
    );
    expect(byItem('Probation ending').capabilityId).toBe('hrms.probation_ending@1');
    // No automation.read / foreign tenant: refused
    expect(
      (
        await fx.call(
          fx.actors.level4Employee.token,
          'get',
          `/workspaces/${ws}/automations/module-matrix`,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await fx.call(
          fx.actors.orgBOwner.token,
          'get',
          `/workspaces/${ws}/automations/module-matrix`,
        )
      ).status,
    ).toBe(403);
    // A capability that is not available cannot be published
    const geo = await studio.createStudioRule(owner, ws, {
      name: 'geo blocked',
      definition: def(
        [
          node('t', 'location.trigger.geofence_event'),
          node('c', 'tasks.action.create_task', { taskListId: listId, title: 'x' }),
        ],
        [edge('t', 'c')],
      ),
    });
    await expect(studio.publish(owner, geo.ruleId, { expectedRevision: 1 })).rejects.toBeTruthy();
  });

  it('projects: a real status change runs once, notifies current managers, and ignores other tenants', async () => {
    const rule = await publish(
      owner,
      'Project status escalation',
      def(
        [
          node('t', 'projects.trigger.project_status_changed'),
          node('n', 'departments.action.notify_managers', {
            departmentId: fx.deptSalesId,
            roles: ['DEPARTMENT_MANAGER', 'MANAGER'],
            title: 'Project {{trigger.project.name}} is {{trigger.project.status}}',
          }),
        ],
        [edge('t', 'n')],
      ),
    );
    const otherWsRule = await publish(
      owner,
      'Other workspace listener',
      def(
        [
          node('t', 'projects.trigger.project_status_changed'),
          node('c', 'tasks.action.create_task', {
            taskListId: (
              await fx.prisma.taskList.create({
                data: { workspaceId: fx.wsA2Id, name: 'A2', createdBy: owner },
              })
            ).id,
            title: 'never',
          }),
        ],
        [edge('t', 'c')],
      ),
      fx.wsA2Id,
    );
    // level2Manager becomes a project member (can view it); level1Vp, the department manager, cannot
    const joined = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/projects/${fx.projPublicId}/members`,
      {
        members: [{ userId: fx.actors.level2Manager.id, role: 'MEMBER' }],
      },
    );
    expect(joined.status).toBeLessThan(300);
    const patched = await fx.call(
      fx.actors.orgAOwner.token,
      'patch',
      `/projects/${fx.projPublicId}`,
      { status: 'ON_HOLD' },
    );
    expect(patched.status).toBeLessThan(300);
    await drain();
    const runs = await runsOf(rule);
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('SUCCEEDED');
    const sent = await notices('Project Public Roadmap is ON_HOLD');
    // Recipients are resolved and scoped at execution: a manager who cannot view the project is not told about it
    const out = runs[0].steps.find((x) => x.nodeId === 'n')!.output as { recipientIds: string[] };
    expect(out.recipientIds).toEqual([fx.actors.level2Manager.id]);
    expect(sent.map((n) => n.recipientUserId)).toEqual([fx.actors.level2Manager.id]);

    // Duplicate and concurrent delivery of the same outbox event: still one run, one notice per manager
    const evt = await fx.prisma.outboxEvent.findFirstOrThrow({
      where: { workspaceId: ws, eventType: 'project.status.changed' },
      orderBy: { createdAt: 'desc' },
    });
    const parsed = JSON.parse(evt.payload as unknown as string);
    await Promise.all([runtime.onDomainEvent(parsed), runtime.onDomainEvent(parsed)]);
    await drain();
    expect(await runsOf(rule)).toHaveLength(1);
    expect(await notices('Project Public Roadmap is ON_HOLD')).toHaveLength(1);

    // A wsA1 event naming a wsA2 project is refused (tenant identity), and the wsA2 rule never ran
    const foreign = await fx.prisma.project.create({
      data: {
        workspaceId: fx.wsA2Id,
        name: 'Foreign',
        slug: 'foreign',
        identifierPrefix: 'FOR',
        ownerId: owner,
        createdBy: owner,
      } as never,
    });
    const forged = {
      ...parsed,
      eventId: '0d3c8a4e-5b0f-4c1e-9a7b-000000000001',
      resourceId: foreign.id,
      data: { ...parsed.data, projectId: foreign.id },
    };
    await runtime.onDomainEvent(forged);
    await drain();
    expect(await runsOf(rule)).toHaveLength(1);
    expect(await refusedReason(forged.eventId)).toBe('TENANT_MISMATCH:project');
    expect(await runsOf(otherWsRule)).toHaveLength(0);
    await pause(rule);
    await pause(otherWsRule);
  });

  it('departments: a member added over HTTP notifies managers resolved at execution, skipping a revoked manager', async () => {
    const rule = await publish(
      owner,
      'New department member',
      def(
        [
          node('t', 'departments.trigger.member_added'),
          node('n', 'departments.action.notify_managers', {
            departmentId: '{{trigger.department.id}}',
            roles: ['DEPARTMENT_MANAGER', 'MANAGER'],
            title: 'Welcome to {{trigger.department.name}}',
          }),
        ],
        [edge('t', 'n')],
      ),
    );
    await setMembership(fx.actors.level2Manager.id, 'SUSPENDED');
    try {
      const added = await fx.call(
        fx.actors.orgAOwner.token,
        'post',
        `/departments/${fx.deptSalesId}/members`,
        {
          userId: fx.actors.multiWsUser.id,
          departmentRole: 'MEMBER',
        },
      );
      expect(added.status).toBeLessThan(300);
      await drain();
    } finally {
      await setMembership(fx.actors.level2Manager.id, 'ACTIVE');
    }
    const [run] = await runsOf(rule);
    expect(run.status).toBe('SUCCEEDED');
    const out = run.steps.find((s) => s.nodeId === 'n')!.output as { recipientIds: string[] };
    expect(out.recipientIds).toEqual([fx.actors.level1Vp.id]);
    // The run copied only declared fields of the event
    const data = (run.context as { event: { data: Record<string, unknown> } }).event.data;
    expect(Object.keys(data).sort()).toEqual(['departmentId', 'departmentName', 'role', 'userId']);
    await pause(rule);
  });

  it('tasks: overdue fires once per due date across workers, private projects stay closed, revoked roles stop runs', async () => {
    const rule = await publish(
      owner,
      'Overdue comment',
      def(
        [
          node('t', 'tasks.trigger.task_overdue'),
          node('c', 'tasks.action.add_comment', { content: 'Overdue {{trigger.task.key}}' }),
        ],
        [edge('t', 'c')],
      ),
    );
    const due = new Date(nowMs - 3600_000);
    const task = await newTask('Late work', { dueDate: due });
    const done = await newTask('Finished late', {
      dueDate: due,
      statusId: await ensureStatus(ws, 'DONE', 'Done'),
    });
    const now = new Date(nowMs);
    const [a, b] = await Promise.all([pack.sweepOverdueTasks(now), pack.sweepOverdueTasks(now)]);
    expect(a + b).toBeGreaterThanOrEqual(1);
    await pack.sweepOverdueTasks(now);
    await drain();
    let runs = await runsOf(rule);
    expect(runs.filter((r) => r.resourceId === task.id)).toHaveLength(1);
    expect(runs.some((r) => r.resourceId === done.id)).toBe(false);
    expect(await fx.prisma.taskComment.count({ where: { taskId: task.id } })).toBe(1);
    // A new due date is a new overdue fact
    await fx.prisma.task.update({
      where: { id: task.id },
      data: { dueDate: new Date(nowMs - 60_000) },
    });
    await pack.sweepOverdueTasks(new Date(nowMs));
    await drain();
    runs = await runsOf(rule);
    expect(runs.filter((r) => r.resourceId === task.id)).toHaveLength(2);
    await pause(rule);

    // Rule acting for the workspace admin: a task in a private project it cannot read fails visibly
    const adminRule = await publish(
      fx.actors.wsAdmin.id,
      'Admin overdue',
      def(
        [
          node('t', 'tasks.trigger.task_overdue'),
          node('c', 'tasks.action.add_comment', { content: 'admin saw it' }),
        ],
        [edge('t', 'c')],
      ),
    );
    const privateTask = await newTask('Private late', {
      dueDate: new Date(nowMs - 120_000),
      projectId: fx.projPrivateId,
    });
    await pack.sweepOverdueTasks(new Date(nowMs));
    await drain();
    const priv = (await runsOf(adminRule)).find((r) => r.resourceId === privateTask.id)!;
    const privStep = priv.steps.find((s) => s.nodeId === 'c')!;
    // Same outcome as the manual entry point: the canonical project access decision for the acting person
    const { ProjectAccessService } =
      await import('../../src/modules/projects/services/project-access.service');
    const canView = (
      await fx.app
        .get(ProjectAccessService)
        .evaluateProjectAccess(fx.actors.wsAdmin.id, fx.projPrivateId)
    ).canView;
    expect(privStep.status).toBe(canView ? 'SUCCEEDED' : 'FAILED');
    expect(await fx.prisma.taskComment.count({ where: { taskId: privateTask.id } })).toBe(
      canView ? 1 : 0,
    );
    const manualComment = await fx.call(
      fx.actors.wsAdmin.token,
      'post',
      `/tasks/${privateTask.id}/comments`,
      { content: 'by hand' },
    );
    expect(manualComment.status < 300).toBe(canView);

    // The admin loses automation.manage: the next overdue run fails AUTHORITY_REVOKED and writes nothing
    const memberRole = await fx.prisma.role.findFirstOrThrow({
      where: { key: 'MEMBER', scope: 'WORKSPACE' },
    });
    const adminMembership = await fx.prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: ws, userId: fx.actors.wsAdmin.id } },
    });
    await fx.prisma.workspaceMembership.update({
      where: { id: adminMembership.id },
      data: { roleId: memberRole.id },
    });
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws, fx.actors.wsAdmin.id, false);
    try {
      const late2 = await newTask('Late again', { dueDate: new Date(nowMs - 30_000) });
      await pack.sweepOverdueTasks(new Date(nowMs));
      await drain();
      const r = (await runsOf(adminRule)).find((x) => x.resourceId === late2.id)!;
      expect(r.status).toBe('FAILED');
      expect(r.steps.find((s) => s.nodeId === 'c')!.failureCode).toBe('AUTHORITY_REVOKED');
      expect(await fx.prisma.taskComment.count({ where: { taskId: late2.id } })).toBe(0);
    } finally {
      await fx.prisma.workspaceMembership.update({
        where: { id: adminMembership.id },
        data: { roleId: adminMembership.roleId },
      });
      fx.app.get(AuthorizationService).invalidatePermissionCache(ws, fx.actors.wsAdmin.id, false);
      await pause(adminRule);
    }
  });

  it('assignment: least-loaded eligible member, counted only in this workspace, never a suspended member', async () => {
    const dept = await fx.prisma.department.create({
      data: { workspaceId: ws, name: 'Dispatch', createdBy: owner },
    });
    const [busyHere, busyElsewhere, suspended] = [
      fx.actors.level4Employee.id,
      fx.actors.multiWsUser.id,
      fx.actors.level3Lead.id,
    ];
    for (const userId of [busyHere, busyElsewhere, suspended]) {
      await fx.prisma.departmentMember.create({
        data: { departmentId: dept.id, userId, departmentRole: 'MEMBER', addedBy: owner },
      });
    }
    // One open task here for busyHere; five open tasks in wsA2 (unrelated tenant data) for busyElsewhere
    const mine = await newTask('Existing load');
    await fx.prisma.taskAssignment.create({
      data: { taskId: mine.id, userId: busyHere, workspaceId: ws, assignedBy: owner },
    });
    const a2List = await fx.prisma.taskList.create({
      data: { workspaceId: fx.wsA2Id, name: 'A2 load', createdBy: owner },
    });
    const a2Todo = await ensureStatus(fx.wsA2Id, 'NOT_STARTED', 'Open');
    for (let i = 0; i < 5; i++) {
      const t = await newTask(`A2 load ${i}`, {}, fx.wsA2Id, a2List.id, a2Todo);
      await fx.prisma.taskAssignment.create({
        data: { taskId: t.id, userId: busyElsewhere, workspaceId: fx.wsA2Id, assignedBy: owner },
      });
    }
    const rule = await publish(
      owner,
      'Round robin',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('a', 'tasks.action.assign_user', { strategy: 'ROUND_ROBIN', departmentId: dept.id }),
        ],
        [edge('t', 'a')],
      ),
    );
    await setMembership(suspended, 'SUSPENDED');
    try {
      const target = await newTask('Needs an owner');
      await studio.startManual(owner, rule, { taskId: target.id });
      await drain();
      const assignees = await fx.prisma.taskAssignment.findMany({ where: { taskId: target.id } });
      expect(assignees.map((x) => x.userId)).toEqual([busyElsewhere]);
      // Manual entry point gives the same eligibility: the suspended member cannot be assigned by hand either
      const manual = await fx.call(
        fx.actors.orgAOwner.token,
        'post',
        `/tasks/${target.id}/assignees`,
        { userIds: [suspended] },
      );
      expect(manual.status).toBeGreaterThanOrEqual(400);
    } finally {
      await setMembership(suspended, 'ACTIVE');
      await pause(rule);
    }
  });

  it('tasks: create-task action uses the task service and never re-triggers its own rule (loop guard)', async () => {
    const rule = await publish(
      owner,
      'Follow-up creator',
      def(
        [
          node('t', 'tasks.trigger.task_created'),
          node('c', 'tasks.action.create_task', {
            taskListId: listId,
            title: 'Follow-up {{trigger.task.title}}',
            priority: 'HIGH',
            dueInHours: 24,
          }),
        ],
        [edge('t', 'c')],
      ),
    );
    const tasks = fx.app.get(TasksService);
    const source = await tasks.createTask(owner, listId, { title: 'Customer call' } as never);
    await drain();
    await drain();
    const runs = await runsOf(rule);
    expect(runs).toHaveLength(1);
    const created = await fx.prisma.task.findMany({
      where: { workspaceId: ws, title: 'Follow-up Customer call' },
    });
    expect(created).toHaveLength(1);
    expect(created[0].priority).toBe('HIGH');
    expect((runs[0].steps.find((s) => s.nodeId === 'c')!.output as { taskId: string }).taskId).toBe(
      created[0].id,
    );
    const caused = await fx.prisma.outboxEvent.findFirstOrThrow({
      where: { eventType: 'task.created', aggregateId: created[0].id },
    });
    const payload = JSON.parse(caused.payload as unknown as string);
    expect(payload.data).toMatchObject({ _originRuleId: rule, _chainDepth: 1 });
    expect((source as { id: string }).id).toBeTruthy();
    await pause(rule);
  });

  it('approvals: decided trigger runs from the engine; rejection and timeout racing on one wait resolve once', async () => {
    const decided = await publish(
      owner,
      'Rejected approval rework',
      def(
        [
          node('t', 'approvals.trigger.decided'),
          node('if', 'core.condition.expression', {
            expression: {
              path: 'trigger.approval.event',
              operator: 'EQUALS',
              value: 'approval.rejected',
            },
          }),
          node('c', 'tasks.action.create_task', {
            taskListId: listId,
            title: 'Rework {{trigger.approval.title}}',
          }),
        ],
        [edge('t', 'if'), edge('if', 'c', 'true')],
      ),
    );
    const engine = fx.app.get(ApprovalEngineService);
    const req = await fx.prisma.approvalRequest.create({
      data: {
        workspaceId: ws,
        requestedById: fx.actors.level4Employee.id,
        title: 'Budget',
        status: 'REJECTED',
      },
    });
    await engine.notify(null, req, 'approval.rejected', [fx.actors.level4Employee.id], owner);
    const req2 = await fx.prisma.approvalRequest.create({
      data: {
        workspaceId: ws,
        requestedById: fx.actors.level4Employee.id,
        title: 'Travel',
        status: 'APPROVED',
      },
    });
    await engine.notify(null, req2, 'approval.approved', [fx.actors.level4Employee.id], owner);
    await drain();
    expect(await fx.prisma.task.count({ where: { workspaceId: ws, title: 'Rework Budget' } })).toBe(
      1,
    );
    expect(await fx.prisma.task.count({ where: { workspaceId: ws, title: 'Rework Travel' } })).toBe(
      0,
    );
    expect(await runsOf(decided)).toHaveLength(2);
    await pause(decided);

    const wait = await publish(
      owner,
      'Wait race',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('w', 'flow.wait_for_approval', {}, { runtime: { timeoutSeconds: 60 } }),
          node('ok', 'tasks.action.add_comment', { content: 'approved' }),
          node('no', 'tasks.action.add_comment', { content: 'rejected' }),
          node('late', 'tasks.action.add_comment', { content: 'timeout' }),
        ],
        [
          edge('t', 'w'),
          edge('w', 'ok'),
          edge('w', 'no', 'rejected'),
          edge('w', 'late', 'timeout'),
        ],
      ),
    );
    const target = await newTask('Race');
    const { runId } = await studio.startManual(owner, wait, { taskId: target.id });
    await drain();
    advance(61);
    const rejected = {
      eventId: '0d3c8a4e-5b0f-4c1e-9a7b-000000000002',
      eventType: 'approval.rejected',
      eventVersion: 1,
      occurredAt: new Date(nowMs).toISOString(),
      workspaceId: ws,
      resourceType: 'approval',
      resourceId: req.id,
      resourceVersion: 1,
      data: { taskId: target.id, approvalRequestId: req.id },
    };
    await Promise.all([
      runtime.onDomainEvent(rejected),
      runtime.tick('worker-A'),
      runtime.tick('worker-B'),
      runtime.onDomainEvent(rejected),
    ]);
    await drain();
    const run = await fx.prisma.automationRun.findUniqueOrThrow({
      where: { id: runId },
      include: { steps: true },
    });
    const w = run.steps.find((s) => s.nodeId === 'w')!;
    expect(['rejected', 'timeout']).toContain(w.takenPort);
    const ran = run.steps.filter(
      (s) => ['ok', 'no', 'late'].includes(s.nodeId) && s.status === 'SUCCEEDED',
    );
    expect(ran).toHaveLength(1);
    expect(await fx.prisma.taskComment.count({ where: { taskId: target.id } })).toBe(1);
    await pause(wait);
  });

  it('location: consent is required at start and before every step; runs see ids only', async () => {
    await fx.prisma.locationWorkspaceConfig.upsert({
      where: { workspaceId: ws },
      create: {
        workspaceId: ws,
        enabled: true,
        disclosureText: 'Location is used for site arrival alerts.',
      },
      update: { enabled: true },
    });
    const cfg = await fx.prisma.locationWorkspaceConfig.findUniqueOrThrow({
      where: { workspaceId: ws },
    });
    const subject = fx.actors.level4Employee.id;
    const setConsent = (status: string) =>
      fx.prisma.locationConsent.upsert({
        where: { workspaceId_userId: { workspaceId: ws, userId: subject } },
        create: {
          workspaceId: ws,
          userId: subject,
          status,
          disclosureVersion: cfg.disclosureVersion,
          decidedAt: new Date(),
        },
        update: { status, disclosureVersion: cfg.disclosureVersion },
      });
    await setConsent('GRANTED');
    const place = await fx.prisma.workspaceLocation.create({
      data: { workspaceId: ws, name: 'Depot', latitude: 12.97, longitude: 77.59 },
    });
    const rule = await publish(
      owner,
      'Geofence escalation',
      def(
        [
          node('t', 'location.trigger.geofence_event'),
          node('d', 'flow.delay', { seconds: 60 }),
          node('n', 'departments.action.notify_managers', {
            subjectUserId: '{{trigger.geofence.userId}}',
            roles: ['REPORTING_MANAGER'],
            title: 'Arrived at {{trigger.geofence.placeName}}',
          }),
        ],
        [edge('t', 'd'), edge('d', 'n')],
      ),
    );
    const geofence = fx.app.get(GeofenceService) as unknown as {
      event: (
        ws: string,
        place: unknown,
        user: string,
        visit: string,
        type: string,
        p: unknown,
      ) => Promise<void>;
    };
    const point = (visit: number) => ({
      id: null,
      recordedAt: new Date(nowMs + visit),
      latitude: 12.97,
      longitude: 77.59,
      accuracyMeters: 7,
      flags: null,
    });
    const placeRow = { ...place, notifyOnEntry: false };
    await geofence.event(
      ws,
      placeRow,
      subject,
      'a0000000-0000-4000-8000-000000000001',
      'ENTRY',
      point(1),
    );
    await geofence.event(
      ws,
      placeRow,
      subject,
      'a0000000-0000-4000-8000-000000000001',
      'ENTRY',
      point(1),
    ); // duplicate
    await drain();
    advance(61);
    await drain();
    let runs = await runsOf(rule);
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('SUCCEEDED');
    expect(
      (runs[0].steps.find((s) => s.nodeId === 'n')!.output as { recipientIds: string[] })
        .recipientIds,
    ).toEqual([fx.actors.level3Lead.id]);
    expect(JSON.stringify(runs[0].context)).not.toMatch(/latitude|longitude|accuracy|12\.97/);

    // Consent withdrawn while the run waits: the next step stops
    await geofence.event(
      ws,
      placeRow,
      subject,
      'a0000000-0000-4000-8000-000000000002',
      'ENTRY',
      point(2),
    );
    await drain();
    await setConsent('WITHDRAWN');
    advance(61);
    await drain();
    runs = await runsOf(rule);
    expect(runs).toHaveLength(2);
    expect(runs[1].status).toBe('FAILED');
    expect(runs[1].steps.find((s) => s.nodeId === 'n')!.failureCode).toBe('CONSENT_WITHDRAWN');

    // Without current consent no run starts at all
    await geofence.event(
      ws,
      placeRow,
      subject,
      'a0000000-0000-4000-8000-000000000003',
      'EXIT',
      point(3),
    );
    await drain();
    expect(await runsOf(rule)).toHaveLength(2);
    await pause(rule);
  });

  it('reports: each recipient is rechecked at delivery; a recipient who lost access gets nothing', async () => {
    const report = await fx.prisma.reportDefinition.create({
      data: {
        workspaceId: ws,
        ownerId: owner,
        name: 'Weekly load',
        queryConfig: '{}',
        visibility: 'SHARED',
        sharedWithUserIds: JSON.stringify([fx.actors.level3Lead.id]),
      },
    });
    const rule = await publish(
      owner,
      'Send weekly load',
      def(
        [
          node('t', 'automations.trigger.manual'),
          node('d', 'flow.delay', { seconds: 60 }),
          node('r', 'reports.action.deliver_report', {
            reportId: report.id,
            recipientUserIds: [owner, fx.actors.level3Lead.id],
          }),
        ],
        [edge('t', 'd'), edge('d', 'r')],
      ),
    );
    const { runId } = await studio.startManual(owner, rule, {});
    await drain();
    // Access is revoked while the run waits
    await fx.prisma.reportDefinition.update({
      where: { id: report.id },
      data: { sharedWithUserIds: '[]' },
    });
    advance(61);
    await drain();
    const run = await fx.prisma.automationRun.findUniqueOrThrow({
      where: { id: runId },
      include: { steps: true },
    });
    const out = run.steps.find((s) => s.nodeId === 'r')!.output as {
      deliveredIds: string[];
      refusedIds: string[];
    };
    expect(out.deliveredIds).toEqual([owner]);
    expect(out.refusedIds).toEqual([fx.actors.level3Lead.id]);
    expect(
      await fx.prisma.notification.count({
        where: { resourceId: report.id, recipientUserId: fx.actors.level3Lead.id },
      }),
    ).toBe(0);
    await pause(rule);
  });

  it('billing: a replayed alert is one run, forged alerts are refused, and no money moves', async () => {
    const rule = await publish(
      owner,
      'Low balance follow-up',
      def(
        [
          node('t', 'billing.trigger.billing_alert'),
          node('c', 'tasks.action.create_task', {
            taskListId: listId,
            title: 'Billing: {{trigger.billing.alertType}}',
          }),
        ],
        [edge('t', 'c')],
      ),
    );
    const metering = fx.app.get(MeteringService);
    await metering.notifyOwner(ws, 'LOW_BALANCE', 'Credits are running low', 'body', 'low:test:1');
    await metering.notifyOwner(ws, 'LOW_BALANCE', 'Credits are running low', 'body', 'low:test:1'); // replay
    await outbox.recordEvent({
      eventType: 'billing.alert',
      workspaceId: ws,
      actorId: owner,
      resourceType: 'workspace',
      resourceId: ws,
      data: { alertType: 'LOW_BALANCE' }, // not from the metering service
    });
    await drain();
    expect(await runsOf(rule)).toHaveLength(1);
    expect(
      await fx.prisma.task.count({ where: { workspaceId: ws, title: 'Billing: LOW_BALANCE' } }),
    ).toBe(1);
    expect(await balance()).toBe(startBalance);
    expect(await fx.prisma.walletHold.count({ where: { workspaceId: ws } })).toBe(0);
    await pause(rule);
  });

  it('workspace: a suspended workspace starts no runs', async () => {
    const rule = await publish(
      owner,
      'Member joined',
      def(
        [
          node('t', 'workspace.trigger.member_role_changed'),
          node('c', 'tasks.action.create_task', {
            taskListId: listId,
            title: 'Role review {{trigger.member.roleName}}',
          }),
        ],
        [edge('t', 'c')],
      ),
    );
    const role = await fx.prisma.role.findFirstOrThrow({
      where: { key: 'MEMBER', scope: 'WORKSPACE' },
    });
    const evt = (id: string) => ({
      eventType: 'employee.role.changed',
      workspaceId: ws,
      actorId: owner,
      resourceType: 'workspace',
      resourceId: ws,
      eventId: id,
      data: { userId: fx.actors.level4Employee.id, newRoleId: role.id, role_name: 'Member' },
    });
    await fx.prisma.workspace.update({ where: { id: ws }, data: { status: 'SUSPENDED' } });
    try {
      await outbox.recordEvent(evt('0d3c8a4e-5b0f-4c1e-9a7b-000000000003'));
      await drain();
      expect(await runsOf(rule)).toHaveLength(0);
    } finally {
      await fx.prisma.workspace.update({ where: { id: ws }, data: { status: 'ACTIVE' } });
      fx.app.get(EntitlementsService).invalidate(ws);
    }
    await outbox.recordEvent(evt('0d3c8a4e-5b0f-4c1e-9a7b-000000000004'));
    await drain();
    expect(await runsOf(rule)).toHaveLength(1);
    expect(
      await fx.prisma.task.count({ where: { workspaceId: ws, title: 'Role review Member' } }),
    ).toBe(1);
    await pause(rule);
  });

  it('internal actions moved no money and the server stayed healthy', async () => {
    expect(await balance()).toBe(startBalance);
    expect(await fx.prisma.walletHold.count({ where: { workspaceId: ws } })).toBe(0);
    expect(await fx.prisma.walletTransaction.count({ where: { workspaceId: ws } })).toBe(
      startLedger,
    );
    expect(fx.serverErrors).toEqual([]);
    expect(fx.badQueries).toEqual([]);
  });
});
