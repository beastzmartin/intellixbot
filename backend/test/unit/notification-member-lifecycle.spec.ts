import { NotificationEngineService } from '../../src/modules/notifications/services/notification-engine.service';
import { NotificationRegistryService } from '../../src/modules/notifications/services/notification-registry.service';
import {
  hrModulesForEvent,
  NotificationRecipientService,
} from '../../src/modules/notifications/services/notification-recipient.service';
import {
  CORE_NOTIFICATION_EVENTS,
  normalizeNotificationEventKey,
} from '../../src/modules/notifications/constants/notification-event-registry';
import {
  evidenceRetentionDue,
  redactEvidenceForRetention,
  retentionClockStart,
} from '../../src/modules/tasks/domain/evidence-retention';

const DAY = 86_400_000;

/** Engine with a fake outbox that keeps every subscription so tests can feed events directly. */
function buildEngine(prisma: any) {
  const handlers = new Map<string, Array<(e: any) => Promise<void>>>();
  const outbox = {
    subscribe: (type: string, h: (e: any) => Promise<void>) => handlers.set(type, [...(handlers.get(type) || []), h]),
  };
  const engine = new NotificationEngineService(
    prisma,
    outbox as any,
    new NotificationRegistryService({} as any),
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    { registerDeferredDispatcher: jest.fn() } as any,
    {} as any,
  );
  engine.onModuleInit();
  const dispatch = jest.spyOn(engine, 'dispatch').mockResolvedValue({ dispatched: 1, deferred: 0, suppressed: 0, deliveryIds: [] });
  const emit = async (eventType: string, event: Record<string, unknown>) => {
    for (const h of handlers.get(eventType) || []) {
      await h({ eventId: `ev-${eventType}`, workspaceId: 'ws-1', actorId: 'actor-1', resourceId: 'res-1', ...event });
    }
  };
  return { engine, dispatch, emit, handlers };
}

