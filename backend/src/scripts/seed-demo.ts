/**
 * Fills the shared workspaces of a LOCAL database with demo data. It stays until it is removed.
 *   npm run demo:seed              adds the data (running it again changes nothing)
 *   npm run demo:remove            removes exactly what it added
 * Demo people have no phone number or e-mail, so nobody can sign in as them and no message can be sent to them.
 */
import 'dotenv/config';
import { createHash } from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { DEFAULT_IDEA_STAGES, STATUS_BY_STAGE_KIND } from '../modules/ideas/ideas.constants';

const prisma = new PrismaClient();
const MARK = 'DEMO';
const DAY = 86_400_000;
const now = Date.now();
const at = (days: number, hour = 10, minute = 0): Date => {
  const d = new Date(now + days * DAY);
  d.setUTCHours(hour, minute, 0, 0);
  return d;
};

/** The same key always gives the same id, so a second run finds the first one's records. */
const id = (key: string): string => {
  const h = createHash('sha256').update(`atmp-demo:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
let seed = 20261201;
const rnd = (): number => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const int = (a: number, b: number): number => a + Math.floor(rnd() * (b - a + 1));
const pick = <T>(list: readonly T[]): T => list[int(0, list.length - 1)];

const PEOPLE = [
  ['Aarav Mehta', 'MANAGER', 'MANAGER', 'Engineering', 'Engineering Manager'],
  ['Sara Khan', 'MEMBER', 'EMPLOYEE', 'Engineering', 'Frontend Developer'],
  ['Daniel Wright', 'MEMBER', 'EMPLOYEE', 'Engineering', 'Backend Developer'],
  ['Priya Nair', 'MEMBER', 'EMPLOYEE', 'Design', 'Product Designer'],
  ['Omar Farouk', 'DEPARTMENT_HEAD', 'MANAGER', 'Marketing', 'Head of Marketing'],
  ['Lena Fischer', 'MEMBER', 'EMPLOYEE', 'Marketing', 'Content Writer'],
  ['Rohan Das', 'MEMBER', 'EMPLOYEE', 'Sales', 'Account Executive'],
  ['Emily Carter', 'PROJECT_MANAGER', 'MANAGER', 'Operations', 'Project Manager'],
  ['Yusuf Ali', 'MEMBER', 'EMPLOYEE', 'Support', 'Support Specialist'],
  ['Mei Lin', 'HR_MANAGER', 'MANAGER', 'Operations', 'HR Manager'],
  ['Carlos Ruiz', 'MEMBER', 'EMPLOYEE', 'Design', 'Visual Designer'],
  ['Fatima Noor', 'MEMBER', 'EMPLOYEE', 'Support', 'Customer Success'],
] as const;
const DEPARTMENTS: Array<[string, string, string, string]> = [
  ['Engineering', 'ENG', '#4f46e5', 'Aarav Mehta'],
  ['Design', 'DSN', '#db2777', 'Priya Nair'],
  ['Marketing', 'MKT', '#d97706', 'Omar Farouk'],
  ['Sales', 'SAL', '#0d9488', 'Rohan Das'],
  ['Operations', 'OPS', '#0284c7', 'Emily Carter'],
  ['Support', 'SUP', '#65a30d', 'Fatima Noor'],
];
const PROJECTS = [
  {
    name: 'Website Redesign',
    prefix: 'DWEB',
    color: '#4f46e5',
    priority: 'HIGH',
    departments: ['Engineering', 'Design'],
    client: 'Northwind Traders',
    start: -60,
    due: 25,
    tasks: [
      'Audit current pages',
      'Wireframe the home page',
      'Design the pricing page',
      'Build the header and footer',
      'Set up analytics events',
      'Write page copy',
      'Optimise images',
      'Accessibility review',
      'Migrate blog posts',
      'Cross-browser testing',
      'SEO metadata',
      'Launch checklist',
      'Redirect old links',
      'Contact form validation',
      'Performance budget',
    ],
  },
  {
    name: 'Mobile App Launch',
    prefix: 'DMOB',
    color: '#0d9488',
    priority: 'URGENT',
    departments: ['Engineering', 'Design', 'Marketing'],
    client: 'Lakeside Clinics',
    start: -80,
    due: 14,
    tasks: [
      'Define the release scope',
      'Push notification flow',
      'Login screen states',
      'Offline mode for lists',
      'App store screenshots',
      'Beta tester onboarding',
      'Crash reporting setup',
      'Translate strings',
      'Payment screen review',
      'Battery usage profiling',
      'Release notes draft',
      'Store listing review',
      'Fix profile photo upload',
      'Deep link handling',
      'Tablet layout',
    ],
  },
  {
    name: 'Q4 Marketing Campaign',
    prefix: 'DMKT',
    color: '#d97706',
    priority: 'HIGH',
    departments: ['Marketing', 'Design', 'Sales'],
    client: 'Bright Foods',
    start: -45,
    due: 30,
    tasks: [
      'Campaign brief',
      'Audience research',
      'Social calendar',
      'Landing page copy',
      'Banner variations',
      'Newsletter draft',
      'Influencer shortlist',
      'Budget approval',
      'Ad tracking setup',
      'Weekly performance summary',
      'Video storyboard',
      'Customer story interview',
      'Press list update',
      'Email automation test',
      'Retargeting audience',
    ],
  },
  {
    name: 'Customer Support Desk',
    prefix: 'DSUP',
    color: '#65a30d',
    priority: 'MEDIUM',
    departments: ['Support', 'Engineering'],
    client: null,
    start: -90,
    due: 60,
    tasks: [
      'Sort the open ticket backlog',
      'Refund policy macro',
      'Escalation guide',
      'Weekly SLA review',
      'Knowledge base cleanup',
      'Call quality check',
      'Chat widget greeting',
      'Export satisfaction scores',
      'Holiday rota',
      'Train new agents',
      'Report repeated bugs',
      'Welcome email review',
      'Tag taxonomy',
      'VIP customer list',
      'Phone menu update',
    ],
  },
  {
    name: 'Office Operations',
    prefix: 'DOPS',
    color: '#0284c7',
    priority: 'LOW',
    departments: ['Operations'],
    client: null,
    start: -120,
    due: 90,
    tasks: [
      'Vendor contract renewal',
      'Laptop inventory',
      'Onboarding checklist',
      'Monthly expense review',
      'Meeting room booking rules',
      'Fire drill plan',
      'Policy handbook update',
      'Parking allocation',
      'Insurance paperwork',
      'Team lunch plan',
      'Visitor register',
      'Access card audit',
      'Internet backup line',
      'Stationery order',
      'Quarterly planning day',
    ],
  },
];
const LABELS: Array<[string, string]> = [
  ['Bug', '#dc2626'],
  ['Feature', '#4f46e5'],
  ['Client', '#0d9488'],
  ['Quick win', '#65a30d'],
  ['Blocked', '#d97706'],
  ['Research', '#0284c7'],
];
const CLIENTS: Array<[string, string]> = [
  ['Northwind Traders', 'Helen Moss'],
  ['Lakeside Clinics', 'Dr. Adam Reed'],
  ['Bright Foods', 'Nina Patel'],
];
const IDEAS: Array<[string, string, string]> = [
  ['Customer referral rewards', 'DISCUSSION', 'HIGH'],
  ['Weekly demo hour', 'CAPTURED', 'LOW'],
  ['Self-service invoice download', 'REVIEW', 'HIGH'],
  ['Dark mode for the portal', 'APPROVED', 'MEDIUM'],
  ['Onboarding video series', 'PLANNED', 'MEDIUM'],
  ['Shared template library', 'CAPTURED', 'MEDIUM'],
  ['Voice notes on tasks', 'DISCUSSION', 'LOW'],
  ['Monthly client newsletter', 'PLANNED', 'HIGH'],
];
const COMMENTS = [
  'Started on this today.',
  'Can you share the latest file?',
  'Looks good to me.',
  'Waiting for the client to confirm.',
  'I moved the date by one day.',
  'Please review when you have time.',
  'Done, ready for a check.',
];

function assertLocal(): void {
  const url = process.env.DATABASE_URL || '';
  if (process.env.NODE_ENV === 'production' || !/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error('Demo data is only for a local database.');
  }
}

async function seedPeople(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const [name] of PEOPLE) out.set(name, id(`user:${name}`));
  await prisma.user.createMany({
    data: PEOPLE.map(([name]) => ({
      id: out.get(name)!,
      displayName: name,
      status: 'ACTIVE',
      onboardingCompletedAt: new Date(),
      lastActiveAt: at(-int(0, 3)),
    })),
    skipDuplicates: true,
  });
  return out;
}

async function seedWorkspace(
  ws: { id: string; name: string; ownerId: string },
  people: Map<string, string>,
): Promise<void> {
  const k = (s: string): string => id(`${ws.id}:${s}`);
  const w = { workspaceId: ws.id };
  const owner = ws.ownerId;
  seed = 20261201 + ws.name.length;

  if (await prisma.project.findFirst({ where: { id: k('project:DWEB') } })) {
    console.log(`${ws.name}: demo data is already there.`);
    return;
  }
  const roles = new Map(
    (
      await prisma.role.findMany({
        where: { scope: 'WORKSPACE', workspaceId: null, isSystemRole: true },
      })
    ).map((r) => [r.key, r.id]),
  );
  const statuses = await prisma.taskStatus.findMany({
    where: { ...w, projectId: null },
    orderBy: { sortOrder: 'asc' },
  });
  const status = (name: string, category: string): string =>
    (statuses.find((s) => s.name === name) ?? statuses.find((s) => s.category === category))!.id;
  const S = {
    todo: status('To Do', 'NOT_STARTED'),
    backlog: status('Backlog', 'NOT_STARTED'),
    doing: status('In Progress', 'ACTIVE'),
    review: status('In Review', 'ACTIVE'),
    done: status('Done', 'DONE'),
    cancelled: status('Cancelled', 'CANCELLED'),
  };

  // Names that exist already are the owner's own records and are never reused or changed
  const dept = new Map<string, string>();
  for (const [name, code, color, manager] of DEPARTMENTS) {
    const taken = await prisma.department.findFirst({ where: { ...w, name } });
    dept.set(name, k(`dept:${name}`));
    await prisma.department.create({
      data: {
        id: dept.get(name)!,
        ...w,
        name: taken ? `${name} (Demo)` : name,
        code,
        color,
        managerId: people.get(manager)!,
        createdBy: owner,
        description: `${name} team`,
      },
    });
  }
  const label = new Map<string, string>();
  for (const [name, color] of LABELS) {
    const own = await prisma.label.findFirst({ where: { ...w, name } });
    label.set(name, own?.id ?? k(`label:${name}`));
    if (!own) await prisma.label.create({ data: { id: label.get(name)!, ...w, name, color } });
  }

  let n = 0;
  for (const [name, role, memberType, department, designation] of PEOPLE) {
    n++;
    const userId = people.get(name)!;
    const manager = DEPARTMENTS.find((d) => d[0] === department)![3];
    const reportingManagerId = manager === name ? owner : people.get(manager)!;
    const base = { departmentId: dept.get(department)!, designation, reportingManagerId };
    await prisma.workspaceMembership.create({
      data: {
        id: k(`member:${name}`),
        ...w,
        userId,
        roleId: roles.get(role)!,
        memberType,
        ...base,
        employeeCode: `DEMO-${String(n).padStart(3, '0')}`,
        joinedAt: at(-int(120, 700)),
        lastActiveAt: at(-int(0, 4)),
      },
    });
    await prisma.employee.create({
      data: {
        id: k(`employee:${name}`),
        ...w,
        userId,
        membershipId: k(`member:${name}`),
        employeeCode: `DEMO-${String(n).padStart(3, '0')}`,
        fullName: name,
        ...base,
        joiningDate: at(-int(120, 700)),
      },
    });
    await prisma.departmentMember.create({
      data: {
        departmentId: dept.get(department)!,
        userId,
        departmentRole: manager === name ? 'HEAD' : 'MEMBER',
        addedBy: owner,
      },
    });
  }
  if (!(await prisma.workingCalendar.findFirst({ where: { ...w, userId: null } }))) {
    await prisma.workingCalendar.create({
      data: { id: k('calendar'), ...w, dailyCapacityMinutes: 480, workingDays: '[1,2,3,4,5]' },
    });
  }

  for (const [name, contact] of CLIENTS) {
    await prisma.client.create({
      data: {
        id: k(`client:${name}`),
        ...w,
        name,
        companyName: name,
        contactPerson: contact,
        designation: 'Main contact',
        createdBy: owner,
      },
    });
  }

  const byDept = (d: string): string[] =>
    PEOPLE.filter((p) => p[3] === d).map((p) => people.get(p[0])!);
  for (const p of PROJECTS) {
    const projectId = k(`project:${p.prefix}`);
    const team = Array.from(
      new Set(p.departments.flatMap(byDept).concat(people.get('Emily Carter')!)),
    );
    const assignable = [...team, owner, owner];
    const milestones = ['Plan', 'Build', 'Launch'].map((title, i) => ({
      id: k(`ms:${p.prefix}:${title}`),
      title,
      date: p.start + ((p.due - p.start) * (i + 1)) / 3,
    }));
    await prisma.project.create({
      data: {
        id: projectId,
        ...w,
        name: p.name,
        slug: `demo-${p.prefix.toLowerCase()}`,
        identifierPrefix: p.prefix,
        color: p.color,
        description: `Demo project: ${p.name}.`,
        ownerId: owner,
        createdBy: owner,
        priority: p.priority,
        visibility: 'PUBLIC',
        progressStatus: p.due < 20 ? 'AT_RISK' : 'ON_TRACK',
        startDate: at(p.start),
        dueDate: at(p.due),
        estimatedHours: 240,
        taskCounter: p.tasks.length,
        members: {
          create: [
            { ...w, userId: owner, role: 'OWNER', addedBy: owner },
            ...team.map((userId) => ({
              ...w,
              userId,
              role: userId === people.get('Emily Carter') ? 'MANAGER' : 'MEMBER',
              addedBy: owner,
            })),
          ],
        },
        departments: {
          create: p.departments.map((d) => ({
            ...w,
            departmentId: dept.get(d)!,
            assignedBy: owner,
          })),
        },
        taskGroups: {
          create: ['Planning', 'Delivery'].map((name, i) => ({
            id: k(`group:${p.prefix}:${name}`),
            ...w,
            name,
            sortOrder: i,
            createdBy: owner,
          })),
        },
        taskLists: {
          create: [
            {
              id: k(`list:${p.prefix}`),
              ...w,
              name: 'General Tasks',
              icon: '📋',
              color: p.color,
              createdBy: owner,
            },
          ],
        },
        milestones: {
          create: milestones.map((m) => ({
            id: m.id,
            ...w,
            title: m.title,
            targetDate: at(m.date),
            status: m.date < -5 ? 'COMPLETED' : m.date < 10 ? 'IN_PROGRESS' : 'UPCOMING',
            completionDate: m.date < -5 ? at(m.date) : null,
            progress: m.date < -5 ? 100 : 40,
            createdBy: owner,
          })),
        },
        ...(p.client
          ? {
              projectClients: {
                create: [
                  {
                    ...w,
                    clientId: k(`client:${p.client}`),
                    status: 'INVITED',
                    permissionsJson: '{}',
                    addedBy: owner,
                  },
                ],
              },
            }
          : {}),
      },
    });

    let done = 0;
    for (let i = 0; i < p.tasks.length; i++) {
      const taskId = k(`task:${p.prefix}:${i}`);
      const fate =
        i < 5
          ? 'done'
          : i < 8
            ? pick(['doing', 'done'] as const)
            : i === 14
              ? 'cancelled'
              : pick(['doing', 'review', 'todo', 'todo', 'backlog'] as const);
      const created = -int(20, 55);
      const due =
        fate === 'done'
          ? -int(1, 18)
          : fate === 'cancelled'
            ? -int(2, 10)
            : pick([-12, -6, -3, -1, 0, 0, 1, 2, 4, 6, 9, 15, 24]);
      const finished =
        fate === 'done' ? at(due + pick([-3, -2, -1, -1, 0, 2, 4]), int(8, 16)) : null;
      if (finished && finished.getTime() > now) finished.setTime(now - 3_600_000);
      if (fate === 'done') done++;
      const who = Array.from(
        new Set([pick(assignable), ...(rnd() < 0.3 ? [pick(assignable)] : [])]),
      );
      const unassigned = fate === 'backlog' && rnd() < 0.5;
      const approval = i % 6 === 2;
      const items = i % 3 === 0 ? ['Prepare', 'Review', 'Publish', 'Tell the team'] : [];
      const doneItems = fate === 'done' ? items.length : int(0, items.length);
      const departmentId = dept.get(pick(p.departments))!;
      const creator = rnd() < 0.6 ? owner : people.get('Emily Carter')!;
      await prisma.task.create({
        data: {
          id: taskId,
          ...w,
          projectId,
          taskListId: k(`list:${p.prefix}`),
          taskGroupId: k(`group:${p.prefix}:${i < 6 ? 'Planning' : 'Delivery'}`),
          milestoneId: milestones[Math.min(2, Math.floor(i / 5))].id,
          taskNumber: i + 1,
          taskKey: `${p.prefix}-${i + 1}`,
          title: p.tasks[i],
          description: `${p.tasks[i]} for ${p.name}.`,
          statusId: S[fate],
          priority: pick(['LOW', 'MEDIUM', 'MEDIUM', 'HIGH', 'URGENT']),
          createdBy: creator,
          ownerId: creator,
          departmentId,
          startDate: at(created + 2, 9),
          dueDate: i === 13 ? null : at(due, 17),
          completedAt: finished,
          estimatedMinutes: i % 7 === 6 ? null : int(2, 16) * 30,
          progress:
            fate === 'done' ? 100 : fate === 'doing' ? int(20, 70) : fate === 'review' ? 90 : 0,
          sortOrder: i,
          sourceModule: MARK,
          createdAt: at(created, 9),
          untilDone: i === 10,
          requiresApproval: approval,
          approvalStatus: approval
            ? fate === 'done'
              ? 'APPROVED'
              : fate === 'review'
                ? 'PENDING'
                : 'NONE'
            : 'NONE',
          primaryAssigneeId: unassigned ? null : who[0],
          assignedById: unassigned ? null : creator,
          assignedAt: unassigned ? null : at(created + 1),
          ...(unassigned
            ? {}
            : {
                assignments: {
                  create: who.map((userId) => ({
                    ...w,
                    userId,
                    assignedBy: creator,
                    assignedAt: at(created + 1),
                  })),
                },
              }),
          departments: { create: [{ ...w, departmentId, assignedBy: creator }] },
          watchers: { create: [{ ...w, userId: owner }] },
          labels: { create: [{ labelId: label.get(pick(LABELS)[0])! }] },
          ...(items.length
            ? {
                checklists: {
                  create: [
                    {
                      ...w,
                      title: 'Checklist',
                      items: {
                        create: items.map((title, x) => ({
                          title,
                          sortOrder: x,
                          isCompleted: x < doneItems,
                          completedAt: x < doneItems ? at(-1) : null,
                          completedBy: x < doneItems ? who[0] : null,
                        })),
                      },
                    },
                  ],
                },
              }
            : {}),
          ...(i % 2 === 0
            ? {
                comments: {
                  create: Array.from({ length: int(1, 3) }, () => ({
                    ...w,
                    authorId: pick(assignable),
                    content: pick(COMMENTS),
                    createdAt: at(-int(0, 15), int(8, 17)),
                  })),
                },
              }
            : {}),
          activities: {
            create: [
              { ...w, actorId: creator, activityType: 'task.created', createdAt: at(created, 9) },
              ...(finished
                ? [{ ...w, actorId: who[0], activityType: 'task.completed', createdAt: finished }]
                : []),
              ...(i === 3
                ? [
                    {
                      ...w,
                      actorId: creator,
                      activityType: 'task.reopened',
                      createdAt: at(created + 8),
                    },
                  ]
                : []),
            ],
          },
          ...(unassigned || fate === 'todo' || fate === 'backlog'
            ? {}
            : {
                timeEntries: {
                  create: Array.from({ length: int(1, 4) }, () => {
                    const start = at(-int(1, 28), int(8, 15), pick([0, 15, 30]));
                    const seconds = int(2, 9) * 900;
                    return {
                      ...w,
                      userId: pick(who),
                      startedAt: start,
                      endedAt: new Date(start.getTime() + seconds * 1000),
                      durationSeconds: seconds,
                      entryType: pick(['TIMER', 'TIMER', 'MANUAL']),
                      isBillable: Boolean(p.client) && rnd() < 0.7,
                      description: 'Demo work session',
                      createdAt: start,
                    };
                  }),
                },
              }),
        },
      });
      if (approval && (fate === 'done' || fate === 'review')) {
        const submitted = at(due - 4, 11);
        const decided = new Date(submitted.getTime() + int(3, 40) * 3_600_000);
        const revised = i % 4 === 0 && fate === 'done';
        await prisma.approvalRequest.create({
          data: {
            id: k(`approval:${taskId}`),
            ...w,
            taskId,
            requestedById: who[0],
            title: `Approve: ${p.tasks[i]}`,
            projectId,
            departmentId,
            entityId: taskId,
            requestedAt: submitted,
            submissionVersion: revised ? 2 : 1,
            status: fate === 'done' ? 'APPROVED' : 'PENDING',
            resolvedAt: fate === 'done' ? decided : null,
            resolvedById: fate === 'done' ? owner : null,
            submissions: {
              create: [
                { version: 1, submittedById: who[0], submittedAt: submitted },
                ...(revised
                  ? [
                      {
                        version: 2,
                        submittedById: who[0],
                        submittedAt: new Date(submitted.getTime() + 7_200_000),
                      },
                    ]
                  : []),
              ],
            },
            ...(fate === 'done'
              ? {
                  decisions: {
                    create: [
                      ...(revised
                        ? [
                            {
                              stageIndex: 1,
                              approverId: owner,
                              decision: 'REQUEST_CHANGES',
                              submissionVersion: 1,
                              revisionInstructions: 'Please add the final numbers.',
                              decidedAt: new Date(submitted.getTime() + 3_600_000),
                            },
                          ]
                        : []),
                      {
                        stageIndex: 1,
                        approverId: owner,
                        decision: 'APPROVE',
                        submissionVersion: revised ? 2 : 1,
                        decidedAt: decided,
                      },
                    ],
                  },
                }
              : {}),
          },
        });
      }
    }
    await prisma.project.update({
      where: { id: projectId },
      data: { progress: Math.round((done / (p.tasks.length - 1)) * 100) },
    });
  }

  // Recurring series. Paused, so the data does not grow by itself; resume one in the app to see it work
  for (const [i, title] of ['Weekly team report', 'Monthly backup check'].entries()) {
    const projectId = k('project:DOPS');
    const make = (
      key: string,
      extra: Partial<Prisma.TaskUncheckedCreateInput>,
    ): Prisma.TaskUncheckedCreateInput => ({
      id: k(key),
      ...w,
      projectId,
      taskListId: k('list:DOPS'),
      taskNumber: 100,
      taskKey: '',
      title,
      statusId: S.todo,
      createdBy: owner,
      ownerId: owner,
      assignedById: owner,
      primaryAssigneeId: people.get('Emily Carter')!,
      sourceModule: MARK,
      ...extra,
    });
    const ruleId = k(`rule:${i}`);
    await prisma.task.create({
      data: make(`rec:${i}`, {
        taskNumber: 100 + i * 10,
        taskKey: `DOPS-${100 + i * 10}`,
        createdAt: at(-50),
      }),
    });
    await prisma.recurrenceRule.create({
      data: {
        id: ruleId,
        ...w,
        sourceTaskId: k(`rec:${i}`),
        recurrenceType: i ? 'MONTHLY' : 'WEEKLY',
        startsAt: at(-50),
        nextOccurrenceAt: at(i ? 20 : 5),
        occurrenceCount: 4,
        status: 'PAUSED',
      },
    });
    for (let x = 1; x <= 4; x++) {
      const finished = x <= 2;
      const occ = k(`rec:${i}:${x}`);
      await prisma.task.create({
        data: make(`rec:${i}:${x}`, {
          taskNumber: 100 + i * 10 + x,
          taskKey: `DOPS-${100 + i * 10 + x}`,
          statusId: finished ? S.done : S.todo,
          dueDate: at(-28 + x * 7, 17),
          completedAt: finished ? at(-28 + x * 7 - (x - 1), 15) : null,
          progress: finished ? 100 : 0,
          isRecurrenceOccurrence: true,
          recurrenceSeriesId: ruleId,
          recurrenceOccurrenceIndex: x,
          createdAt: at(-30 + x * 7),
        }),
      });
      await prisma.taskAssignment.create({
        data: { ...w, taskId: occ, userId: people.get('Emily Carter')!, assignedBy: owner },
      });
      await prisma.taskOccurrence.create({
        data: {
          ...w,
          recurrenceRuleId: ruleId,
          taskId: occ,
          occurrenceIndex: x,
          scheduledFor: at(-28 + x * 7),
        },
      });
    }
  }
  await prisma.project.update({ where: { id: k('project:DOPS') }, data: { taskCounter: 120 } });

  // The owner's own private tasks
  for (const [i, title] of [
    'Prepare board notes',
    'Book dentist appointment',
    'Read the finance summary',
  ].entries()) {
    await prisma.task.create({
      data: {
        id: k(`private:${i}`),
        ...w,
        taskNumber: 900 + i,
        taskKey: `DEMO-${i + 1}`,
        title,
        statusId: i === 2 ? S.done : S.todo,
        completedAt: i === 2 ? at(-1) : null,
        createdBy: owner,
        ownerId: owner,
        primaryAssigneeId: owner,
        assignedById: owner,
        dueDate: at(i * 2 - 1, 17),
        sourceModule: MARK,
        createdAt: at(-6),
        assignments: { create: [{ ...w, userId: owner, assignedBy: owner }] },
      },
    });
  }

  for (let d = 1; d <= 21; d++) {
    const day = new Date(now - d * DAY);
    day.setUTCHours(0, 0, 0, 0);
    if ([0, 6].includes(day.getUTCDay())) continue;
    await prisma.attendanceRecord.createMany({
      data: PEOPLE.map(([name]) => {
        const state = rnd() < 0.82 ? 'PRESENT' : pick(['LATE', 'ABSENT', 'ON_LEAVE', 'HALF_DAY']);
        const there = !['ABSENT', 'ON_LEAVE'].includes(state);
        const minutes = state === 'HALF_DAY' ? 240 : int(440, 520);
        const start = new Date(
          day.getTime() + (state === 'LATE' ? 10.2 : 9) * 3_600_000 + int(0, 12) * 60_000,
        );
        return {
          id: k(`att:${name}:${day.toISOString().slice(0, 10)}`),
          ...w,
          employeeId: k(`employee:${name}`),
          userId: people.get(name)!,
          date: day,
          status: state,
          checkInAt: there ? start : null,
          checkOutAt: there ? new Date(start.getTime() + minutes * 60_000) : null,
          workMinutes: there ? minutes : 0,
        };
      }),
      skipDuplicates: true,
    });
  }
  for (const [i, name] of [
    'Sara Khan',
    'Rohan Das',
    'Lena Fischer',
    'Yusuf Ali',
    'Carlos Ruiz',
  ].entries()) {
    const state = (['APPROVED', 'PENDING', 'PENDING', 'REJECTED', 'APPROVED'] as const)[i];
    await prisma.leaveRequest.create({
      data: {
        id: k(`leave:${i}`),
        ...w,
        employeeId: k(`employee:${name}`),
        userId: people.get(name)!,
        leaveType: pick(['ANNUAL', 'SICK', 'CASUAL']),
        startDate: at(i * 3 + 4, 0),
        endDate: at(i * 3 + 5, 0),
        totalDays: 2,
        reason: 'Demo leave request',
        status: state,
        reviewedById: state === 'PENDING' ? null : owner,
        reviewedAt: state === 'PENDING' ? null : at(-1),
      },
    });
  }

  await prisma.ideaStage.createMany({
    data: DEFAULT_IDEA_STAGES.map((s, i) => ({
      ...w,
      ...s,
      key: s.kind,
      position: (i + 1) * 1024,
    })),
    skipDuplicates: true,
  });
  const stages = new Map(
    (await prisma.ideaStage.findMany({ where: w })).map((s) => [s.kind, s.id]),
  );
  for (const [i, [title, kind, priority]] of IDEAS.entries()) {
    await prisma.workspaceIdea.create({
      data: {
        id: k(`idea:${i}`),
        ...w,
        authorId: people.get(PEOPLE[i][0])!,
        title,
        description: `${title}: a demo idea.`,
        priority,
        priorityRank: { LOW: 1, MEDIUM: 2, HIGH: 3, URGENT: 4 }[priority] ?? 2,
        stageId: stages.get(kind) ?? null,
        status: STATUS_BY_STAGE_KIND[kind as 'CAPTURED'],
        position: (i + 1) * 1024,
        visibility: 'WORKSPACE',
        tags: '["demo"]',
      },
    });
  }
  for (let i = 0; i < 6; i++) {
    const t = i + 6;
    await prisma.notification.create({
      data: {
        id: k(`note:${i}`),
        recipientUserId: owner,
        ...w,
        actorId: people.get(PEOPLE[i][0])!,
        type: 'COMMENT',
        category: 'COMMENT',
        resourceType: 'task',
        resourceId: k(`task:DWEB:${t}`),
        title: `${PEOPLE[i][0]} commented`,
        body: `On "${PROJECTS[0].tasks[t]}"`,
        deduplicationKey: `demo:${ws.id}:${i}`,
        createdAt: at(-i, 11),
      },
    });
  }
  console.log(`${ws.name}: demo data added.`);
}

async function removeDemo(ws: { id: string; name: string }): Promise<void> {
  const k = (s: string): string => id(`${ws.id}:${s}`);
  const w = { workspaceId: ws.id };
  const ids = (keys: string[]): { id: { in: string[] } } => ({ id: { in: keys.map(k) } });
  await prisma.task.deleteMany({ where: { ...w, sourceModule: MARK } });
  await prisma.project.deleteMany({
    where: { ...w, ...ids(PROJECTS.map((p) => `project:${p.prefix}`)) },
  });
  await prisma.workspaceIdea.deleteMany({
    where: { ...w, ...ids(IDEAS.map((_, i) => `idea:${i}`)) },
  });
  await prisma.client.deleteMany({ where: { ...w, ...ids(CLIENTS.map((c) => `client:${c[0]}`)) } });
  await prisma.attendanceRecord.deleteMany({
    where: { ...w, employeeId: { in: PEOPLE.map((p) => k(`employee:${p[0]}`)) } },
  });
  await prisma.employee.deleteMany({
    where: { ...w, ...ids(PEOPLE.map((p) => `employee:${p[0]}`)) },
  });
  await prisma.workspaceMembership.deleteMany({
    where: { ...w, ...ids(PEOPLE.map((p) => `member:${p[0]}`)) },
  });
  await prisma.department.deleteMany({
    where: { ...w, ...ids(DEPARTMENTS.map((d) => `dept:${d[0]}`)) },
  });
  await prisma.label.deleteMany({ where: { ...w, ...ids(LABELS.map((l) => `label:${l[0]}`)) } });
  await prisma.workingCalendar.deleteMany({ where: { ...w, ...ids(['calendar']) } });
  await prisma.notification.deleteMany({
    where: { ...w, ...ids([0, 1, 2, 3, 4, 5].map((i) => `note:${i}`)) },
  });
  console.log(`${ws.name}: demo data removed.`);
}

async function main(): Promise<void> {
  assertLocal();
  const spaces = await prisma.workspace.findMany({
    where: { type: { not: 'PERSONAL' }, status: 'ACTIVE', deletedAt: null },
    select: { id: true, name: true, ownerId: true },
  });
  if (process.argv.includes('--remove')) {
    for (const ws of spaces) await removeDemo(ws);
    await prisma.user.deleteMany({
      where: { id: { in: PEOPLE.map(([name]) => id(`user:${name}`)) } },
    });
    return;
  }
  const people = await seedPeople();
  for (const ws of spaces) await seedWorkspace(ws, people);
}

main()
  .catch((e) => {
    console.error((e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
