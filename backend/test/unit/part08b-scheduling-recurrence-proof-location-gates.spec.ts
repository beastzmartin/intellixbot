import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import {
  DevFallbackStore,
  DEV_ADMIN_USER_ID,
  DEV_WORKSPACE_ID,
} from '../../src/core/database/dev-fallback.store';
import { computeNextOccurrenceDate } from '../../src/common/utils/timezone-date.util';
import { resolveDueDateWithDefaultTime } from '../../src/modules/task-settings/task-settings.constants';
import {
  TaskCompletionEngineService,
  computeHaversineMeters,
} from '../../src/modules/tasks/services/task-completion-engine.service';
import { LocalStorageDriver } from '../../src/modules/integrations/local-storage.driver';
import { PlatformStorageService } from '../../src/modules/integrations/platform-storage.service';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { TaskUnifiedService } from '../../src/modules/tasks/services/task-unified.service';
import { TaskStatusesService } from '../../src/modules/task-statuses/services/task-statuses.service';
import { TaskListsService } from '../../src/modules/task-lists/services/task-lists.service';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';
import { ChecklistsService } from '../../src/modules/checklists/services/checklists.service';
import { CustomFieldsService } from '../../src/modules/custom-fields/services/custom-fields.service';
import { TaskConfigurationService } from '../../src/modules/task-settings/services/task-configuration.service';
import { TaskSettingsService } from '../../src/modules/task-settings/services/task-settings.service';
import { TaskRemindersService } from '../../src/modules/task-settings/services/task-reminders.service';
import { TimeTrackingService } from '../../src/modules/time-tracking/services/time-tracking.service';
import { ApprovalsService } from '../../src/modules/approvals/services/approvals.service';
import { TaskRelationsService } from '../../src/modules/task-relations/services/task-relations.service';

function makeP1001PrismaMock() {
  const rejectDb = () =>
    jest.fn().mockImplementation(async () => {
      throw Object.assign(new Error("Can't reach database server at localhost:5432"), {
        code: 'P1001',
      });
    });

  const makeModelDelegate = () =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') return undefined;
          return rejectDb();
        },
      },
    );

  return new Proxy(
    {
      $transaction: jest.fn().mockImplementation(async () => {
        throw Object.assign(new Error("Can't reach database server at localhost:5432"), {
          code: 'P1001',
        });
      }),
    },
    {
      get(target: any, prop) {
        if (prop in target) return target[prop];
        if (prop === 'then') return undefined;
        target[prop] = makeModelDelegate();
        return target[prop];
      },
    },
  ) as any;
}