describe('Notification engine: member lifecycle, proof, reactions, voice and HR events', () => {
  const prisma: any = {
    taskComment: {
      findUnique: jest.fn(async ({ where }: any) =>
        where.id === 'c-voice'
          ? { authorId: 'author-1', taskId: 't-1', transcript: 'Pump replaced, pressure normal', voiceAttachmentId: 'a-1' }
          : { authorId: 'author-1', taskId: 't-1', transcript: null, voiceAttachmentId: null },
      ),
    },
    task: { findUnique: jest.fn().mockResolvedValue({ taskKey: 'OPS-7', title: 'Fix pump', projectId: 'p-1' }) },
    employee: {
      findFirst: jest.fn().mockResolvedValue({ userId: 'emp-user', fullName: 'Asha Rao', reportingManagerId: 'mgr-1', departmentId: 'd-1' }),
    },
    hrmsPayrollRetroAdjustment: {
      findUnique: jest.fn().mockResolvedValue({ createdById: 'payroll-clerk', workspaceId: 'ws-1' }),
    },
  };

  it('subscribes every domain event that used to be dropped', () => {
    const { handlers } = buildEngine(prisma);
    for (const type of [
      'comment.reaction.added',
      'task.proof.approved',
      'task.proof.rejected',
      'attendance.temporary_location.requested',
      'attendance.field_visit.completed',
      'hrms.compoff.credited',
      'hrms.compoff.expiring',
      'hrms.leave.conflict_detected',
      'hrms.payroll.retro_decided',
      'hrms.employee.offboarded',
      'hrms.workforce.synced',
      'workspace.membership.changed',
      'workspace.permission.changed',
      'employee.responsibilities.assigned',
      'department.workload.exceeded',
    ]) {
      expect(handlers.has(type)).toBe(true);
    }
    // Announced once under the shared leave keys by HrmsLeaveService; no second subscriber.
    expect(handlers.has('hrms.leave.decided')).toBe(false);
    expect(normalizeNotificationEventKey('hrms.leave.decided')).toBe('leave.decided');
  });

  it('notifies a comment author about reactions from others, never about their own', async () => {
    const { dispatch, emit } = buildEngine(prisma);
    await emit('comment.reaction.added', { data: { commentId: 'c-1', taskId: 't-1', emoji: '👍', userName: 'Ravi' } });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: 'task.comment.reaction.added',
        resourceType: 'TASK',
        resourceId: 't-1',
        targetUserId: 'author-1',
        variables: expect.objectContaining({ emoji: '👍', task_key: 'OPS-7' }),
      }),
    );
    dispatch.mockClear();
    await emit('comment.reaction.added', { actorId: 'author-1', data: { commentId: 'c-1', taskId: 't-1', emoji: '👍' } });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('sends proof decisions to the submitter with the review note', async () => {
    const { dispatch, emit } = buildEngine(prisma);
    await emit('task.proof.rejected', {
      data: { taskId: 't-1', taskKey: 'OPS-7', taskTitle: 'Fix pump', submittedById: 'tech-1', decision: 'REQUEST_CHANGES', reviewNote: 'Photo is blurry' },
    });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: 'task.proof.rejected',
        targetUserId: 'tech-1',
        variables: expect.objectContaining({ decision: 'changes requested', review_note: 'Photo is blurry' }),
      }),
    );
  });

  it('gives voice-only comments a readable preview', async () => {
    const { dispatch, emit } = buildEngine(prisma);
    await emit('comment.created', { resourceType: 'task', data: { commentId: 'c-voice', taskId: 't-1', commentContent: '', isVoiceComment: true } });
    expect(dispatch.mock.calls[0][0].variables).toMatchObject({ comment_preview: '[Voice] Pump replaced, pressure normal' });
    dispatch.mockClear();
    await emit('comment.created', { resourceType: 'task', data: { commentId: 'c-2', taskId: 't-1', commentContent: '', isVoiceComment: true } });
    expect(dispatch.mock.calls[0][0].variables).toMatchObject({ comment_preview: '[Voice comment]' });
  });

  it('announces direct adds as joins, with the member name rather than the recipient name', async () => {
    const { dispatch, emit } = buildEngine(prisma);
    await emit('member.invitation.accepted', {
      resourceType: 'workspace_membership',
      data: { userId: 'new-user', activationMethod: 'DIRECT', memberName: 'Neha Shah' },
    });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ eventKey: 'employee.joined_workspace', variables: expect.objectContaining({ member_name: 'Neha Shah' }) }),
    );
    dispatch.mockClear();
    await emit('member.invitation.accepted', { resourceType: 'workspace_membership', data: { userId: 'new-user', activationMethod: 'WHATSAPP' } });
    expect(dispatch.mock.calls[0][0].eventKey).toBe('employee.invitation.accepted');
  });

  it('routes membership and permission notices to the affected member', async () => {
    const { dispatch, emit } = buildEngine(prisma);
    await emit('workspace.permission.changed', {
      resourceType: 'workspace',
      data: { targetUserId: 'member-9', change_summary: 'Module access updated. Turned off: hrms' },
    });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: 'workspace.permission.changed',
        targetUserId: 'member-9',
        recipientUserIds: ['member-9'],
        variables: expect.objectContaining({ change_summary: 'Module access updated. Turned off: hrms' }),
      }),
    );
  });

  it('maps HR events from employee records to the right people', async () => {
    const { dispatch, emit } = buildEngine(prisma);
    await emit('hrms.compoff.credited', { data: { employeeId: 'e-1', days: 1 } });
    expect(dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventKey: 'hrms.compoff.credited', targetUserId: 'emp-user', resourceType: 'HRMS_LEAVE' }),
    );

    await emit('hrms.employee.offboarded', { data: { employeeId: 'e-1', exitDate: '2026-12-31T00:00:00Z' } });
    const offboarded = dispatch.mock.calls.at(-1)![0];
    expect(offboarded).toMatchObject({ eventKey: 'hrms.employee.offboarded', recipientUserIds: ['mgr-1'] });
    // The departing employee is not a recipient.
    expect(offboarded.targetUserId).toBeUndefined();

    await emit('hrms.payroll.retro_decided', { resourceId: 'adj-1', data: { status: 'APPROVED', targetPeriodKey: '2026-11' } });
    expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ eventKey: 'hrms.payroll.retro_decided', targetUserId: 'payroll-clerk' }));

    await emit('attendance.temporary_location.requested', { data: { authorizationId: 'fa-1', employeeId: 'e-1', label: 'Client site B' } });
    expect(dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventKey: 'attendance.temporary_location.requested',
        targetUserId: 'emp-user',
        departmentId: 'd-1',
        variables: expect.objectContaining({ employee_name: 'Asha Rao', location_label: 'Client site B' }),
      }),
    );

    dispatch.mockClear();
    await emit('hrms.compoff.expiring', { data: { dryRun: true, lotCount: 4 } });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('dispatches milestone.overdue as a MILESTONE so closed milestones are dropped while queued', async () => {
    const p: any = {
      task: { findMany: jest.fn().mockResolvedValue([]) },
      project: { findMany: jest.fn().mockResolvedValue([]) },
      approvalRequest: { findMany: jest.fn().mockResolvedValue([]) },
      taskAssignment: { groupBy: jest.fn().mockResolvedValue([]) },
      milestone: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'm-1', projectId: 'p-1', title: 'Phase 1', targetDate: new Date(Date.now() - DAY), project: { workspaceId: 'ws-1', name: 'Plant' } },
        ]),
      },
    };
    const { engine, dispatch } = buildEngine(p);
    await engine.sweepDeadlineEvents();
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: 'milestone.overdue',
        resourceType: 'MILESTONE',
        resourceId: 'm-1',
        projectId: 'p-1',
        variables: expect.objectContaining({ project_id: 'p-1', project_name: 'Plant' }),
      }),
    );
  });

  it('flags members whose open work passes the workload threshold, once a day', async () => {
    const p: any = {
      task: { findMany: jest.fn().mockResolvedValue([]) },
      project: { findMany: jest.fn().mockResolvedValue([]) },
      approvalRequest: { findMany: jest.fn().mockResolvedValue([]) },
      milestone: { findMany: jest.fn().mockResolvedValue([]) },
      taskAssignment: { groupBy: jest.fn().mockResolvedValue([{ workspaceId: 'ws-1', userId: 'u-busy', _count: { _all: 31 } }]) },
      workspaceMembership: { findFirst: jest.fn().mockResolvedValue({ departmentId: 'd-1' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ displayName: 'Kiran' }) },
      department: { findUnique: jest.fn().mockResolvedValue({ name: 'Service' }) },
    };
    const { engine, dispatch } = buildEngine(p);
    await engine.sweepDeadlineEvents();
    const call = dispatch.mock.calls.find((c) => c[0].eventKey === 'department.workload.exceeded')![0];
    expect(call).toMatchObject({
      resourceType: 'DEPARTMENT',
      departmentId: 'd-1',
      variables: { assignee_name: 'Kiran', department_name: 'Service', workload_count: '31 open tasks', threshold_value: 25 },
    });
    expect(call.occurrenceKey).toMatch(/^workload:ws-1:u-busy:\d{4}-\d{2}-\d{2}$/);
  });
});

