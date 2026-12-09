import { Prisma } from '@prisma/client';
import { dateKeyToUtcDate } from '../../modules/hrms/domain/workforce-calculator';
import {
  DEFAULT_CRITERIA_TEMPLATE,
  DEFAULT_RATING_SCALE,
} from '../../modules/hrms/services/hrms-performance.service';
import { DEFAULT_RECRUITMENT_STAGES } from '../../modules/hrms/services/hrms-recruitment.service';
import { addDays, istAt, keyId, rngFor, WorkspaceContext } from './context';
import { FIRST_NAMES, SURNAMES, SYNTHETIC_EMAIL_DOMAIN } from './names';
import { OrgPlan } from './plan-org';
import { PlannedLeave } from './plan-time';
import { WorkPlan } from './plan-work';
import { TableSet } from './tables';

const dec = (n: number) => new Prisma.Decimal(Math.round(n * 100) / 100);

/** Industry asset kinds → the app's asset categories. */
const ASSET_CATEGORY: Record<string, string> = {
  LAPTOP: 'LAPTOP',
  MONITOR: 'MONITOR',
  PHONE: 'MOBILE_DEVICE',
  TABLET: 'MOBILE_DEVICE',
  DEVICE: 'EQUIPMENT',
  EQUIPMENT: 'EQUIPMENT',
  TOOL: 'EQUIPMENT',
  SAFETY: 'EQUIPMENT',
  VEHICLE: 'VEHICLE',
  UNIFORM: 'OTHER',
};