describe('Part 08B: Scheduling, Recurrence, WhatsApp Reminders, Location Verification, Proof, Dependencies & Completion Engine', () => {
  let devStore: DevFallbackStore;
  let prismaMock: any;
  let authzMock: any;
  let auditMock: any;
  let outboxMock: any;
  let intellixMock: any;
  let notificationsMock: any;
  let projectProgressMock: any;

  let taskStatusesService: TaskStatusesService;
  let taskListsService: TaskListsService;
  let projectAccess: ProjectAccessService;
  let taskConfigService: TaskConfigurationService;
  let taskRemindersService: TaskRemindersService;
  let checklistsService: ChecklistsService;
  let customFieldsService: CustomFieldsService;
  let timeTrackingService: TimeTrackingService;
  let approvalsService: ApprovalsService;
  let relationsService: TaskRelationsService;
  let completionEngine: TaskCompletionEngineService;
  let tasksService: TasksService;
  let taskUnifiedService: TaskUnifiedService;

  const aliceId = 'dev_user_alice';
  const bobId = 'dev_user_bob';

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    devStore = new DevFallbackStore();
    prismaMock = makeP1001PrismaMock();

    authzMock = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
      can: jest.fn().mockResolvedValue(true),
      getEffectiveScope: jest.fn().mockResolvedValue('ALL'),
      resolveUserSecurityContext: jest.fn().mockResolvedValue({
        isOwner: true,
        effectivePermissions: [
          'task.create',
          'task.read',
          'task.update',
          'task.approve',
          'checklist.configure',
          'checklist.complete',
          'checklist.submit_proof',
          'checklist.review',
        ],
      }),
      resolveEffectivePermissionMatrix: jest.fn().mockResolvedValue({
        isOwner: true,
        permissions: {},
      }),
    };
    auditMock = { logEvent: jest.fn().mockResolvedValue(undefined) };
    outboxMock = { recordEvent: jest.fn().mockResolvedValue({ id: 'evt_1' }) };
    intellixMock = {
      sendTaskReminderTemplate: jest.fn().mockResolvedValue({
        success: true,
        status: 'SENT',
        providerMessageId: 'wa_msg_1',
      }),
    };
    notificationsMock = {
      dispatch: jest.fn().mockResolvedValue({ id: 'notif_1' }),
      createNotification: jest.fn().mockResolvedValue({ id: 'notif_1' }),
    };
    projectProgressMock = {
      recalculateProjectProgress: jest.fn().mockResolvedValue({ progress: 100 }),
    };

    devStore.memberships.set('mem_ws_alice', {
      id: 'mem_ws_alice',
      workspaceId: DEV_WORKSPACE_ID,
      userId: aliceId,
      roleId: 'role_member',
      status: 'ACTIVE',
      user: {
        id: aliceId,
        displayName: 'Alice Field',
        phoneNumber: '+919900112233',
        status: 'ACTIVE',
        accountType: 'INTERNAL',
        deletedAt: null,
      },
    });
    devStore.memberships.set('mem_ws_bob', {
      id: 'mem_ws_bob',
      workspaceId: DEV_WORKSPACE_ID,
      userId: bobId,
      roleId: 'role_member',
      status: 'ACTIVE',
      user: {
        id: bobId,
        displayName: 'Bob Watcher',
        phoneNumber: null,
        status: 'ACTIVE',
        accountType: 'INTERNAL',
        deletedAt: null,
      },
    });

    taskConfigService = new TaskConfigurationService(prismaMock, authzMock, devStore);
    const settingsService = new TaskSettingsService(prismaMock, authzMock, taskConfigService, devStore);
    taskStatusesService = new TaskStatusesService(prismaMock, authzMock, auditMock, devStore);
    taskListsService = new TaskListsService(prismaMock, authzMock, auditMock, devStore);
    projectAccess = new ProjectAccessService(prismaMock, authzMock, devStore);
    taskRemindersService = new TaskRemindersService(
      prismaMock,
      taskConfigService,
      intellixMock,
      notificationsMock,
      devStore,
    );
    checklistsService = new ChecklistsService(
      prismaMock,
      authzMock,
      undefined,
      taskRemindersService,
      undefined,
      devStore,
      outboxMock,
      projectAccess,
      undefined,
    );
    customFieldsService = new CustomFieldsService(prismaMock, authzMock, devStore, outboxMock, projectAccess);
    timeTrackingService = new TimeTrackingService(
      prismaMock,
      authzMock,
      auditMock,
      taskConfigService,
      undefined,
      outboxMock,
      devStore,
    );

    const refHolder: { completionEngine?: TaskCompletionEngineService; tasksService?: TasksService } = {};
    const completionProxy = new Proxy(
      {},
      {
        get(_t, p) {
          return (refHolder.completionEngine as any)?.[p];
        },
      },
    ) as unknown as TaskCompletionEngineService;
    const tasksProxy = new Proxy(
      {},
      {
        get(_t, p) {
          return (refHolder.tasksService as any)?.[p];
        },
      },
    ) as unknown as TasksService;

    approvalsService = new ApprovalsService(
      prismaMock,
      authzMock,
      outboxMock,
      taskConfigService,
      devStore,
      completionProxy,
    );
    relationsService = new TaskRelationsService(
      prismaMock,
      authzMock,
      auditMock,
      devStore,
      outboxMock,
      projectAccess,
    );
    completionEngine = new TaskCompletionEngineService(
      prismaMock,
      authzMock,
      outboxMock,
      devStore,
      taskStatusesService,
      projectAccess,
      projectProgressMock,
      taskConfigService,
      settingsService,
      taskRemindersService,
      timeTrackingService,
      approvalsService,
      tasksProxy,
    );
    refHolder.completionEngine = completionEngine;

    tasksService = new TasksService(
      prismaMock,
      authzMock,
      auditMock,
      taskStatusesService,
      outboxMock,
      projectAccess,
      projectProgressMock,
      undefined,
      taskConfigService,
      settingsService,
      taskRemindersService,
      checklistsService,
      customFieldsService,
      timeTrackingService,
      undefined,
      approvalsService,
      devStore,
      undefined,
      relationsService,
      completionEngine,
    );
    refHolder.tasksService = tasksService;
    // File bytes go only through PlatformStorageService (DEC-342); a local-disk stand-in keeps this suite offline.
    const localDriver = new LocalStorageDriver();
    const policy = new PlatformStorageService({} as never, {} as never);
    (tasksService as unknown as { platformStorage: unknown }).platformStorage = {
      uploadFile: async (i: { entityId: string; originalFileName: string; mimeType: string; buffer?: Buffer; contentBase64?: string }) => {
        const buffer = i.buffer && i.buffer.byteLength ? i.buffer : Buffer.from(i.contentBase64 || '', 'base64');
        const name = policy.validateFilePolicy(i.originalFileName, i.mimeType, buffer.byteLength, { maxUploadSizeMb: 25 });
        const put = await localDriver.putObject({ key: `tasks/${i.entityId}/${Date.now()}-${name}`, buffer, contentType: i.mimeType });
        return { assetId: `asset-${Date.now()}`, ...put, originalFileName: name, mimeType: i.mimeType };
      },
    };

    taskUnifiedService = new TaskUnifiedService(
      prismaMock,
      authzMock,
      tasksService,
      undefined,
      projectAccess,
      undefined,
      undefined,
      undefined,
      taskListsService,
      taskStatusesService,
      undefined,
      customFieldsService,
      undefined,
      taskConfigService,
      settingsService,
      approvalsService,
      devStore,
    );
  });

  it('rejects startDate > dueDate on create & update and resolves timezone default dueTime', async () => {
    await expect(
      taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        title: 'Bad Dates Task',
        startDate: '2026-12-10T10:00:00.000Z',
        dueDate: '2026-12-05T10:00:00.000Z',
      }),
    ).rejects.toThrow(BadRequestException);

    const created = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'Zoned Schedule Task',
      startDate: '2026-12-05T04:00:00.000Z',
      dueDate: '2026-12-08',
      hasExplicitTime: false,
      dueTimezone: 'Asia/Kolkata',
    });
    expect(created.primaryTask.id).toBeTruthy();

    await expect(
      tasksService.updateTask(DEV_ADMIN_USER_ID, created.primaryTask.id, {
        dueDate: '2026-12-01T00:00:00.000Z',
      }),
    ).rejects.toThrow(BadRequestException);

    const zoned = resolveDueDateWithDefaultTime('2026-12-08', '18:00', 'Asia/Kolkata', false);
    expect(zoned.date?.toISOString()).toBe('2026-12-08T12:30:00.000Z');
  });

  it('computes carry-forward days & preserves originalDueDate on Until Done tasks', async () => {
    const pastDue = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const res = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'Overdue Carry-Forward Audit',
      dueDate: pastDue,
      untilDone: true,
    });
    const hydrated = await tasksService.getTask(DEV_ADMIN_USER_ID, res.primaryTask.id);
    expect(hydrated.untilDone).toBe(true);
    expect(hydrated.originalDueDate).toBeTruthy();
    expect(hydrated.carriedForwardCount).toBeGreaterThanOrEqual(2);
    expect(hydrated.carriedForwardDays).toBeGreaterThanOrEqual(2);

    const todayFeed = await tasksService.queryTasks(DEV_ADMIN_USER_ID, {
      workspaceId: DEV_WORKSPACE_ID,
      presetKey: 'DUE_TODAY',
    });
    expect(todayFeed.data.some((t: any) => t.id === hydrated.id)).toBe(true);
  });

  it('computes WEEKLY multi-weekday & MONTHLY 31st CLAMP/SKIP, triggers single COMPLETION_BASED occurrence & splits series', async () => {
    const monday = new Date('2026-11-30T09:00:00.000Z');
    const nextWed = computeNextOccurrenceDate(monday, {
      recurrenceType: 'WEEKLY',
      frequency: 2,
      daysOfWeek: 'MON,WED',
      timezone: 'UTC',
    });
    expect(nextWed?.toISOString().slice(0, 10)).toBe('2026-12-02');

    const jan31 = new Date('2026-01-31T09:00:00.000Z');
    const febClamp = computeNextOccurrenceDate(jan31, {
      recurrenceType: 'MONTHLY',
      frequency: 1,
      dayOfMonth: 31,
      monthDayPolicy: 'CLAMP',
      timezone: 'UTC',
    });
    expect(febClamp?.toISOString().slice(0, 10)).toBe('2026-02-28');

    const marSkip = computeNextOccurrenceDate(jan31, {
      recurrenceType: 'MONTHLY',
      frequency: 1,
      dayOfMonth: 31,
      monthDayPolicy: 'SKIP',
      timezone: 'UTC',
    });
    expect(marSkip?.toISOString().slice(0, 10)).toBe('2026-03-31');

    const seriesTask = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'Generator Check',
      dueDate: new Date(Date.now() - 10 * 86_400_000).toISOString(),
      recurrenceRule: {
        recurrenceType: 'DAILY',
        frequency: 1,
        behavior: 'COMPLETION_BASED',
        endMode: 'COUNT',
        maxOccurrences: 4,
        skipMissedOccurrences: true,
      },
    });

    const completed = await tasksService.completeTask(DEV_ADMIN_USER_ID, seriesTask.primaryTask.id);
    expect(completed.status.category).toBe('DONE');
    const seriesRuleId =
      seriesTask.primaryTask.recurrenceRule?.id || seriesTask.primaryTask.recurrenceRuleId;
    expect(seriesRuleId).toBeTruthy();
    const nextOcc = devStore.taskOccurrences.get(seriesRuleId!) || [];
    expect(nextOcc.length).toBe(1);

    const secondTry = await tasksService.generateNextRecurrenceOccurrence(
      DEV_ADMIN_USER_ID,
      seriesTask.primaryTask.id,
    );
    expect(secondTry.id).toBe(nextOcc[0].taskId);

    const splitRes = await tasksService.upsertTaskRecurrence(DEV_ADMIN_USER_ID, secondTry.id, {
      recurrenceType: 'WEEKLY',
      frequency: 2,
      daysOfWeek: 'TUE',
      behavior: 'SCHEDULE_BASED',
      editScope: 'THIS_AND_FOLLOWING',
    });
    expect(splitRes.recurrenceType).toBe('WEEKLY');
    expect(splitRes.sourceTaskId).toBe(secondTry.id);
  });

  it('enforces WhatsApp reminder responsible-only recipients & terminal FAILED status', async () => {
    const pastScheduled = new Date(Date.now() + 5 * 60_000).toISOString();
    const res = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'Site Pump Calibration',
      dueDate: new Date(Date.now() + 60 * 60_000).toISOString(),
      assigneeIds: [aliceId],
      watcherIds: [bobId],
      reminders: [
        { reminderType: 'SPECIFIC_TIME', scheduledAt: pastScheduled, channels: ['WHATSAPP', 'IN_APP'] },
      ],
    });
    const taskId = res.primaryTask.id;

    const rems = devStore.taskReminders.get(taskId) || [];
    expect(rems.length).toBeGreaterThanOrEqual(1);
    expect(rems.every((r: any) => r.userId === aliceId)).toBe(true);
    rems.forEach((r: any) => {
      r.scheduledAt = new Date(Date.now() - 5_000);
    });

    const tick1 = await taskRemindersService.processDueReminders(25);
    expect(tick1.sent).toBeGreaterThanOrEqual(1);
    expect(intellixMock.sendTaskReminderTemplate).toHaveBeenCalledTimes(1);
    expect(notificationsMock.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'TASK_REMINDER',
        recipientUserId: aliceId,
        deduplicationKey: `trem_inapp:${rems[0].id}`,
      }),
    );

    const bundle = await taskRemindersService.listRemindersWithLogsForTask(taskId);
    expect(bundle.deliveryLogs.some((l: any) => l.channel === 'WHATSAPP' && l.status === 'SENT')).toBe(true);

    intellixMock.sendTaskReminderTemplate.mockResolvedValue({
      success: false,
      status: 'FAILED',
      errorMessage: 'Provider timeout',
    });
    const failTask = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'RetryExhausted Reminder Task',
      dueDate: new Date(Date.now() + 60 * 60_000).toISOString(),
      assigneeIds: [aliceId],
      reminders: [
        { reminderType: 'SPECIFIC_TIME', scheduledAt: pastScheduled, channels: ['WHATSAPP', 'IN_APP'] },
      ],
    });
    const failRems = devStore.taskReminders.get(failTask.primaryTask.id) || [];
    failRems[0].scheduledAt = new Date(Date.now() - 10_000);
    failRems[0].retryCount = 2;
    failRems[0].maxRetries = 3;

    const failTick = await taskRemindersService.processDueReminders(25);
    expect(failTick.failed).toBe(1);
    expect(failRems[0].status).toBe('FAILED');
  });

  it('verifies WGS84 Haversine distance, 6 location states, supervisor exception, binary attachments & multi-proof gates', async () => {
    expect(computeHaversineMeters(25.204849, 55.270783, 25.204849, 55.270783)).toBe(0);
    expect(computeHaversineMeters(25.204849, 55.270783, 25.214849, 55.270783)).toBeGreaterThan(1000);

    const created = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'Field Geofence + Multi Proof Task',
      requiresLocationVerification: true,
      locationVerificationConfig: {
        latitude: 25.204849,
        longitude: 55.270783,
        radiusMeters: 100,
        maxAccuracyMeters: 150,
      },
      requiresCompletionProof: true,
      completionProofMode: 'ALL_SELECTED',
      completionProofTypes: ['PHOTO', 'VOICE_NOTE'],
      completionProofMinAttachments: 2,
    });
    const taskId = created.primaryTask.id;

    const permRes = await completionEngine.verifyTaskLocation(DEV_ADMIN_USER_ID, taskId, {
      permissionDenied: true,
    });
    expect(permRes.status).toBe('PERMISSION_DENIED');

    const lowAccRes = await completionEngine.verifyTaskLocation(DEV_ADMIN_USER_ID, taskId, {
      latitude: 25.204849,
      longitude: 55.270783,
      accuracyMeters: 500,
      capturedAt: new Date().toISOString(),
    });
    expect(lowAccRes.status).toBe('LOW_ACCURACY');

    const outRes = await completionEngine.verifyTaskLocation(DEV_ADMIN_USER_ID, taskId, {
      latitude: 25.214849,
      longitude: 55.270783,
      accuracyMeters: 20,
      capturedAt: new Date().toISOString(),
    });
    expect(outRes.status).toBe('OUTSIDE_RADIUS');

    await completionEngine.requestLocationException(DEV_ADMIN_USER_ID, taskId, 'Indoor signal blockage');
    // Nobody decides their own exception.
    await expect(
      completionEngine.reviewLocationException(DEV_ADMIN_USER_ID, taskId, { decision: 'APPROVE' }),
    ).rejects.toThrow(ForbiddenException);
    const approvedLoc = await completionEngine.reviewLocationException(bobId, taskId, {
      decision: 'APPROVE',
      note: 'Approved by supervisor',
    });
    expect(approvedLoc.status).toBe('EXCEPTION_APPROVED');

    await expect(
      completionEngine.submitCompletionProof(DEV_ADMIN_USER_ID, taskId, {
        proofType: 'MULTI',
        attachments: [
          { originalFileName: 'site.png', mimeType: 'image/png', sizeBytes: 1200, mediaType: 'IMAGE' },
        ],
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      tasksService.uploadTaskAttachmentBinary(
        DEV_ADMIN_USER_ID,
        taskId,
        {
          originalname: 'script.ps1',
          mimetype: 'text/plain',
          size: 50,
          buffer: Buffer.from('echo hi'),
        },
        {},
      ),
    ).rejects.toThrow(BadRequestException);

    const imgUpload = await tasksService.uploadTaskAttachmentBinary(
      DEV_ADMIN_USER_ID,
      taskId,
      {
        originalname: 'site-photo.png',
        mimetype: 'image/png',
        size: 16,
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
      },
      {},
    );
    const voiceUpload = await tasksService.uploadTaskAttachmentBinary(
      DEV_ADMIN_USER_ID,
      taskId,
      {
        originalname: 'memo.webm',
        mimetype: 'audio/webm',
        size: 12,
        buffer: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]),
      },
      {},
    );
    expect(imgUpload.checksum).toBeTruthy();
    expect(fs.existsSync(path.resolve(process.cwd(), 'uploads/tasks', taskId, path.basename(imgUpload.storageKey)))).toBe(true);

    await completionEngine.submitCompletionProof(DEV_ADMIN_USER_ID, taskId, {
      proofType: 'MULTI',
      notes: 'First upload',
      attachments: [
        {
          attachmentId: imgUpload.id,
          originalFileName: imgUpload.originalFileName,
          mimeType: imgUpload.mimeType,
          sizeBytes: imgUpload.sizeBytes,
          storageKey: imgUpload.storageKey,
          mediaType: 'IMAGE',
        },
        {
          attachmentId: voiceUpload.id,
          originalFileName: voiceUpload.originalFileName,
          mimeType: voiceUpload.mimeType,
          sizeBytes: voiceUpload.sizeBytes,
          storageKey: voiceUpload.storageKey,
          mediaType: 'AUDIO',
        },
      ],
    });

    await completionEngine.reviewCompletionProof(DEV_ADMIN_USER_ID, taskId, {
      decision: 'REJECT',
      rejectionReason: 'Voice memo unclear',
    });

    const readinessRejected = await completionEngine.evaluateCompletionReadiness(DEV_ADMIN_USER_ID, taskId);
    expect(readinessRejected.canComplete).toBe(false);
    expect(readinessRejected.blockers.some((b) => b.category === 'COMPLETION_PROOF')).toBe(true);

    await completionEngine.submitCompletionProof(DEV_ADMIN_USER_ID, taskId, {
      proofType: 'MULTI',
      notes: 'Resubmitted clearly',
      attachments: [
        {
          attachmentId: imgUpload.id,
          originalFileName: imgUpload.originalFileName,
          mimeType: imgUpload.mimeType,
          sizeBytes: imgUpload.sizeBytes,
          storageKey: imgUpload.storageKey,
          mediaType: 'IMAGE',
        },
        {
          attachmentId: voiceUpload.id,
          originalFileName: voiceUpload.originalFileName,
          mimeType: voiceUpload.mimeType,
          sizeBytes: voiceUpload.sizeBytes,
          storageKey: voiceUpload.storageKey,
          mediaType: 'AUDIO',
        },
      ],
    });

    await completionEngine.reviewCompletionProof(DEV_ADMIN_USER_ID, taskId, { decision: 'APPROVE' });
    const done = await tasksService.completeTask(DEV_ADMIN_USER_ID, taskId);
    expect(done.status.category).toBe('DONE');
    const completedEvents = outboxMock.recordEvent.mock.calls.filter(
      (c: any[]) => c[0]?.eventType === 'task.completed' && c[0]?.resourceId === taskId,
    );
    expect(completedEvents.length).toBe(1);

    fs.rmSync(path.resolve(process.cwd(), 'uploads/tasks', taskId), { recursive: true, force: true });
  });

  it('enforces evidence rules v2: rejects bad config, blocks incomplete evidence, waits for approval, returns stored evidence', async () => {
    await expect(
      taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        title: 'Bad evidence config',
        completionEvidenceRules: { location: { geofence: { latitude: 999, longitude: 0, radiusMeters: 50 } } },
      } as any),
    ).rejects.toThrow(BadRequestException);

    const created = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'AC service visit',
      requiresCompletionProof: true,
      completionProofTypes: ['PHOTO'],
      completionProofMinAttachments: 1,
      completionEvidenceRules: {
        location: { geofence: { latitude: 25.204849, longitude: 55.270783, radiusMeters: 100 } },
        photoSlots: [{ key: 'after', label: 'After photo', liveCaptureOnly: true }],
        formFields: [{ key: 'outcome', label: 'Outcome', type: 'select', required: true, options: ['Fixed', 'Parts needed'] }],
        requireApproval: true,
      },
    } as any);
    const taskId = created.primaryTask.id;
    const photo = (source: string) => ({
      originalFileName: 'after.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 900,
      mediaType: 'PHOTO',
      slot: 'after',
      captureSource: source,
      capturedAt: new Date().toISOString(),
    });

    // Gallery photo, outside the site, no outcome: refused at submission.
    await expect(
      completionEngine.submitCompletionProof(DEV_ADMIN_USER_ID, taskId, {
        proofType: 'PHOTO',
        attachments: [photo('GALLERY')],
        evidence: { location: { latitude: 25.214849, longitude: 55.270783, capturedAt: new Date().toISOString() } },
      }),
    ).rejects.toMatchObject({
      response: { code: 'COMPLETION_EVIDENCE_INCOMPLETE' },
    });

    const goodEvidence = {
      location: { latitude: 25.20488, longitude: 55.27079, accuracyMeters: 10, capturedAt: new Date().toISOString() },
      formValues: { outcome: 'Fixed' },
    };
    // A file that was not uploaded to this task (EVD-003), as a photo or as the signature.
    await expect(
      completionEngine.submitCompletionProof(DEV_ADMIN_USER_ID, taskId, {
        proofType: 'PHOTO',
        attachments: [{ ...photo('CAMERA'), attachmentId: 'attachment-of-another-task' }],
        evidence: goodEvidence,
      }),
    ).rejects.toMatchObject({ response: { code: 'PROOF_ATTACHMENT_NOT_ON_TASK' } });
    await expect(
      completionEngine.submitCompletionProof(DEV_ADMIN_USER_ID, taskId, {
        proofType: 'PHOTO',
        attachments: [photo('CAMERA')],
        evidence: { ...goodEvidence, signature: { storageKey: 'tasks/other/sig.png' } },
      }),
    ).rejects.toMatchObject({ response: { code: 'PROOF_ATTACHMENT_NOT_ON_TASK' } });

    await completionEngine.submitCompletionProof(DEV_ADMIN_USER_ID, taskId, {
      proofType: 'PHOTO',
      attachments: [photo('CAMERA')],
      evidence: goodEvidence,
    });

    const waiting = await completionEngine.evaluateCompletionReadiness(DEV_ADMIN_USER_ID, taskId);
    expect(waiting.canComplete).toBe(false);
    expect(waiting.blockers.map((b) => b.code)).toContain('COMPLETION_PROOF_AWAITING_REVIEW');

    const proofs = (await completionEngine.listCompletionProofs(DEV_ADMIN_USER_ID, taskId)) as any[];
    expect(proofs[0].evidence).toMatchObject({ formValues: { outcome: 'Fixed' }, location: { latitude: 25.20488 } });

    await completionEngine.reviewCompletionProof(bobId, taskId, { decision: 'APPROVE' });
    // The review is announced as its own event, aimed at the submitter, not as a generic task update.
    const reviewed = outboxMock.recordEvent.mock.calls.map((c: any[]) => c[0]).filter((e: any) => e?.resourceId === taskId);
    expect(reviewed.find((e: any) => e.eventType === 'task.proof.approved')).toMatchObject({
      data: { submittedById: DEV_ADMIN_USER_ID, decision: 'APPROVE' },
    });
    expect(reviewed.filter((e: any) => e.eventType === 'task.updated' && e.data?.proofStatus === 'APPROVED')).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ suppressNotification: true }) }),
    ]);
    const ready = await completionEngine.evaluateCompletionReadiness(DEV_ADMIN_USER_ID, taskId);
    expect(ready.blockers.filter((b) => b.category === 'COMPLETION_PROOF')).toEqual([]);
  });

  it('blocks successor task while predecessor BLOCKS open, allows RELATED_TO, unblocks on completion, reblocks on reopen & enforces project boundary', async () => {
    const predRes = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'Prerequisite Permit',
    });
    const infoRes = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'Informational Reference',
    });
    const succRes = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'Excavation Work',
      dependencies: [
        { taskId: predRes.primaryTask.id, direction: 'BLOCKED_BY', lagHours: 0 },
        { taskId: infoRes.primaryTask.id, direction: 'RELATED_TO', lagHours: 0 },
      ],
    });

    const predId = predRes.primaryTask.id;
    const succId = succRes.primaryTask.id;

    await expect(
      relationsService.addDependency(DEV_ADMIN_USER_ID, succId, {
        successorTaskId: predId,
        dependencyType: 'BLOCKS',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(tasksService.completeTask(DEV_ADMIN_USER_ID, succId)).rejects.toThrow(BadRequestException);

    await tasksService.completeTask(DEV_ADMIN_USER_ID, predId);
    const readyNow = await completionEngine.evaluateCompletionReadiness(DEV_ADMIN_USER_ID, succId);
    expect(readyNow.canComplete).toBe(true);

    await tasksService.reopenTask(DEV_ADMIN_USER_ID, predId);
    const reblocked = await completionEngine.evaluateCompletionReadiness(DEV_ADMIN_USER_ID, succId);
    expect(reblocked.canComplete).toBe(false);
    expect(reblocked.blockers.some((b) => b.category === 'DEPENDENCIES')).toBe(true);

    const privateProjId = 'proj_private_secret';
    devStore.projects.set(privateProjId, {
      id: privateProjId,
      workspaceId: DEV_WORKSPACE_ID,
      name: 'Restricted Project',
      visibility: 'PRIVATE',
    });
    const secretTask = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
      title: 'Restricted Secret Task',
      projectId: privateProjId,
    });
    jest.spyOn(projectAccess, 'assertProjectAction').mockRejectedValueOnce(new ForbiddenException('Restricted'));
    await expect(
      relationsService.addDependency(aliceId, secretTask.primaryTask.id, {
        successorTaskId: succId,
        dependencyType: 'BLOCKS',
      }),
    ).rejects.toThrow(ForbiddenException);
  });
});