describe('Notification registry: new and activated events', () => {
  const byKey = new Map(CORE_NOTIFICATION_EVENTS.map((d) => [d.eventKey, d]));
  const NEW_KEYS = [
    'task.comment.reaction.added',
    'task.proof.approved',
    'task.proof.rejected',
    'attendance.temporary_location.requested',
    'attendance.field_visit.completed',
    'hrms.compoff.credited',
    'hrms.compoff.expiring',
    'hrms.leave.conflict_detected',
    'hrms.payroll.retro_decided',
    'hrms.employee.offboarded',
    'hrms.workforce.synced',
    'employee.responsibilities.assigned',
    'department.workload.exceeded',
    'workspace.permission.changed',
  ];

  it('registers each event as implemented, using only declared template variables', () => {
    const always = new Set(['user_name', 'workspace_name', 'resource_id', 'action_url', 'actor_name', 'assigned_by']);
    for (const key of NEW_KEYS) {
      const d = byKey.get(key);
      expect(d).toBeDefined();
      expect(d!.isImplemented).not.toBe(false);
      const text = [d!.defaultTitleTemplate, d!.defaultBodyTemplate, d!.defaultEmailSubject, d!.defaultDeepLink].join(' ');
      for (const m of text.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)) {
        expect([key, always.has(m[1]) || d!.availableVariables.includes(m[1])]).toEqual([key, true]);
      }
    }
  });

  it('names the new member, not the reader, in join and invite notices', () => {
    for (const key of ['employee.invited', 'employee.joined_workspace', 'employee.invitation.accepted']) {
      const d = byKey.get(key)!;
      expect(d.defaultBodyTemplate).toContain('{{member_name}}');
      expect(d.defaultTitleTemplate).not.toContain('{{user_name}}');
    }
  });

  it('links overdue milestones to their project page', () => {
    expect(byKey.get('milestone.overdue')!.defaultDeepLink).toBe('/projects/{{project_id}}');
  });
});