/** Expenses, assets, helpdesk, recruitment, performance, skills, learning; then the owner's inbox, views and dashboard. */
export function planHrmsAndExperience(
  ctx: WorkspaceContext,
  org: OrgPlan,
  leaves: PlannedLeave[],
  work: WorkPlan,
  t: TableSet,
): Record<string, number> {
  const def = ctx.industry;
  const w = { workspaceId: ctx.workspaceId };
  const owner = ctx.ownerUserId;
  const anchor = org.anchorKey;
  const active = org.employees.filter((e) => !e.exitKey);
  const stats: Record<string, number> = {};

  // Expense claims: field and senior people claim more often
  let claimNo = 0;
  for (const e of org.employees) {
    const r = rngFor(ctx, `expense:${e.index}`);
    const n = Math.round(
      r.around(e.workMode === 'FIELD' ? 2.2 : e.level <= 1 ? 1.4 : 0.5, 0.8, 0, 4) *
        (ctx.size.days / 180),
    );
    for (let k = 0; k < n; k++) {
      const key = addDays(org.windowStartKey, r.int(1, ctx.size.days - 1));
      if (key < e.joinKey || (e.exitKey && key > e.exitKey)) continue;
      const cat = r.pick(ctx.expenseCategories);
      const recent = key > addDays(anchor, -10);
      const status = recent
        ? r.weighted([
            ['PENDING_APPROVAL', 0.7],
            ['APPROVED', 0.3],
          ] as const)
        : r.weighted([
            ['REIMBURSED', 0.62],
            ['APPROVED', 0.18],
            ['REJECTED', 0.08],
            ['PENDING_APPROVAL', 0.12],
          ] as const);
      const amount =
        cat.code === 'ACCOMMODATION'
          ? r.int(1800, 6500)
          : cat.code === 'TRAVEL'
            ? r.int(250, 9500)
            : cat.code === 'INTERNET'
              ? r.int(499, 1199)
              : cat.code === 'MEDICAL'
                ? r.int(400, 6000)
                : r.int(180, 2800);
      claimNo++;
      const submitted = istAt(key, '19:00', r.int(0, 180));
      t.add('hrmsExpenseClaim', {
        id: keyId(ctx, `expense:${e.index}:${k}`),
        ...w,
        claimNumber: `EXP-${anchor.slice(0, 4)}-${String(claimNo).padStart(5, '0')}`,
        employeeId: e.employeeId,
        userId: e.userId,
        categoryId: cat.id,
        title: r.pick(def.expenseExamples),
        description: `${cat.name} on ${key}`,
        expenseDate: dateKeyToUtcDate(key),
        currency: 'INR',
        amount: dec(amount),
        approvedAmount: ['APPROVED', 'REIMBURSED'].includes(status) ? dec(amount) : null,
        status,
        reviewedById: ['APPROVED', 'REIMBURSED', 'REJECTED'].includes(status)
          ? e.managerUserId
          : null,
        reviewedAt: ['APPROVED', 'REIMBURSED', 'REJECTED'].includes(status)
          ? new Date(submitted.getTime() + r.int(10, 72) * 3_600_000)
          : null,
        reviewComment:
          status === 'REJECTED' ? 'Receipt missing — please resubmit with the bill.' : null,
        reimbursedAt:
          status === 'REIMBURSED'
            ? new Date(submitted.getTime() + r.int(5, 20) * 86_400_000)
            : null,
        paymentReference: status === 'REIMBURSED' ? `NEFT${r.int(10_000_000, 99_999_999)}` : null,
        createdAt: submitted,
      });
    }
  }
  stats.expenseClaims = claimNo;

  // Assets: one item for most people; leavers have returned theirs
  let tag = 0;
  for (const e of org.employees) {
    const r = rngFor(ctx, `asset:${e.index}`);
    if (!r.chance(e.level <= 2 ? 0.85 : 0.55)) continue;
    const a = r.pick(def.assetTypes);
    tag++;
    const assetId = keyId(ctx, `asset:${e.index}`);
    const returned = Boolean(e.exitKey);
    const assignedKey =
      e.joinKey > org.windowStartKey ? e.joinKey : addDays(org.windowStartKey, -r.int(30, 600));
    t.add('hrmsAsset', {
      id: assetId,
      ...w,
      assetTag: `AST-${String(tag).padStart(4, '0')}`,
      name: a.name,
      category: ASSET_CATEGORY[a.category] || 'OTHER',
      brand: a.brand,
      serialNumber: `SN${r.int(100000, 999999)}${String.fromCharCode(65 + r.int(0, 25))}`,
      purchaseDate: dateKeyToUtcDate(addDays(assignedKey, -r.int(5, 60))),
      warrantyExpiry: dateKeyToUtcDate(addDays(assignedKey, 730)),
      valueAmount: a.value ? dec(a.value) : null,
      currency: 'INR',
      condition: r.pick(['NEW', 'GOOD', 'GOOD', 'FAIR']),
      status: returned ? 'AVAILABLE' : 'ASSIGNED',
      currentEmployeeId: returned ? null : e.employeeId,
      branchId: e.branchId,
    });
    t.add('hrmsAssetAssignment', {
      id: keyId(ctx, `asset-assign:${e.index}`),
      ...w,
      assetId,
      employeeId: e.employeeId,
      actionType: returned ? 'RETURNED' : 'ASSIGNED',
      assignedAt: istAt(assignedKey, '11:00'),
      assignedCondition: 'GOOD',
      returnedAt: returned ? istAt(e.exitKey!, '16:00') : null,
      returnedCondition: returned ? 'GOOD' : null,
      assignedById: owner,
      receivedById: returned ? owner : null,
      acknowledgedAt: istAt(assignedKey, '12:00'),
    });
  }
  stats.assets = tag;

  // Helpdesk tickets
  let ticketNo = 0;
  for (const e of active) {
    const r = rngFor(ctx, `ticket:${e.index}`);
    if (!r.chance(0.16 * (ctx.size.days / 180) + 0.04)) continue;
    const key = addDays(anchor, -r.int(0, Math.max(1, ctx.size.days - 1)));
    if (key < e.joinKey) continue;
    ticketNo++;
    const status =
      key > addDays(anchor, -5)
        ? r.pick(['OPEN', 'IN_PROGRESS'])
        : r.weighted([
            ['RESOLVED', 0.65],
            ['CLOSED', 0.2],
            ['IN_PROGRESS', 0.1],
            ['OPEN', 0.05],
          ] as const);
    const created = istAt(key, '12:00', r.int(-120, 240));
    t.add('hrmsHelpdeskTicket', {
      id: keyId(ctx, `ticket:${e.index}`),
      ...w,
      ticketNumber: `HD-${String(ticketNo).padStart(4, '0')}`,
      employeeId: e.employeeId,
      category: r.pick([
        'IT_ASSET',
        'HR_QUERY',
        'PAYROLL_QUERY',
        'LETTER_REQUEST',
        'BENEFITS',
        'FACILITIES',
        'OTHER',
      ]),
      subject: r.pick(def.helpdeskSubjects),
      description: 'Raised from the employee self-service portal.',
      priority: r.pick(['LOW', 'MEDIUM', 'MEDIUM', 'HIGH']),
      slaDueAt: new Date(created.getTime() + 48 * 3_600_000),
      status,
      resolvedAt: ['RESOLVED', 'CLOSED'].includes(status)
        ? new Date(created.getTime() + r.int(4, 70) * 3_600_000)
        : null,
      resolutionNotes: ['RESOLVED', 'CLOSED'].includes(status)
        ? 'Resolved by HR. Employee informed.'
        : null,
      createdAt: created,
    });
  }
  stats.helpdeskTickets = ticketNo;

  // Recruitment: openings with candidates moving through the app's default stages
  const stages = DEFAULT_RECRUITMENT_STAGES;
  let cand = 0;
  def.openings.forEach((title, oi) => {
    const r = rngFor(ctx, `opening:${oi}`);
    const dept =
      org.departments.find((d) =>
        d.def.roles.some((role) => title.toLowerCase().includes(role.toLowerCase().split(' ')[0])),
      ) || org.departments[oi % org.departments.length];
    const openingId = keyId(ctx, `opening:${oi}`);
    const published = addDays(anchor, -r.int(10, Math.max(12, Math.min(75, ctx.size.days))));
    const hm = org.employees.find((e) => e.departmentId === dept.id && e.level === 0);
    t.add('hrmsJobOpening', {
      id: openingId,
      ...w,
      openingCode: `JOB-${String(oi + 1).padStart(3, '0')}`,
      title,
      departmentId: dept.id,
      branchId: org.branches[oi % org.branches.length].id,
      employmentType: 'FULL_TIME',
      workMode: dept.def.workMode === 'FIELD' ? 'ON_SITE' : dept.def.workMode,
      locationText: org.branches[oi % org.branches.length].city.name,
      description: `${def.name} is hiring a ${title} for the ${dept.def.name} team.`,
      requirements:
        '2+ years of relevant experience. Good communication. Willing to work in shifts where applicable.',
      vacancyCount: r.int(1, 4),
      minSalary: dec(r.int(2, 6) * 100_000),
      maxSalary: dec(r.int(7, 14) * 100_000),
      currency: 'INR',
      isPublic: false,
      pipelineStages: stages as unknown as Prisma.InputJsonValue,
      hiringManagerEmployeeId: hm?.employeeId ?? null,
      status: 'OPEN',
      publishedAt: istAt(published, '10:00'),
      createdById: owner,
      createdAt: istAt(published, '09:30'),
    });
    const n = Math.max(3, Math.round(r.int(5, 10) * Math.max(0.5, ctx.size.people)));
    for (let c = 0; c < n; c++) {
      const region = org.branches[0].city.region;
      const g = r.chance(0.5) ? 'M' : 'F';
      const first = r.pick(FIRST_NAMES[g][region]);
      const last = r.pick(SURNAMES[region]);
      cand++;
      const candidateId = keyId(ctx, `candidate:${oi}:${c}`);
      const stage = r.weighted([
        ['APPLIED', 0.3],
        ['SCREENING', 0.25],
        ['INTERVIEW', 0.2],
        ['ASSESSMENT', 0.08],
        ['OFFER', 0.07],
        ['REJECTED', 0.1],
      ] as const);
      const order = stages.find((s) => s.key === stage)!.order;
      const applied = addDays(
        published,
        r.int(
          1,
          Math.max(
            2,
            Math.min(40, Number((Date.parse(anchor) - Date.parse(published)) / 86_400_000)),
          ),
        ),
      );
      t.add('hrmsCandidate', {
        id: candidateId,
        ...w,
        fullName: `${first} ${last}`,
        email: `${first}.${last}.${oi}${c}@${SYNTHETIC_EMAIL_DOMAIN}`.toLowerCase(),
        currentCompany: r.pick([
          'Previous employer (confidential)',
          'Self-employed',
          'Fresher',
          'A regional competitor',
        ]),
        currentDesignation: title,
        experienceYears: dec(r.int(0, 12) + r.pick([0, 0.5])),
        location: org.branches[0].city.name,
        source: r.pick(['CAREERS_PORTAL', 'REFERRAL', 'LINKEDIN', 'AGENCY', 'DIRECT']),
        skills: r.sample(def.skills, 3) as unknown as Prisma.InputJsonValue,
      });
      t.add('hrmsCandidateApplication', {
        id: keyId(ctx, `application:${oi}:${c}`),
        ...w,
        openingId,
        candidateId,
        currentStage: stage,
        stageOrder: order,
        status: stage === 'REJECTED' ? 'REJECTED' : stage === 'OFFER' ? 'OFFERED' : 'ACTIVE',
        overallRating: order >= 2 ? dec(r.int(25, 48) / 10) : null,
        rejectionReason:
          stage === 'REJECTED' ? 'Profile does not match the role requirements.' : null,
        appliedAt: istAt(applied > anchor ? anchor : applied, '13:00'),
      });
    }
  });
  stats.candidates = cand;

  // Performance: one active half-year cycle with goals
  const cycleId = keyId(ctx, 'performance-cycle');
  const year = Number(anchor.slice(0, 4));
  const h2 = Number(anchor.slice(5, 7)) >= 4 && Number(anchor.slice(5, 7)) <= 9 ? 'H1' : 'H2';
  const cycleStart =
    h2 === 'H1'
      ? `${year}-04-01`
      : Number(anchor.slice(5, 7)) >= 10
        ? `${year}-10-01`
        : `${year - 1}-10-01`;
  const cycleEnd = addDays(cycleStart, 182);
  t.add('hrmsPerformanceCycle', {
    id: cycleId,
    ...w,
    code: `PERF-${cycleStart.slice(0, 7)}`,
    name: `${h2} Performance Cycle ${cycleStart.slice(0, 4)}`,
    cycleType: 'SEMI_ANNUAL',
    periodStart: dateKeyToUtcDate(cycleStart),
    periodEnd: dateKeyToUtcDate(cycleEnd),
    selfReviewDueDate: dateKeyToUtcDate(addDays(cycleEnd, 10)),
    managerReviewDueDate: dateKeyToUtcDate(addDays(cycleEnd, 20)),
    status: 'ACTIVE',
    ratingScaleJson: DEFAULT_RATING_SCALE as unknown as Prisma.InputJsonValue,
    criteriaTemplateJson: DEFAULT_CRITERIA_TEMPLATE as unknown as Prisma.InputJsonValue,
    includeTaskInsights: true,
    createdById: owner,
  });
  let goals = 0;
  for (const e of active) {
    const r = rngFor(ctx, `goals:${e.index}`);
    if (!r.chance(0.7)) continue;
    const n = r.int(1, 3);
    for (let g = 0; g < n; g++) {
      goals++;
      const progress = r.int(5, 95);
      t.add('hrmsEmployeeGoal', {
        id: keyId(ctx, `goal:${e.index}:${g}`),
        ...w,
        employeeId: e.employeeId,
        cycleId,
        goalType: g === 0 ? 'KPI' : r.pick(['OKR', 'DEVELOPMENT', 'KPI']),
        title:
          g === 0
            ? `Deliver ${e.departmentName} targets for ${h2}`
            : r.pick([
                `Complete ${r.pick(def.trainings)}`,
                'Reduce rework by 20%',
                'Improve on-time completion',
                'Mentor a new joiner',
                'Document two process SOPs',
              ]),
        weightPct: dec(g === 0 ? 50 : 25),
        progressPct: dec(progress),
        dueDate: dateKeyToUtcDate(cycleEnd),
        status: progress > 90 ? 'COMPLETED' : progress < 20 ? 'AT_RISK' : 'ON_TRACK',
        createdById: e.managerUserId,
      });
    }
  }
  stats.goals = goals;

  // Skills and learning
  const skillIds = def.skills.map((s, i) => {
    const id = keyId(ctx, `skill:${s}`);
    t.add('hrmsSkill', {
      id,
      ...w,
      code: `SK${String(i + 1).padStart(2, '0')}`,
      name: s,
      category: i % 3 === 2 ? 'DOMAIN' : 'TECHNICAL',
      maxLevel: 5,
    });
    return id;
  });
  let empSkills = 0;
  for (const e of active) {
    const r = rngFor(ctx, `skills:${e.index}`);
    for (const sid of r.sample(skillIds, r.int(1, 3))) {
      empSkills++;
      t.add('hrmsEmployeeSkill', {
        id: keyId(ctx, `emp-skill:${e.index}:${sid}`),
        ...w,
        employeeId: e.employeeId,
        skillId: sid,
        selfLevel: r.int(2, 5),
        assessedLevel: r.chance(0.6) ? r.int(2, 5) : null,
        targetLevel: r.int(3, 5),
      });
    }
  }
  stats.employeeSkills = empSkills;
  let enrollments = 0;
  def.trainings.forEach((title, ti) => {
    const programId = keyId(ctx, `training:${ti}`);
    const mandatory = ti === 0 || /safety|posh|kyc|gmp|child|bls/i.test(title);
    t.add('hrmsTrainingProgram', {
      id: programId,
      ...w,
      code: `TRN-${String(ti + 1).padStart(3, '0')}`,
      title,
      description: `${title} for ${def.name} staff.`,
      category: mandatory ? 'COMPLIANCE' : 'SKILL',
      deliveryMode: mandatory ? 'COMPLIANCE' : ti % 2 ? 'SELF_PACED' : 'INSTRUCTOR_LED',
      durationHours: dec(ti % 2 ? 3 : 6),
      isMandatory: mandatory,
      recurrenceMonths: mandatory ? 12 : null,
      status: 'ACTIVE',
    });
    for (const e of active) {
      const r = rngFor(ctx, `enroll:${ti}:${e.index}`);
      if (!mandatory && !r.chance(0.25)) continue;
      enrollments++;
      const progress = r.weighted([
        [100, 0.55],
        [r.int(10, 90), 0.3],
        [0, 0.15],
      ] as const);
      t.add('hrmsTrainingEnrollment', {
        id: keyId(ctx, `enroll:${ti}:${e.index}`),
        ...w,
        programId,
        employeeId: e.employeeId,
        assignedById: owner,
        isMandatory: mandatory,
        dueDate: dateKeyToUtcDate(addDays(anchor, r.int(-20, 45))),
        status: progress === 100 ? 'COMPLETED' : progress > 0 ? 'IN_PROGRESS' : 'ASSIGNED',
        progressPct: progress,
        score: progress === 100 ? dec(r.int(62, 98)) : null,
        completedAt:
          progress === 100
            ? istAt(addDays(anchor, -r.int(1, Math.max(2, ctx.size.days - 1))), '15:00')
            : null,
      });
    }
  });
  stats.trainingEnrollments = enrollments;

  // The owner's notification inbox: what needs attention, read and unread
  const notes: Prisma.NotificationCreateManyInput[] = [];
  const pendingLeaves = leaves.filter((l) => l.status === 'PENDING').slice(0, 10);
  for (const l of pendingLeaves) {
    notes.push({
      id: keyId(ctx, `note:leave:${l.id}`),
      recipientUserId: owner,
      ...w,
      eventKey: 'leave.requested',
      actorId: l.employee.userId,
      actorName: l.employee.fullName,
      type: 'LEAVE_REQUESTED',
      category: 'APPROVAL',
      channel: 'IN_APP',
      resourceType: 'LEAVE_REQUEST',
      resourceId: l.id,
      title: `${l.employee.fullName} requested ${l.days} day(s) of ${l.typeCode.toLowerCase()} leave`,
      body: `${l.startKey} to ${l.endKey}. Waiting for approval.`,
      deepLink: '/hrms/leave',
      sourceModule: 'HRMS',
      priority: 'MEDIUM',
      deduplicationKey: `demo:${ctx.seed}:${l.id}:note`,
      createdAt: istAt(addDays(l.startKey, -1), '10:00'),
    });
  }
  const r = rngFor(ctx, 'notes');
  for (const p of work.projects.slice(0, 6)) {
    notes.push({
      id: keyId(ctx, `note:project:${p.id}`),
      recipientUserId: owner,
      ...w,
      eventKey: 'task.overdue',
      type: 'TASK_OVERDUE',
      category: 'TASK_UPDATE',
      channel: 'IN_APP',
      resourceType: 'PROJECT',
      resourceId: p.id,
      title: `Overdue tasks in ${p.name}`,
      body: 'Some tasks have passed their due date. Review and reassign if needed.',
      deepLink: `/projects/${p.id}`,
      sourceModule: 'TASKS',
      priority: 'HIGH',
      deduplicationKey: `demo:${ctx.seed}:${p.id}:overdue`,
      readAt: r.chance(0.5) ? ctx.anchorAt : null,
      createdAt: istAt(addDays(anchor, -r.int(0, 6)), '09:05'),
    });
  }
  for (const e of org.employees.filter((x) => x.joinKey > addDays(anchor, -30)).slice(0, 6)) {
    notes.push({
      id: keyId(ctx, `note:joiner:${e.index}`),
      recipientUserId: owner,
      ...w,
      eventKey: 'employee.joined',
      type: 'EMPLOYEE_JOINED',
      category: 'HR',
      channel: 'IN_APP',
      resourceType: 'EMPLOYEE',
      resourceId: e.employeeId,
      title: `${e.fullName} joined ${e.departmentName}`,
      body: `${e.designation}, reporting to their department lead.`,
      deepLink: `/hrms/employees/${e.employeeId}`,
      sourceModule: 'HRMS',
      priority: 'LOW',
      deduplicationKey: `demo:${ctx.seed}:${e.employeeId}:joined`,
      readAt: ctx.anchorAt,
      createdAt: istAt(e.joinKey, '10:00'),
    });
  }
  notes.push({
    id: keyId(ctx, 'note:welcome'),
    recipientUserId: owner,
    ...w,
    eventKey: 'workspace.demo_ready',
    type: 'WORKSPACE_READY',
    category: 'MEMBERSHIP',
    channel: 'IN_APP',
    resourceType: 'WORKSPACE',
    resourceId: ctx.workspaceId,
    title: `${def.name} demo workspace is ready`,
    body: 'Fictional company with people, projects, attendance and HR records for product demos.',
    deepLink: '/dashboard',
    sourceModule: 'SYSTEM',
    priority: 'LOW',
    deduplicationKey: `demo:${ctx.seed}:${ctx.workspaceId}:ready`,
    createdAt: ctx.anchorAt,
  });
  for (const n of notes) t.add('notification', n);
  stats.notifications = notes.length;

  // Saved views on the busiest project, and a workspace dashboard
  const main = work.projects[0];
  if (main) {
    const views: Array<[string, string, object]> = [
      [
        'High priority',
        'BOARD',
        [{ id: 'f1', field: 'priority', operator: 'equals', value: 'HIGH' }],
      ],
      [
        'Open work',
        'LIST',
        [{ id: 'f1', field: 'statusCategory', operator: 'equals', value: 'ACTIVE' }],
      ],
      [
        'Completed',
        'TABLE',
        [{ id: 'f1', field: 'statusCategory', operator: 'equals', value: 'DONE' }],
      ],
    ];
    views.forEach(([name, viewType, filters], vi) =>
      t.add('savedView', {
        id: keyId(ctx, `view:${vi}`),
        ...w,
        projectId: main.id,
        ownerId: owner,
        name,
        viewType,
        filters: JSON.stringify(filters),
        sorting: '{}',
        grouping: '{}',
        visibleColumns: '[]',
        visibility: 'WORKSPACE',
        shareScope: 'WORKSPACE',
        isPinned: vi === 0,
        sortOrder: vi,
      }),
    );
  }
  const dashboardId = keyId(ctx, 'dashboard');
  t.add('dashboard', {
    id: dashboardId,
    ...w,
    ownerId: owner,
    name: `${def.name} — Operations Overview`,
    description: 'Tasks, approvals and workload at a glance.',
    scopeType: 'WORKSPACE',
    visibility: 'WORKSPACE',
    isDefault: true,
  });
  [
    ['KPI_CARD', 'Task health'],
    ['DONUT_CHART', 'Status distribution'],
    ['BAR_CHART', 'Work by department'],
    ['APPROVAL_QUEUE', 'Waiting for approval'],
    ['TASK_LIST', 'Due this week'],
  ].forEach(([type, title], i) =>
    t.add('dashboardWidget', {
      id: keyId(ctx, `widget:${i}`),
      dashboardId,
      widgetType: type,
      title,
      queryConfig: '{}',
      displayConfig: '{}',
      layoutConfig: JSON.stringify({ x: (i % 2) * 6, y: Math.floor(i / 2) * 4, w: 6, h: 4 }),
      sortOrder: i,
    }),
  );
  return stats;
}
