import { getIsoWeekdayForKey } from '../../modules/hrms/domain/workforce-calculator';
import {
  addDays,
  daysBetween,
  istAt,
  keyId,
  PlannedEmployee,
  rngFor,
  WorkspaceContext,
} from './context';
import { ProjectTheme } from './industry-types';
import { FIRST_NAMES, SURNAMES } from './names';
import { OrgPlan } from './plan-org';
import { PlannedLeave } from './plan-time';
import { TableSet } from './tables';

export interface WorkPlan {
  projects: Array<{ id: string; name: string; prefix: string; status: string }>;
  tasks: number;
  overdueOpen: number;
  reassignedFromLeavers: number;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const COMMENTS = [
  'Started on this, will share an update by tomorrow.',
  'Waiting on inputs from the client side.',
  'Done from my end — please review.',
  'Can we push this by two days? Dependency is delayed.',
  'Attached the latest version in the shared drive.',
  'Spoke to the vendor, revised dates confirmed.',
  'Blocked until approval comes through.',
  'Looks good, approving.',
  'Please add the numbers for the last quarter as well.',
  'Following up again on this.',
];
const CHECKLIST = [
  'Collect inputs',
  'Prepare draft',
  'Review with manager',
  'Share with stakeholders',
  'Close and file',
];

/** Projects the industry describes, then operational projects per department until the target count. */
function projectThemes(ctx: WorkspaceContext, org: OrgPlan): ProjectTheme[] {
  const def = ctx.industry;
  const target = Math.max(2, Math.round((def.headcount / 7.6) * ctx.size.projects));
  const out = def.projects.slice(0, target);
  const used = new Set(out.map((p) => p.prefix));
  const anchorMonth = Number(org.anchorKey.slice(5, 7)) - 1;
  const kinds = [
    (d: string) => `${d} — ${MONTHS[anchorMonth]} Operations`,
    (d: string) => `${d} Process Improvement`,
    (d: string) => `${d} — ${MONTHS[(anchorMonth + 11) % 12]} Review & Closure`,
    (d: string) => `${d} Training & Compliance`,
    (d: string) => `${d} — Quarterly Goals`,
  ];
  let i = 0;
  while (out.length < target) {
    const d = def.departments[i % def.departments.length];
    const kind = Math.floor(i / def.departments.length) % kinds.length;
    let prefix =
      `${d.code}${String.fromCharCode(65 + Math.floor(i / def.departments.length))}`.slice(0, 5);
    while (used.has(prefix))
      prefix = `${prefix.slice(0, 4)}${String.fromCharCode(65 + (((prefix.charCodeAt(4) || 64) - 64) % 26))}`;
    used.add(prefix);
    const peer = def.departments[(i + 1) % def.departments.length];
    out.push({
      name: kinds[kind](d.name),
      prefix,
      departments: kind === 1 ? [d.name, peer.name] : [d.name],
      priority: kind === 0 ? 'HIGH' : kind === 3 ? 'MEDIUM' : 'MEDIUM',
      tasks: def.taskBank,
    });
    i++;
  }
  return out;
}

export function planWork(
  ctx: WorkspaceContext,
  org: OrgPlan,
  leaves: PlannedLeave[],
  t: TableSet,
): WorkPlan {
  const def = ctx.industry;
  const w = { workspaceId: ctx.workspaceId };
  const owner = ctx.ownerUserId;
  const S = ctx.statusIds;
  const anchor = org.anchorKey;

  const labelIds = def.labels.map((name, i) => {
    const id = keyId(ctx, `label:${name}`);
    t.add('label', {
      id,
      ...w,
      name,
      color: ['#ef4444', '#3b82f6', '#f59e0b', '#10b981', '#8b5cf6', '#64748b'][i % 6],
      description: `${name} items`,
    });
    return id;
  });
  const cr = rngFor(ctx, 'clients');
  for (const name of def.clients) {
    const region = org.branches[0].city.region;
    t.add('client', {
      id: keyId(ctx, `client:${name}`),
      ...w,
      name,
      companyName: name,
      contactPerson: `${cr.pick(FIRST_NAMES[cr.chance(0.5) ? 'M' : 'F'][region])} ${cr.pick(SURNAMES[region])}`,
      designation: cr.pick(['Procurement Head', 'Operations Manager', 'Director', 'Admin Manager']),
      clientType: 'COMPANY',
      internalNotes: `Key account of ${def.name} (${org.branches[0].city.name}).`,
      createdBy: owner,
    });
  }

  const onLeave = new Set<string>();
  for (const l of leaves)
    if (l.status === 'APPROVED')
      for (const k of l.coveredKeys) onLeave.add(`${l.employee.userId}:${k}`);
  const deptByName = new Map(org.departments.map((d) => [d.def.name, d]));
  const empByUser = new Map(org.employees.map((e) => [e.userId, e]));
  const activeOn = (e: PlannedEmployee, key: string) =>
    e.joinKey <= key && (!e.exitKey || e.exitKey >= key);

  const themes = projectThemes(ctx, org);
  const totalTasks = Math.max(themes.length * 6, Math.round(def.headcount * 5.3 * ctx.size.tasks));
  const weights = themes.map((p, i) => (i < def.projects.length ? 1.5 : 1));
  const wsum = weights.reduce((a, b) => a + b, 0);
  const result: WorkPlan = { projects: [], tasks: 0, overdueOpen: 0, reassignedFromLeavers: 0 };

  themes.forEach((p, pi) => {
    const r = rngFor(ctx, `project:${p.prefix}`);
    const projectId = keyId(ctx, `project:${p.prefix}`);
    const lifecycle =
      pi === 0
        ? 'ACTIVE'
        : r.weighted([
            ['ACTIVE', 0.62],
            ['COMPLETED', 0.18],
            ['ON_HOLD', 0.08],
            ['PLANNING', 0.07],
            ['UNDER_REVIEW', 0.05],
          ] as const);
    const days = ctx.size.days;
    const startKey =
      lifecycle === 'PLANNING'
        ? addDays(anchor, -r.int(1, 6))
        : lifecycle === 'COMPLETED'
          ? addDays(anchor, -r.int(Math.min(days, 60), days))
          : addDays(anchor, -r.int(Math.min(14, days), days));
    const dueKey =
      lifecycle === 'COMPLETED'
        ? addDays(anchor, -r.int(3, Math.max(4, Math.min(30, daysBetween(startKey, anchor) - 5))))
        : addDays(anchor, r.int(10, 95));
    const depts = p.departments
      .map((n) => deptByName.get(n))
      .filter(Boolean) as OrgPlan['departments'];
    const pool = org.employees.filter(
      (e) => depts.some((d) => d.id === e.departmentId) && (!e.exitKey || e.exitKey > startKey),
    );
    const lead = pool.filter((e) => !e.exitKey).sort((a, b) => a.level - b.level)[0];
    const team = [
      ...(lead ? [lead] : []),
      ...r.sample(
        pool.filter((e) => e !== lead),
        Math.min(13, pool.length),
      ),
    ];
    const client = p.client && def.clients.includes(p.client) ? p.client : null;

    // Tasks for this project
    const count = Math.max(4, Math.round((totalTasks * weights[pi]) / wsum));
    const titles: string[] = [];
    const qualifiers = [...org.branches.map((b) => b.label), ...MONTHS.slice(0, 12).map((m) => m)];
    for (let k = 0; titles.length < count; k++) {
      if (k < p.tasks.length) titles.push(p.tasks[k]);
      else {
        const base = def.taskBank[(k - p.tasks.length) % def.taskBank.length];
        const q =
          qualifiers[Math.floor((k - p.tasks.length) / def.taskBank.length) % qualifiers.length];
        titles.push(`${base} — ${q}`);
      }
      if (k > count * 6) break;
    }

    const milestones = ['Kick-off & Planning', 'Execution', 'Handover & Closure'].map(
      (title, mi) => {
        const span = Math.max(3, daysBetween(startKey, dueKey));
        const target = addDays(startKey, Math.round((span * (mi + 1)) / 3));
        const done = target < anchor && (lifecycle === 'COMPLETED' || mi === 0 || r.chance(0.5));
        return { id: keyId(ctx, `milestone:${p.prefix}:${mi}`), title, target, done };
      },
    );

    let doneCount = 0;
    let overdue = 0;
    const taskRows: Array<() => void> = [];
    titles.forEach((title, ti) => {
      const tr = rngFor(ctx, `task:${p.prefix}:${ti}`);
      const taskId = keyId(ctx, `task:${p.prefix}:${ti}`);
      const createdKey = addDays(
        startKey,
        Math.min(
          Math.max(0, daysBetween(startKey, anchor)),
          tr.int(
            0,
            Math.max(0, Math.min(daysBetween(startKey, dueKey), daysBetween(startKey, anchor))),
          ),
        ),
      );
      let due = addDays(createdKey, tr.int(2, 28));
      if (due > dueKey) due = dueKey;
      const pastDue = due < addDays(anchor, -2);
      const longPastDue = due < addDays(anchor, -21);
      let fate: keyof typeof S;
      if (lifecycle === 'PLANNING') fate = tr.chance(0.6) ? 'todo' : 'backlog';
      else if (lifecycle === 'COMPLETED') fate = tr.chance(0.94) ? 'done' : 'cancelled';
      else if (lifecycle === 'ON_HOLD')
        fate = pastDue ? (tr.chance(0.6) ? 'done' : 'doing') : tr.chance(0.5) ? 'todo' : 'backlog';
      // Old work is almost always closed; only recent misses are still open
      else if (longPastDue)
        fate = tr.weighted([
          ['done', 0.94],
          ['cancelled', 0.04],
          ['doing', 0.02],
        ] as const);
      else if (pastDue)
        fate = tr.weighted([
          ['done', 0.74],
          ['doing', 0.12],
          ['review', 0.05],
          ['todo', 0.05],
          ['cancelled', 0.04],
        ] as const);
      else
        fate = tr.weighted([
          ['doing', 0.3],
          ['review', 0.1],
          ['todo', 0.38],
          ['backlog', 0.14],
          ['done', 0.08],
        ] as const);

      const candidates = team.filter((e) => activeOn(e, createdKey));
      let assignees = candidates.length ? [tr.pick(candidates)] : [];
      if (assignees.length && tr.chance(0.22) && candidates.length > 1)
        assignees.push(tr.pick(candidates.filter((c) => c !== assignees[0])));
      // People who left: unfinished work moves to their manager (as the offboarding flow does)
      let reassigned = false;
      assignees = assignees.map((a) => {
        if (a.exitKey && a.exitKey < anchor && fate !== 'done' && fate !== 'cancelled') {
          reassigned = true;
          return empByUser.get(a.managerUserId) || a;
        }
        return a;
      });
      assignees = Array.from(new Set(assignees));
      if (reassigned) result.reassignedFromLeavers++;
      const unassigned = fate === 'backlog' && tr.chance(0.4);
      if (unassigned) assignees = [];

      let completedAt: Date | null = null;
      if (fate === 'done') {
        let k = addDays(due, tr.pick([-4, -2, -1, -1, 0, 0, 1, 3, 6]));
        if (k < createdKey) k = createdKey;
        if (k > anchor) k = anchor;
        completedAt = istAt(k, '16:00', tr.int(-300, 120));
        if (completedAt > ctx.anchorAt) completedAt = new Date(ctx.anchorAt.getTime() - 3_600_000);
        doneCount++;
      }
      const isOverdue = !['done', 'cancelled'].includes(fate) && due < anchor;
      if (isOverdue) overdue++;
      const creator = lead && tr.chance(0.6) ? lead.userId : owner;
      const createdAt = istAt(createdKey, '10:00', tr.int(-60, 420));
      const dept = depts.length ? tr.pick(depts) : null;
      const milestone = milestones[Math.min(2, Math.floor((ti / titles.length) * 3))];
      const primary = assignees[0] || null;
      const onLeaveDue = primary ? onLeave.has(`${primary.userId}:${due}`) : false;

      taskRows.push(() => {
        t.add('task', {
          id: taskId,
          ...w,
          projectId,
          taskListId: keyId(ctx, `list:${p.prefix}`),
          taskNumber: ti + 1,
          taskKey: `${p.prefix}-${ti + 1}`,
          title,
          description: `${title} for ${p.name}.${client ? ` Client: ${client}.` : ''}${onLeaveDue ? ' Note: assignee is on approved leave on the due date.' : ''}`,
          statusId: S[fate],
          priority: tr.weighted([
            ['LOW', 0.15],
            ['MEDIUM', 0.45],
            ['HIGH', 0.3],
            ['URGENT', 0.1],
          ] as const),
          createdBy: creator,
          ownerId: creator,
          startDate: istAt(createdKey, '09:30'),
          dueDate: tr.chance(0.04) ? null : istAt(due, '18:00'),
          completedAt,
          workCompletedAt: completedAt,
          estimatedMinutes: tr.pick([60, 120, 180, 240, 360, 480, 960]),
          progress:
            fate === 'done' ? 100 : fate === 'review' ? 90 : fate === 'doing' ? tr.int(15, 80) : 0,
          departmentId: dept?.id ?? null,
          milestoneId: milestone.id,
          assignmentMode: assignees.length > 1 ? 'COLLABORATIVE' : 'INDIVIDUAL',
          primaryAssigneeId: primary?.userId ?? null,
          assignedById: primary ? creator : null,
          assignedAt: primary ? createdAt : null,
          sortOrder: ti * 1000,
          createdAt,
        });
        for (const a of assignees)
          t.add('taskAssignment', {
            id: keyId(ctx, `assign:${taskId}:${a.index}`),
            ...w,
            taskId,
            userId: a.userId,
            assignedBy: creator,
            assignedAt: createdAt,
          });
        for (const lid of tr.sample(
          labelIds,
          tr.weighted([
            [0, 0.5],
            [1, 0.35],
            [2, 0.15],
          ] as const),
        ))
          t.add('taskLabel', {
            id: keyId(ctx, `task-label:${taskId}:${lid}`),
            taskId,
            labelId: lid,
          });
        t.add('taskActivity', {
          id: keyId(ctx, `act:${taskId}:created`),
          ...w,
          taskId,
          actorId: creator,
          activityType: 'task.created',
          newValue: title,
          createdAt,
        });
        if (reassigned && primary)
          t.add('taskActivity', {
            id: keyId(ctx, `act:${taskId}:reassigned`),
            ...w,
            taskId,
            actorId: owner,
            activityType: 'task.assignees.updated',
            changedField: 'assignees',
            newValue: primary.fullName,
            metadata: JSON.stringify({ reason: 'Previous assignee left the organisation' }),
            createdAt: new Date(createdAt.getTime() + 86_400_000),
          });
        if (completedAt)
          t.add('taskActivity', {
            id: keyId(ctx, `act:${taskId}:done`),
            ...w,
            taskId,
            actorId: primary?.userId || creator,
            activityType: 'task.completed',
            changedField: 'status',
            previousValue: 'In Progress',
            newValue: 'Done',
            createdAt: completedAt,
          });

        if (tr.chance(0.3)) {
          const checklistId = keyId(ctx, `checklist:${taskId}`);
          t.add('checklist', { id: checklistId, ...w, taskId, title: 'Steps', sortOrder: 0 });
          const items = CHECKLIST.slice(0, tr.int(3, 5));
          const doneItems =
            fate === 'done'
              ? items.length
              : fate === 'backlog' || fate === 'todo'
                ? 0
                : tr.int(1, items.length - 1);
          items.forEach((it, ii) =>
            t.add('checklistItem', {
              id: keyId(ctx, `check-item:${taskId}:${ii}`),
              checklistId,
              title: it,
              isCompleted: ii < doneItems,
              completedBy: ii < doneItems ? (primary?.userId ?? creator) : null,
              completedAt: ii < doneItems ? completedAt || createdAt : null,
              sortOrder: ii,
            }),
          );
        }
        if (fate !== 'backlog' && fate !== 'todo') {
          const n = tr.weighted([
            [0, 0.35],
            [1, 0.35],
            [2, 0.2],
            [3, 0.1],
          ] as const);
          for (let c = 0; c < n; c++) {
            const author = c % 2 === 0 && primary ? primary.userId : creator;
            const at = new Date(createdAt.getTime() + (c + 1) * tr.int(3, 40) * 3_600_000);
            if (at > ctx.anchorAt) break;
            t.add('taskComment', {
              id: keyId(ctx, `comment:${taskId}:${c}`),
              ...w,
              taskId,
              authorId: author,
              content: tr.pick(COMMENTS),
              contentFormat: 'PLAIN_TEXT',
              createdAt: at,
            });
          }
        }
        if (
          primary &&
          (fate === 'done' || fate === 'doing' || fate === 'review') &&
          tr.chance(0.35)
        ) {
          const n = tr.int(1, 3);
          for (let k = 0; k < n; k++) {
            let key = addDays(createdKey, k + tr.int(0, 3));
            if (key > anchor) key = anchor;
            if (
              getIsoWeekdayForKey(key) === 7 ||
              onLeave.has(`${primary.userId}:${key}`) ||
              !activeOn(primary, key)
            )
              continue;
            const start = istAt(key, '11:00', tr.int(0, 240));
            const secs = tr.int(2, 16) * 15 * 60;
            if (start.getTime() + secs * 1000 > ctx.anchorAt.getTime()) continue;
            t.add('timeEntry', {
              id: keyId(ctx, `time:${taskId}:${k}`),
              ...w,
              taskId,
              userId: primary.userId,
              description: tr.pick([
                'Working on it',
                'Review and fixes',
                'Coordination calls',
                'Documentation',
              ]),
              startedAt: start,
              endedAt: new Date(start.getTime() + secs * 1000),
              durationSeconds: secs,
              entryType: 'MANUAL',
              isBillable: Boolean(client),
              approvalStatus: fate === 'done' ? 'APPROVED' : 'PENDING',
              approvedById: fate === 'done' ? creator : null,
              approvedAt: fate === 'done' ? completedAt : null,
            });
          }
        }
      });
    });

    const total = titles.length;
    const progress = total ? Math.round((doneCount / total) * 100) : 0;
    const progressStatus =
      lifecycle === 'COMPLETED'
        ? 'COMPLETED'
        : lifecycle === 'PLANNING'
          ? 'NOT_STARTED'
          : overdue / Math.max(1, total) > 0.18
            ? 'DELAYED'
            : overdue / Math.max(1, total) > 0.08
              ? 'AT_RISK'
              : 'ON_TRACK';
    t.add('project', {
      id: projectId,
      ...w,
      name: p.name,
      slug: `${p.prefix.toLowerCase()}-${pi + 1}`,
      identifierPrefix: p.prefix,
      taskCounter: total,
      icon: def.icon,
      color: depts[0]?.def.color || def.color,
      description: `${p.name}${client ? ` for ${client}` : ''}. Owned by ${depts.map((d) => d.def.name).join(', ') || 'the leadership team'}.`,
      ownerId: lead?.userId || owner,
      createdBy: owner,
      status: lifecycle,
      progressStatus,
      priority: p.priority,
      visibility: 'WORKSPACE',
      startDate: istAt(startKey, '09:00'),
      dueDate: istAt(dueKey, '18:00'),
      estimatedHours: total * 6,
      budget: client ? Math.round(total * 18_000) : null,
      currency: 'INR',
      progress,
      createdAt: istAt(startKey, '09:00'),
    });
    t.add('projectMember', {
      id: keyId(ctx, `pm:${p.prefix}:owner`),
      ...w,
      projectId,
      userId: owner,
      role: 'OWNER',
      addedBy: owner,
    });
    for (const m of team)
      t.add('projectMember', {
        id: keyId(ctx, `pm:${p.prefix}:${m.index}`),
        ...w,
        projectId,
        userId: m.userId,
        role: m === lead ? 'MANAGER' : 'MEMBER',
        addedBy: owner,
      });
    for (const d of depts)
      t.add('projectDepartment', {
        id: keyId(ctx, `pd:${p.prefix}:${d.id}`),
        ...w,
        projectId,
        departmentId: d.id,
        assignedBy: owner,
      });
    t.add('taskList', {
      id: keyId(ctx, `list:${p.prefix}`),
      ...w,
      projectId,
      name: 'General',
      icon: '📋',
      color: def.color,
      createdBy: owner,
    });
    for (const m of milestones)
      t.add('milestone', {
        id: m.id,
        ...w,
        projectId,
        title: m.title,
        targetDate: istAt(m.target, '18:00'),
        startDate: istAt(startKey, '09:00'),
        status: m.done ? 'COMPLETED' : m.target < anchor ? 'IN_PROGRESS' : 'UPCOMING',
        completionDate: m.done ? istAt(m.target, '17:00') : null,
        progress: m.done ? 100 : 40,
        responsibleUserId: lead?.userId ?? owner,
        createdBy: owner,
      });
    taskRows.forEach((fn) => fn());
    result.projects.push({ id: projectId, name: p.name, prefix: p.prefix, status: lifecycle });
    result.tasks += total;
    result.overdueOpen += overdue;
  });

  return result;
}