describe('Notification access: HR module gate and organisation teams', () => {
  const user = { id: 'u-1', status: 'ACTIVE', deletedAt: null };
  const baseWs = {
    id: 'ws-1',
    ownerId: 'owner-1',
    status: 'ACTIVE',
    deletedAt: null,
    organizationId: 'org-1',
    organization: { id: 'org-1', status: 'ACTIVE', deletedAt: null },
    type: 'TEAM',
    enabledModules: JSON.stringify(['tasks', 'hrms', 'attendance']),
  };
  const baseMem = { userId: 'u-1', memberType: 'EMPLOYEE', moduleAccess: null, scopedProjectIds: null, scopedTaskIds: null, role: { key: 'MEMBER' } };
  const svc = new NotificationRecipientService({} as any);
  const check = (eventKey: string, ws: any = baseWs, mem: any = baseMem, userId = 'u-1') =>
    svc.canUserAccessNotificationTarget({
      userId,
      workspaceId: 'ws-1',
      resourceType: 'HRMS_PAYSLIP',
      resourceId: 'ps-1',
      eventKey,
      preloaded: { user: { ...user, id: userId }, workspace: ws, membership: mem },
    });

  it('knows which events are HR events', () => {
    expect(hrModulesForEvent('hrms.payslip.published')).toEqual(['hrms']);
    expect(hrModulesForEvent('attendance.late_arrival')).toEqual(['attendance']);
    expect(hrModulesForEvent('leave.decided')).toEqual(['hrms', 'attendance']);
    expect(hrModulesForEvent('task.assigned')).toBeNull();
  });

  it('delivers HR notices only where the module is on and the member still has it', async () => {
    expect((await check('hrms.payslip.published')).allowed).toBe(true);
    expect(await check('hrms.payslip.published', { ...baseWs, type: 'PERSONAL' })).toMatchObject({ allowed: false, reason: 'HR_PERSONAL_WORKSPACE' });
    expect(await check('hrms.payslip.published', { ...baseWs, enabledModules: JSON.stringify(['tasks']) })).toMatchObject({
      allowed: false,
      reason: 'HR_MODULE_DISABLED',
    });
    expect(await check('hrms.payslip.published', baseWs, { ...baseMem, moduleAccess: JSON.stringify({ hrms: false }) })).toMatchObject({
      allowed: false,
      reason: 'HR_MODULE_REVOKED',
    });
    expect(await check('hrms.payslip.published', baseWs, { ...baseMem, memberType: 'GUEST' })).toMatchObject({
      allowed: false,
      reason: 'HR_GUEST_DENIED',
    });
    // Leave belongs to either module: losing one is not enough to hide it.
    expect((await check('leave.decided', baseWs, { ...baseMem, moduleAccess: JSON.stringify({ hrms: false }) })).allowed).toBe(true);
    // The owner is never cut off by member-level switches.
    expect((await check('hrms.payslip.published', baseWs, { ...baseMem, userId: 'owner-1', moduleAccess: JSON.stringify({ hrms: false }) }, 'owner-1')).allowed).toBe(true);
    // Non-HR events are unaffected by HR switches.
    expect((await check('task.assigned', { ...baseWs, type: 'PERSONAL' })).allowed).toBe(true);
  });

  it('includes shared organisation teams but never sibling workspace teams', async () => {
    const teamMemberFindMany = jest.fn().mockResolvedValue([]);
    const prisma: any = {
      workspace: { findUnique: jest.fn().mockResolvedValue(baseWs) },
      teamMember: { findMany: teamMemberFindMany },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      workspaceMembership: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const resolver = new NotificationRecipientService(prisma);
    await resolver.resolveRecipients({
      workspaceId: 'ws-1',
      recipientTypes: ['SELECTED_TEAMS'],
      audience: { teamIds: ['team-org'] },
      eventKey: 'system.critical_announcement',
      resourceType: 'SYSTEM',
      resourceId: 'x',
    } as any);
    const where = teamMemberFindMany.mock.calls[0][0].where;
    expect(where.team).toEqual({
      organizationId: 'org-1',
      status: 'ACTIVE',
      OR: [{ workspaceId: 'ws-1' }, { workspaceId: null, visibility: { not: 'PRIVATE' } }],
    });
    // Members of a shared team are only reached through this workspace.
    expect(where.user).toEqual({ workspaceMemberships: { some: { workspaceId: 'ws-1', status: 'ACTIVE' } } });
  });
});

describe('Completion evidence retention (EVD-002)', () => {
  const now = new Date('2027-01-31T00:00:00Z');
  const proof = (status: string, reviewedDaysAgo: number | null, evidenceJson: string | null = '{"location":{"latitude":1,"longitude":2}}') => ({
    status,
    submittedAt: new Date(now.getTime() - 60 * DAY),
    reviewedAt: reviewedDaysAgo === null ? null : new Date(now.getTime() - reviewedDaysAgo * DAY),
    evidenceJson,
  });

  it('never expires evidence still under review or sent back', () => {
    expect(retentionClockStart(proof('SUBMITTED', null))).toBeNull();
    expect(evidenceRetentionDue(proof('SUBMITTED', null), 1, now)).toBe(false);
    expect(evidenceRetentionDue(proof('CHANGES_REQUESTED', 40), 1, now)).toBe(false);
  });

  it('expires settled evidence once the retention period has passed, only once', () => {
    expect(evidenceRetentionDue(proof('APPROVED', 31), 30, now)).toBe(true);
    expect(evidenceRetentionDue(proof('APPROVED', 29), 30, now)).toBe(false);
    expect(evidenceRetentionDue(proof('APPROVED', 31), null, now)).toBe(false);
    const redacted = redactEvidenceForRetention(
      JSON.stringify({ location: { latitude: 1, longitude: 2 }, signature: { attachmentId: 's-1' }, formValues: { outcome: 'Fixed' } }),
      now,
    );
    expect(JSON.parse(redacted)).toEqual({
      location: { provided: true },
      signature: { provided: true },
      formValues: { outcome: null },
      retention: { expiredAt: now.toISOString() },
    });
    expect(evidenceRetentionDue(proof('APPROVED', 400, redacted), 30, now)).toBe(false);
  });
});
