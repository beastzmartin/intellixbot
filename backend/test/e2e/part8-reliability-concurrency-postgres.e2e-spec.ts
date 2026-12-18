import * as fs from 'fs';
import * as net from 'node:net';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
  resolveHierarchyTestDbUrl,
} from '../fixtures/hierarchy-rbac.fixture';
import { PrismaService } from '../../src/core/database/prisma.service';
import { RedisService } from '../../src/core/cache/redis.service';
import { RedisThrottlerStorage } from '../../src/core/cache/redis-throttler.storage';
import { RateLimiterService } from '../../src/modules/auth/services/rate-limiter.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { TaskRemindersService } from '../../src/modules/task-settings/services/task-reminders.service';
import { TaskConfigurationService } from '../../src/modules/task-settings/services/task-configuration.service';
import { NotificationEscalationService } from '../../src/modules/notifications/services/notification-escalation.service';
import { NotificationAuditService } from '../../src/modules/notifications/services/notification-audit.service';
import { NotificationDeliveryService } from '../../src/modules/notifications/services/notification-delivery.service';
import { NotificationEngineService } from '../../src/modules/notifications/services/notification-engine.service';
import { NotificationTemplateService } from '../../src/modules/notifications/services/notification-template.service';
import { NotificationUsageService } from '../../src/modules/notifications/services/notification-usage.service';
import { NotificationsService } from '../../src/modules/notifications/services/notifications.service';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { TaskEvidenceRetentionService } from '../../src/modules/tasks/services/task-evidence-retention.service';
import { ChecklistsService } from '../../src/modules/checklists/services/checklists.service';
import { AutomationRuntimeService } from '../../src/modules/automations/services/automation-runtime.service';
import { TimeTrackingService } from '../../src/modules/time-tracking/services/time-tracking.service';
import { ApprovalActionsService } from '../../src/modules/approvals/services/approval-actions.service';
import { ApprovalEngineService } from '../../src/modules/approvals/services/approval-engine.service';
import { ApprovalGateService } from '../../src/modules/approvals/services/approval-gate.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { WalletsService } from '../../src/modules/saas/core/wallets.service';
import { DataRetentionService } from '../../src/modules/data-retention/data-retention.service';
import {
  acquireSystemLease,
  releaseSystemLease,
} from '../../src/core/database/worker-lease.util';
import {
  assessBackupHealth,
  readBackupStatus,
  recordAlertSent,
  recordBackupRun,
  recordRestoreDrill,
} from '../../src/modules/backups/backup-status';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';

jest.setTimeout(240_000);

function ensurePart8TestDbUrl(): string {
  if (!process.env.TEST_DATABASE_URL && fs.existsSync(path.join(__dirname, '../../.env'))) {
    const m = fs
      .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
      .match(/^DATABASE_URL="?([^"\n]+)/m)?.[1];
    if (m) {
      const u = new URL(m);
      u.pathname = '/task_management_test';
      process.env.TEST_DATABASE_URL = u.toString();
    }
  }
  return resolveHierarchyTestDbUrl();
}

class SharedFakeRespServer {
  private server: net.Server | null = null;
  private sockets = new Set<net.Socket>();
  private kv = new Map<string, { value: string; expiresAt: number | null }>();
  public readonly port: number;

  constructor(port = 0) {
    this.port = port;
  }

  async start(explicitPort?: number): Promise<number> {
    const srv = net.createServer((sock) => this.handleSocket(sock));
    this.server = srv;
    await new Promise<void>((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(explicitPort ?? this.port, '127.0.0.1', () => {
        srv.off('error', reject);
        resolve();
      });
    });
    return (srv.address() as net.AddressInfo).port;
  }

  async stop(): Promise<void> {
    for (const sock of this.sockets) sock.destroy();
    this.sockets.clear();
    if (!this.server?.listening) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
  }

  private getValid(key: string): string | null {
    const entry = this.kv.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      this.kv.delete(key);
      return null;
    }
    return entry.value;
  }

  private handleSocket(socket: net.Socket) {
    this.sockets.add(socket);
    let buf = '';
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (buf.length > 0) {
        const parsed = this.tryParse(buf);
        if (!parsed) break;
        buf = parsed.rest;
        const args = parsed.args;
        if (!args.length) continue;
        const cmd = args[0].toUpperCase();
        if (cmd === 'PING') {
          socket.write('+PONG\r\n');
        } else if (cmd === 'INFO') {
          const info = '# Server\r\nredis_version:7.2.0\r\n# Persistence\r\nloading:0\r\n';
          socket.write(`$${Buffer.byteLength(info)}\r\n${info}\r\n`);
        } else if (cmd === 'HELLO') {
          socket.write('-ERR unknown command\r\n');
        } else if (cmd === 'CLIENT' || cmd === 'SELECT' || cmd === 'QUIT') {
          socket.write('+OK\r\n');
          if (cmd === 'QUIT') socket.end();
        } else if (cmd === 'EVAL') {
          // args = ['EVAL', script, numKeys, key, ttlMs]
          const key = args[3];
          const ttlMs = Math.max(1000, Number(args[4]) || 60_000);
          const now = Date.now();
          const cur = this.getValid(key);
          const next = (cur ? Number(cur) : 0) + 1;
          const prevEntry = this.kv.get(key);
          const expiresAt =
            next === 1 || !prevEntry?.expiresAt ? now + ttlMs : prevEntry.expiresAt;
          this.kv.set(key, { value: String(next), expiresAt });
          const pttl = Math.max(1, expiresAt - now);
          socket.write(`*2\r\n:${next}\r\n:${pttl}\r\n`);
        } else if (cmd === 'INCR') {
          const key = args[1];
          const cur = this.getValid(key);
          const next = (cur ? Number(cur) : 0) + 1;
          const prevEntry = this.kv.get(key);
          this.kv.set(key, { value: String(next), expiresAt: prevEntry?.expiresAt ?? null });
          socket.write(`:${next}\r\n`);
        } else if (cmd === 'PEXPIRE' || cmd === 'EXPIRE') {
          const key = args[1];
          const ms = cmd === 'PEXPIRE' ? Number(args[2]) : Number(args[2]) * 1000;
          const existing = this.kv.get(key);
          if (!existing) {
            socket.write(':0\r\n');
          } else {
            existing.expiresAt = Date.now() + ms;
            socket.write(':1\r\n');
          }
        } else if (cmd === 'TTL' || cmd === 'PTTL') {
          const key = args[1];
          const cur = this.getValid(key);
          if (cur === null) {
            socket.write(':-2\r\n');
          } else {
            const entry = this.kv.get(key)!;
            if (entry.expiresAt === null) socket.write(':-1\r\n');
            else {
              const ms = Math.max(1, entry.expiresAt - Date.now());
              socket.write(`:${cmd === 'PTTL' ? ms : Math.max(1, Math.ceil(ms / 1000))}\r\n`);
            }
          }
        } else if (cmd === 'GET') {
          const val = this.getValid(args[1]);
          socket.write(val === null ? '$-1\r\n' : `$${Buffer.byteLength(val)}\r\n${val}\r\n`);
        } else if (cmd === 'SET') {
          this.kv.set(args[1], { value: args[2] ?? '', expiresAt: null });
          socket.write('+OK\r\n');
        } else if (cmd === 'DEL') {
          let removed = 0;
          for (const k of args.slice(1)) if (this.kv.delete(k)) removed++;
          socket.write(`:${removed}\r\n`);
        } else {
          socket.write('+OK\r\n');
        }
      }
    });
  }

  private tryParse(input: string): { args: string[]; rest: string } | null {
    if (!input.startsWith('*')) {
      const nl = input.indexOf('\r\n');
      if (nl === -1) return null;
      return {
        args: input.slice(0, nl).trim().split(/\s+/).filter(Boolean),
        rest: input.slice(nl + 2),
      };
    }
    const firstBreak = input.indexOf('\r\n');
    if (firstBreak === -1) return null;
    const count = parseInt(input.slice(1, firstBreak), 10);
    let offset = firstBreak + 2;
    const args: string[] = [];
    for (let i = 0; i < count; i++) {
      if (offset >= input.length || input[offset] !== '$') return null;
      const lenBreak = input.indexOf('\r\n', offset);
      if (lenBreak === -1) return null;
      const byteLen = parseInt(input.slice(offset + 1, lenBreak), 10);
      const valStart = lenBreak + 2;
      const valEnd = valStart + byteLen;
      if (input.length < valEnd + 2) return null;
      args.push(input.slice(valStart, valEnd));
      offset = valEnd + 2;
    }
    return { args, rest: input.slice(offset) };
  }
}

describe('Part 8 — Backend Reliability, Distributed Concurrency & Data Integrity (PostgreSQL)', () => {
  const dbUrl = ensurePart8TestDbUrl();
  let fx: HierarchyRbacFixture;
  let prisma: PrismaClient;
  let prisma2: PrismaClient;
  let authz: AuthorizationService;
  let tasksSvc: TasksService;
  let checklistsSvc: ChecklistsService;
  let remindersSvc1: TaskRemindersService;
  let escalationSvc1: NotificationEscalationService;
  let deliverySvc: NotificationDeliveryService;
  let notifEngine: NotificationEngineService;
  let templateSvc: NotificationTemplateService;
  let notificationsSvc: NotificationsService;
  let automationRt: AutomationRuntimeService;
  let timeSvc1: TimeTrackingService;
  let timeSvc2: TimeTrackingService;
  let approvalActions: ApprovalActionsService;
  let approvalEngine: ApprovalEngineService;
  let approvalGate: ApprovalGateService;
  let evidenceRetention: TaskEvidenceRetentionService;
  let dataRetention: DataRetentionService;
  let entitlements: EntitlementsService;
  let wallets: WalletsService;

  let wsId = '';
  let projectId = '';
  let listId = '';
  let list2Id = '';
  let ownerId = '';
  let memberId = '';
  let statusTodoId = '';
  let statusDoneId = '';
  let statusCancelledId = '';
  let seq = 1;
  const nextTaskNum = () => 9500 + ++seq;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    prisma = fx.prisma;
    prisma2 = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await prisma2.$connect();

    wsId = fx.wsA1Id;
    projectId = fx.projPublicId;
    ownerId = fx.actors.orgAOwner.id;
    memberId = fx.actors.level4Employee.id;

    authz = fx.app.get(AuthorizationService);
    tasksSvc = fx.app.get(TasksService);
    checklistsSvc = fx.app.get(ChecklistsService);
    remindersSvc1 = fx.app.get(TaskRemindersService);
    escalationSvc1 = fx.app.get(NotificationEscalationService);
    deliverySvc = fx.app.get(NotificationDeliveryService);
    notifEngine = fx.app.get(NotificationEngineService);
    templateSvc = fx.app.get(NotificationTemplateService);
    notificationsSvc = fx.app.get(NotificationsService);
    automationRt = fx.app.get(AutomationRuntimeService);
    timeSvc1 = fx.app.get(TimeTrackingService);
    timeSvc2 = new TimeTrackingService(
      prisma2 as unknown as PrismaService,
      authz,
      fx.app.get(AuditService),
      fx.app.get(TaskConfigurationService),
      undefined,
      notificationsSvc,
    );
    approvalActions = fx.app.get(ApprovalActionsService);
    approvalEngine = fx.app.get(ApprovalEngineService);
    approvalGate = fx.app.get(ApprovalGateService);
    evidenceRetention = fx.app.get(TaskEvidenceRetentionService);
    dataRetention = fx.app.get(DataRetentionService);
    entitlements = fx.app.get(EntitlementsService);
    wallets = fx.app.get(WalletsService);

    await prisma.workspaceSubscription.updateMany({
      where: { workspaceId: wsId },
      data: {
        overrides: JSON.stringify({
          grant: [
            'tasks',
            'projects',
            'approvals',
            'checklists',
            'time_tracking',
            'automation',
            'automation_premium',
            'integrations',
            'notifications',
            'ideas',
            'reports',
          ],
          limits: {
            seats: null,
            automation_runs: 100,
            whatsapp_messages: 100,
            platform_email_messages: 100,
          },
        }),
      },
    });
    entitlements.invalidate(wsId);

    const l1 =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsId, projectId, deletedAt: null } })) ||
      (await prisma.taskList.create({ data: { workspaceId: wsId, projectId, name: 'P8 List 1', createdBy: ownerId } }));
    const l2 = await prisma.taskList.create({
      data: { workspaceId: wsId, projectId, name: 'P8 List 2', createdBy: ownerId },
    });
    listId = l1.id;
    list2Id = l2.id;

    const todo =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsId, category: 'NOT_STARTED' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsId, name: 'Todo', category: 'NOT_STARTED', color: '#64748b', sortOrder: 1, isDefault: true },
      }));
    const activeStatus =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsId, category: 'ACTIVE' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsId, name: 'In Progress', category: 'ACTIVE', color: '#3b82f6', sortOrder: 2 },
      }));
    const done =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsId, category: 'DONE' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsId, name: 'Done', category: 'DONE', color: '#10b981', sortOrder: 3 },
      }));
    const cancel =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsId, category: 'CANCELLED' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsId, name: 'Cancelled', category: 'CANCELLED', color: '#ef4444', sortOrder: 4 },
      }));
    expect(activeStatus.id).toBeTruthy();
    statusTodoId = todo.id;
    statusDoneId = done.id;
    statusCancelledId = cancel.id;
  });

  afterAll(async () => {
    await prisma2?.$disconnect().catch(() => undefined);
    await fx?.teardown().catch(() => undefined);
  });

  async function seedTask(overrides: Record<string, any> = {}) {
    const n = nextTaskNum();
    return prisma.task.create({
      data: {
        workspaceId: wsId,
        projectId,
        taskListId: listId,
        statusId: statusTodoId,
        taskNumber: n,
        taskKey: `P8-${n}`,
        title: `Task ${n}`,
        createdBy: ownerId,
        ownerId,
        ...overrides,
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 1 & 3 & 4 & 5: Distributed claims, crashes/expired leases, failed DB claim
  // ---------------------------------------------------------------------------
  describe('1/3/4/5. Distributed job claims, crash recovery & failed DB claim handling', () => {
    it('two OutboxService replicas claim and execute each outbox event strictly once', async () => {
      const outboxA = new OutboxService(prisma as unknown as PrismaService);
      const outboxB = new OutboxService(prisma2 as unknown as PrismaService);
      let executionsA = 0;
      let executionsB = 0;
      outboxA.subscribe('p8.outbox.test', async () => {
        await new Promise((r) => setTimeout(r, 25));
        executionsA++;
      });
      outboxB.subscribe('p8.outbox.test', async () => {
        await new Promise((r) => setTimeout(r, 25));
        executionsB++;
      });

      const evt = await prisma.outboxEvent.create({
        data: {
          workspaceId: wsId,
          eventType: 'p8.outbox.test',
          aggregateType: 'TASK',
          aggregateId: 'agg-1',
          payload: JSON.stringify({ eventId: 'e-1', eventType: 'p8.outbox.test', workspaceId: wsId, data: {} }),
          status: 'PENDING',
        },
      });

      await Promise.all([outboxA.processPendingEvents(), outboxB.processPendingEvents()]);
      expect(executionsA + executionsB).toBe(1);

      const finalRow = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: evt.id } });
      expect(finalRow.status).toBe('PUBLISHED');
    });

    it('recovers stale PROCESSING outbox leases & never runs handlers when DB claim fails', async () => {
      const stale = await prisma.outboxEvent.create({
        data: {
          workspaceId: wsId,
          eventType: 'p8.stale.test',
          aggregateType: 'TASK',
          aggregateId: 'agg-stale',
          payload: JSON.stringify({ eventId: 'e-stale', eventType: 'p8.stale.test', workspaceId: wsId, data: {} }),
          status: 'PROCESSING',
          attempts: 1,
          availableAt: new Date(Date.now() - 600_000),
        },
      });
      await prisma.$executeRaw`UPDATE outbox_events SET updated_at = ${new Date(Date.now() - 300_000)} WHERE id = ${stale.id}`;

      const outboxRec = new OutboxService(prisma as unknown as PrismaService);
      let ran = 0;
      outboxRec.subscribe('p8.stale.test', async () => {
        ran++;
      });
      await outboxRec.processPendingEvents();
      expect(ran).toBe(1);
      expect((await prisma.outboxEvent.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe('PUBLISHED');

      // Failed DB claim must NOT execute handler or pretend { count: 1 }
      let sideEffectOnFail = 0;
      const failingPrisma = {
        $queryRaw: jest.fn().mockRejectedValue(new Error('Simulated DB connection drop')),
        outboxEvent: {
          updateMany: jest.fn().mockRejectedValue(new Error('Simulated DB write failure')),
          findMany: jest.fn().mockResolvedValue([]),
        },
        systemSetting: {
          findUnique: jest.fn().mockRejectedValue(new Error('DB down')),
        },
      } as unknown as PrismaService;
      const outboxFail = new OutboxService(failingPrisma);
      outboxFail.subscribe('*', async () => {
        sideEffectOnFail++;
      });
      await expect(outboxFail.processPendingEvents()).resolves.toBe(0);
      expect(sideEffectOnFail).toBe(0);

      // Escalation service: two replicas claim due escalation strictly once, failed step retries at same level, resolve clears PROCESSING
      const policy = await prisma.notificationEscalationPolicy.create({
        data: {
          workspaceId: wsId,
          name: 'P8 Policy',
          eventKey: 'task.overdue',
          levelsJson: JSON.stringify([
            { level: 1, delayMinutes: 0, maxAttempts: 2, recipientTypes: ['OWNER'], channels: ['IN_APP'] },
            { level: 2, delayMinutes: 10, maxAttempts: 1, recipientTypes: ['OWNER'], channels: ['IN_APP'] },
          ]),
        },
      });
      const escTask = await seedTask({ title: 'Escalation task' });
      const st = await prisma.notificationEscalationState.create({
        data: {
          policyId: policy.id,
          workspaceId: wsId,
          resourceType: 'TASK',
          resourceId: escTask.id,
          currentLevel: 0,
          attemptsAtLevel: 0,
          status: 'ACTIVE',
          nextTriggerAt: new Date(Date.now() - 5_000),
          idempotencyKey: `p8-esc:${escTask.id}`,
        },
      });
      const escReplicaB = new NotificationEscalationService(
        prisma2 as unknown as PrismaService,
        fx.app.get(NotificationAuditService),
      );
      let triggerCount = 0;
      await Promise.all([
        escalationSvc1.processDueEscalations(async () => {
          await new Promise((r) => setTimeout(r, 30));
          triggerCount++;
        }),
        escReplicaB.processDueEscalations(async () => {
          await new Promise((r) => setTimeout(r, 30));
          triggerCount++;
        }),
      ]);
      expect(triggerCount).toBe(1);

      // Delivery error inside step callback -> stays at level 0 with DELIVERY_ERR instead of advancing levels prematurely
      await prisma.notificationEscalationState.update({
        where: { id: st.id },
        data: { status: 'ACTIVE', currentLevel: 0, attemptsAtLevel: 1, nextTriggerAt: new Date(Date.now() - 1000) },
      });
      await escalationSvc1.processDueEscalations(async () => {
        throw new Error('Downstream notification channel unavailable');
      });
      const afterErr = await prisma.notificationEscalationState.findUniqueOrThrow({ where: { id: st.id } });
      expect(afterErr.currentLevel).toBe(0);
      expect(afterErr.status).toBe('ACTIVE');
      expect(afterErr.resolvedReason).toContain('DELIVERY_ERR:1:');

      // resolveEscalationsForResource clears PROCESSING too
      await prisma.notificationEscalationState.update({ where: { id: st.id }, data: { status: 'PROCESSING' } });
      const resolvedCount = await escalationSvc1.resolveEscalationsForResource(wsId, 'TASK', escTask.id, 'COMPLETED');
      expect(resolvedCount).toBe(1);

      // Interrupted PROCESSING EMAIL delivery moves to UNKNOWN_OUTCOME rather than double-sending
      const interrupted = await prisma.notificationDelivery.create({
        data: {
          workspaceId: wsId,
          userId: ownerId,
          eventKey: 'task.assigned',
          idempotencyKey: `p8-int-${Date.now()}`,
          channel: 'EMAIL',
          recipientMasked: 'p***@test.local',
          status: 'PROCESSING',
          lockedBy: 'crashed-worker',
          lockedAt: new Date(Date.now() - 600_000),
          holdReference: 'notif:interrupted-hold-1',
        },
      });
      await deliverySvc.executeSingleDelivery(interrupted.id);
      const afterInt = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: interrupted.id } });
      expect(afterInt.status).toBe('UNKNOWN_OUTCOME');
    });

    it('cancelTaskReminders clears PROCESSING reminders cleanly', async () => {
      const remTask = await seedTask({ dueDate: new Date(Date.now() + 3_600_000) });
      const rem = await prisma.taskReminder.create({
        data: {
          workspaceId: wsId,
          taskId: remTask.id,
          userId: ownerId,
          reminderType: 'BEFORE_DUE_DATE',
          scheduledAt: new Date(),
          status: 'PROCESSING',
          deduplicationKey: `p8-rem-${remTask.id}`,
        },
      });
      await remindersSvc1.cancelTaskReminders(remTask.id, 'TASK_COMPLETED');
      const after = await prisma.taskReminder.findUniqueOrThrow({ where: { id: rem.id } });
      expect(after.status).toBe('CANCELLED');
    });
  });

  // ---------------------------------------------------------------------------
  // 2 & 6 & 12: Recurrence atomicity, updateTask rollback, checklist proof
  // ---------------------------------------------------------------------------
  describe('2/6/12. Recurrence, atomic updateTask rollback & mandatory checklist proof', () => {
    it('prevents duplicate recurrence occurrences across concurrent workers and enforces atomic checklist rollback', async () => {
      const parent = await seedTask({ dueDate: new Date(Date.now() - 3_600_000) });
      await prisma.checklist.create({
        data: {
          workspaceId: wsId,
          taskId: parent.id,
          title: 'Daily SOP',
          sortOrder: 1,
          items: { create: [{ title: 'Verify photo', proofRequired: true, sortOrder: 1 }] },
        },
      });
      const rule = await prisma.recurrenceRule.create({
        data: {
          workspaceId: wsId,
          sourceTaskId: parent.id,
          recurrenceType: 'DAILY',
          frequency: 1,
          timezone: 'UTC',
          startsAt: new Date(Date.now() - 7_200_000),
          nextOccurrenceAt: new Date(Date.now() - 60_000),
          status: 'ACTIVE',
          occurrenceCount: 0,
        },
      });

      const [r1, r2] = await Promise.all([
        tasksSvc.generateNextRecurrenceOccurrence(ownerId, parent.id),
        tasksSvc.generateNextRecurrenceOccurrence(ownerId, parent.id),
      ]);
      expect([Boolean(r1), Boolean(r2)].filter(Boolean).length).toBeGreaterThanOrEqual(1);
      const occs = await prisma.taskOccurrence.findMany({ where: { recurrenceRuleId: rule.id } });
      expect(occs).toHaveLength(1);
      const updatedRule = await prisma.recurrenceRule.findUniqueOrThrow({ where: { id: rule.id } });
      expect(updatedRule.occurrenceCount).toBe(1);

      // Atomic rollback if checklist duplication fails during recurrence generation
      const failParent = await seedTask({ dueDate: new Date(Date.now() - 3_600_000) });
      await prisma.checklist.create({
        data: {
          workspaceId: wsId,
          taskId: failParent.id,
          title: 'Rollback CL',
          sortOrder: 1,
          items: { create: [{ title: 'Step 1', sortOrder: 1 }] },
        },
      });
      const failRule = await prisma.recurrenceRule.create({
        data: {
          workspaceId: wsId,
          sourceTaskId: failParent.id,
          recurrenceType: 'DAILY',
          frequency: 1,
          timezone: 'UTC',
          startsAt: new Date(Date.now() - 7_200_000),
          nextOccurrenceAt: new Date(Date.now() - 60_000),
          status: 'ACTIVE',
          occurrenceCount: 0,
        },
      });
      const spyCl = jest
        .spyOn(checklistsSvc, 'cloneChecklistsResetForOccurrence')
        .mockRejectedValueOnce(new Error('Injected checklist TX failure'));
      await expect(tasksSvc.generateNextRecurrenceOccurrence(ownerId, failParent.id)).rejects.toThrow(
        'Injected checklist TX failure',
      );
      spyCl.mockRestore();
      expect(await prisma.taskOccurrence.count({ where: { recurrenceRuleId: failRule.id } })).toBe(0);
    });

    it('rolls back entire updateTask mutation (title, move, label, completion) when mandatory checklist proof is missing', async () => {
      const task = await seedTask({ title: 'Original Atomic Title' });
      const checklist = await checklistsSvc.createChecklist(ownerId, task.id, { title: 'Proof Check' });
      const item = await checklistsSvc.addItem(ownerId, checklist.id, {
        title: 'Must submit proof',
        proofRequired: true,
      });

      // Attempt updating title + adding inline tag + completing DONE in one call -> must fail and roll back title & labels!
      await expect(
        tasksSvc.updateTask(ownerId, task.id, {
          title: 'Mutated Rolled Back Title',
          inlineTags: [{ name: 'should-rollback' }],
          statusId: statusDoneId,
        } as any),
      ).rejects.toThrow();

      const untouched = await prisma.task.findUniqueOrThrow({
        where: { id: task.id },
        include: { labels: true },
      });
      expect(untouched.title).toBe('Original Atomic Title');
      expect(untouched.statusId).toBe(statusTodoId);
      expect(untouched.labels).toHaveLength(0);

      // Submit proof and verify proofSubmission update on completed item works
      await checklistsSvc.submitItemProof(ownerId, item.id, { proofType: 'COMMENT', comment: 'Initial proof comment' });
      await checklistsSvc.updateItem(ownerId, item.id, { isCompleted: true } as any);
      const updatedItem = await checklistsSvc.updateItem(ownerId, item.id, {
        isCompleted: true,
        proofSubmission: { proofType: 'LINK', comment: 'Updated proof link', proofData: { url: 'https://example.com/proof' } },
      } as any);
      expect(updatedItem).toBeDefined();

      await tasksSvc.updateTask(ownerId, task.id, {
        title: 'Atomic Committed Title',
        taskListId: list2Id,
        inlineTags: [{ name: 'committed-label' }],
      } as any);
      const moved = await prisma.task.findUniqueOrThrow({
        where: { id: task.id },
        include: { labels: { include: { label: true } } },
      });
      expect(moved.taskListId).toBe(list2Id);
      expect(moved.title).toBe('Atomic Committed Title');
      expect(moved.labels.map((l) => l.label.name)).toContain('committed-label');
    });
  });

  // ---------------------------------------------------------------------------
  // 7 & 8: Concurrent timer ops & server-derived durations
  // ---------------------------------------------------------------------------
  describe('7/8. Time tracking advisory locking & server-derived durations', () => {
    it('serializes concurrent startTimer/stopTimer under per-user advisory lock and derives/validates durationSeconds server-side', async () => {
      await prisma.workspaceTaskPolicy.upsert({
        where: { workspaceId: wsId },
        create: { workspaceId: wsId, allowSimultaneousTimers: false, autoPauseRunningTimers: false },
        update: { allowSimultaneousTimers: false, autoPauseRunningTimers: false },
      });
      const t1 = await seedTask({ title: 'Timer T1', ownerId: memberId });
      const t2 = await seedTask({ title: 'Timer T2', ownerId: memberId });
      await prisma.taskAssignment.createMany({
        data: [
          { workspaceId: wsId, taskId: t1.id, userId: memberId, assignedBy: ownerId },
          { workspaceId: wsId, taskId: t2.id, userId: memberId, assignedBy: ownerId },
        ],
      });

      const startResults = await Promise.allSettled([
        timeSvc1.startTimer(memberId, { taskId: t1.id }),
        timeSvc2.startTimer(memberId, { taskId: t2.id }),
      ]);
      expect(startResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(startResults.filter((r) => r.status === 'rejected')).toHaveLength(1);

      const runningCount = await prisma.timeEntry.count({
        where: { userId: memberId, endedAt: null, deletedAt: null },
      });
      expect(runningCount).toBe(1);

      const stopResults = await Promise.allSettled([
        timeSvc1.stopTimer(memberId, {}),
        timeSvc2.stopTimer(memberId, {}),
      ]);
      expect(stopResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(stopResults.filter((r) => r.status === 'rejected')).toHaveLength(1);

      const start = new Date(Date.now() - 3_600_000);
      const end = new Date(Date.now());
      await expect(
        timeSvc1.createManualEntry(memberId, t1.id, {
          startedAt: start.toISOString(),
          endedAt: end.toISOString(),
          durationSeconds: 60,
          description: 'Bad duration',
        }),
      ).rejects.toMatchObject({ response: { code: 'DURATION_MISMATCH' } });

      // Within 60s rounding tolerance -> accepted and stored with exact server-computed duration (3600s)
      const created = await timeSvc1.createManualEntry(memberId, t1.id, {
        startedAt: start.toISOString(),
        endedAt: end.toISOString(),
        durationSeconds: 3580,
        description: 'Valid manual',
      });
      expect(created.durationSeconds).toBe(3600);

      await expect(
        timeSvc1.updateTimeEntry(memberId, created.id, {
          startedAt: start.toISOString(),
          endedAt: end.toISOString(),
          durationSeconds: 9999,
        }),
      ).rejects.toMatchObject({ response: { code: 'DURATION_MISMATCH' } });

      const patched = await timeSvc1.updateTimeEntry(memberId, created.id, { durationSeconds: 1800 });
      expect(patched.durationSeconds).toBe(1800);
      expect(new Date(patched.endedAt!).getTime() - new Date(patched.startedAt).getTime()).toBe(1800 * 1000);
    });
  });

  // ---------------------------------------------------------------------------
  // 9: Notification retry, wallet holds reconciliation, pagination > 500, digest, WA fallback
  // ---------------------------------------------------------------------------
  describe('9. Notification reliability, wallet holds reconciliation, >500 pagination, digest & WhatsApp fallback', () => {
    it('preserves retryCount in bulkRetryFailed, clears holdReference, skips blocked categories, reconciles existing WalletHold, paginates >500, appends digest atomically & derives WhatsApp fallback params', async () => {
      await wallets.credit(wsId, {
        kind: 'CASH',
        amountMinor: 100_000,
        category: 'RECHARGE',
        reason: 'Part 8 test seed',
        reference: `p8-seed:${Date.now()}`,
        actorId: ownerId,
      });
      const delRow = await prisma.notificationDelivery.create({
        data: {
          workspaceId: wsId,
          userId: ownerId,
          eventKey: 'task.assigned',
          idempotencyKey: `p8-retry-${Date.now()}`,
          channel: 'EMAIL',
          recipientMasked: 'p***@test.local',
          status: 'FAILED',
          retryCount: 3,
          maxRetries: 4,
          holdReference: 'notif:old-ref',
          errorCategory: 'NETWORK',
          errorCode: 'ETIMEDOUT',
          errorMessage: 'Timeout',
        },
      });
      const blockedRow = await prisma.notificationDelivery.create({
        data: {
          workspaceId: wsId,
          userId: ownerId,
          eventKey: 'task.assigned',
          idempotencyKey: `p8-consent-${Date.now()}`,
          channel: 'EMAIL',
          recipientMasked: 'p***@test.local',
          status: 'FAILED',
          retryCount: 1,
          errorCategory: 'CONSENT',
        },
      });

      const execSpy = jest.spyOn(deliverySvc, 'executeSingleDelivery').mockResolvedValue(undefined);
      const bulkRes = await deliverySvc.bulkRetryFailed(
        { workspaceId: wsId, limit: 20 },
        { userId: ownerId, label: 'Admin' },
      );
      execSpy.mockRestore();
      expect(bulkRes.retried).toBe(1);

      const retriedRow = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: delRow.id } });
      expect(retriedRow.retryCount).toBe(3);
      expect(retriedRow.maxRetries).toBeGreaterThanOrEqual(7);
      expect(retriedRow.holdReference).toBeNull();
      const untouchedBlocked = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: blockedRow.id } });
      expect(untouchedBlocked.status).toBe('FAILED');

      const holdRef = `notif:${delRow.id}:a0`;
      await prisma.walletHold.create({
        data: {
          workspaceId: wsId,
          reference: holdRef,
          scope: 'NOTIFICATION',
          meterKey: 'platform_email_messages',
          quantity: 1,
          unitPriceMinor: 50,
          unitSize: 1,
          amountMinor: 50,
          currency: 'INR',
          status: 'COMMITTED',
          committedMinor: 50,
          expiresAt: new Date(Date.now() + 60_000),
          settledAt: new Date(),
        },
      });
      const authRes = await (deliverySvc as any).authorizeOfficial(
        { id: delRow.id, workspaceId: wsId, channel: 'EMAIL' },
        'platform_email_messages',
        holdRef,
        {},
      );
      expect(authRes).toMatchObject({ ok: true, auth: { kind: 'ALREADY_COMMITTED', ref: holdRef } });
      expect(await prisma.walletHold.count({ where: { workspaceId: wsId, reference: holdRef } })).toBe(1);

      // Concurrent digest append -> all 5 items preserved under per-digest advisory lock
      const digestKey = `digest:DAILY:${wsId}:${ownerId}:2030-01-01`;
      await Promise.all(
        [1, 2, 3, 4, 5].map((idx) =>
          (notifEngine as any).appendDigestScheduleItem({
            workspaceId: wsId,
            userId: ownerId,
            scheduleType: 'DIGEST_DAILY',
            digestKey,
            digestItem: { title: `Item ${idx}`, body: `Body ${idx}`, eventKey: 'task.assigned' },
            runAt: new Date(Date.now() + 86_400_000),
          }),
        ),
      );
      const sched = await prisma.notificationSchedule.findUniqueOrThrow({ where: { idempotencyKey: digestKey } });
      expect(JSON.parse(sched.payloadJson || '{}').items).toHaveLength(5);

      // WhatsApp template with empty bodyParams [] derives parameters from template placeholders instead of []
      const tpl = await templateSvc.upsertTemplate(
        { userId: ownerId, label: 'Platform Admin', isPlatformAdmin: true },
        {
          workspaceId: wsId,
          eventKey: 'task.assigned',
          channel: 'WHATSAPP',
          name: 'P8 WhatsApp Template',
          bodyTemplate: 'Hello {{assignee_name}}, task {{task_title}} is due!',
          providerTemplateName: 'task_assigned_tpl',
          providerCategory: 'UTILITY',
          bodyParams: [],
        },
      );
      expect(tpl).toBeDefined();
      const rendered = await templateSvc.renderForDelivery({
        workspaceId: wsId,
        eventKey: 'task.assigned',
        channel: 'WHATSAPP',
        variables: { assignee_name: 'Alice', task_title: 'Deploy v2' },
      });
      expect(rendered.bodyParams).toEqual([
        { type: 'text', text: 'Alice' },
        { type: 'text', text: 'Deploy v2' },
      ]);

      // Notification pagination & unread totals beyond 500 records
      const bulkNotifs = Array.from({ length: 525 }, (_, i) => ({
        workspaceId: wsId,
        recipientUserId: memberId,
        type: 'TASK_ASSIGNED',
        eventKey: 'task.assigned',
        title: `Notif ${i}`,
        body: 'Notification body',
        priority: 'MEDIUM',
        resourceType: 'WORKSPACE',
        resourceId: wsId,
      }));
      await prisma.notification.createMany({ data: bulkNotifs });
      const page = await notificationsSvc.getNotifications(memberId, { workspaceId: wsId, limit: 20, offset: 510 } as any);
      expect(page.meta.total).toBeGreaterThanOrEqual(525);
      expect(page.data.length).toBeGreaterThanOrEqual(15);
      const unread = await notificationsSvc.getUnreadCount(memberId, wsId);
      expect(unread.unreadCount).toBeGreaterThanOrEqual(525);
    });
  });

  // ---------------------------------------------------------------------------
  // 10: Disabled-module & suspended-workspace automation + duplicate P2002 quota safety
  // ---------------------------------------------------------------------------
  describe('10. Automation entitlements, suspension & deduplication quota protection', () => {
    it('blocks disabled module and suspended workspace at enqueue() and process(), and never charges quota for duplicate events', async () => {
      const ruleDef = {
        trigger: { key: 'task.created', module: 'Tasks' },
        conditions: [],
        actions: [{ key: 'task.add_comment', config: { body: 'Auto comment' } }],
      };
      const rule = await prisma.automationRule.create({
        data: {
          workspaceId: wsId,
          name: 'P8 Entitlement Rule',
          status: 'ACTIVE',
          triggerKey: 'task.created',
          draft: ruleDef as any,
          publishedVersion: 1,
          ownerId,
          createdById: ownerId,
        },
      });
      const ver = await prisma.automationRuleVersion.create({
        data: {
          ruleId: rule.id,
          version: 1,
          definition: ruleDef as any,
          publishedById: ownerId,
        },
      });
      await prisma.automationRule.update({
        where: { id: rule.id },
        data: { publishedVersionId: ver.id },
      });

      const task = await seedTask({ title: 'Auto target' });
      const baseEvent = {
        eventId: `ev-auto-${Date.now()}`,
        eventType: 'task.created',
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        workspaceId: wsId,
        actorId: ownerId,
        resourceType: 'task',
        resourceId: task.id,
        resourceVersion: 1,
        data: { taskId: task.id, taskKey: task.taskKey, title: task.title },
      };

      // Suspend workspace -> onEvent refuses to enqueue
      await prisma.workspace.update({ where: { id: wsId }, data: { status: 'SUSPENDED' } });
      entitlements.invalidate(wsId);
      await automationRt.onEvent(baseEvent);
      expect(await prisma.automationRun.count({ where: { ruleId: rule.id } })).toBe(0);

      // Restore workspace -> enqueue twice concurrently for SAME eventId -> only 1 AutomationRun and only 1 usage count
      await prisma.workspace.update({ where: { id: wsId }, data: { status: 'ACTIVE' } });
      entitlements.invalidate(wsId);
      await Promise.all([automationRt.onEvent(baseEvent), automationRt.onEvent(baseEvent)]);
      expect(await prisma.automationRun.count({ where: { ruleId: rule.id } })).toBe(1);

      const month = `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, '0')}`;
      const usageCounter = await prisma.usageCounter.findUnique({
        where: { workspaceId_metric_period: { workspaceId: wsId, metric: 'automation_runs', period: month } },
      });
      expect(usageCounter?.value || 0).toBe(1);

      // Revoke `automation` module before process() runs -> workOnce skips cleanly without executing action
      const prevSub = await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: wsId } });
      const prevOverrides = prevSub.overrides;
      await prisma.workspaceSubscription.update({
        where: { workspaceId: wsId },
        data: { overrides: JSON.stringify({ grant: [], revoke: ['automation'], limits: { seats: null, automation_runs: 100 } }) },
      });
      entitlements.invalidate(wsId);
      await automationRt.workOnce();
      const settledRun = await prisma.automationRun.findFirstOrThrow({
        where: { ruleId: rule.id },
        include: { steps: true },
      });
      expect(settledRun.status).toBe('CANCELLED');
      expect(settledRun.error).toContain('Required module "automation" is not enabled');
      expect(settledRun.steps.every((s) => s.status === 'SKIPPED')).toBe(true);
      expect(await prisma.taskComment.count({ where: { taskId: task.id } })).toBe(0);

      await prisma.workspaceSubscription.update({ where: { workspaceId: wsId }, data: { overrides: prevOverrides } });
      entitlements.invalidate(wsId);
    });
  });

  // ---------------------------------------------------------------------------
  // 11: Concurrent approval decisions, ACTIVATE_DEPENDENTS, non-TASK seat(), closeStage() signoff
  // ---------------------------------------------------------------------------
  describe('11. Approval engine concurrency, ACTIVATE_DEPENDENTS, entityType & stage closure sign-off', () => {
    it('prevents CANCELLED/RELATED_TO predecessors from blocking ACTIVATE_DEPENDENTS, preserves non-TASK entityType, and refreshes client sign-off on closeStage', async () => {
      const wf = await prisma.approvalWorkflow.create({
        data: {
          workspaceId: wsId,
          name: 'P8 Approval WF',
          module: 'TASK',
          status: 'ACTIVE',
          stages: '[]',
          allowSelfApproval: true,
        },
      });
      const tApprove = await seedTask({ title: 'Concurrent Approve' });
      const req = await prisma.approvalRequest.create({
        data: {
          workspaceId: wsId,
          taskId: tApprove.id,
          workflowId: wf.id,
          requestedById: memberId,
          title: 'Sign off',
          module: 'TASK',
          entityType: 'TASK',
          entityId: tApprove.id,
          status: 'IN_REVIEW',
          engineVersion: 2,
          currentStage: 1,
          totalStages: 1,
          pendingChange: { type: 'STATUS', statusId: statusDoneId } as any,
          submissionVersion: 1,
          definition: {
            version: 2,
            stages: [{ order: 1, name: 'S1', mode: 'ANY', deadlineHours: 24, approvers: [{ type: 'USER', userId: ownerId }] }],
            actions: { approved: [], rejected: [], changesRequested: [] },
          } as any,
        },
      });
      const stg = await prisma.approvalRequestStage.create({
        data: {
          workspaceId: wsId,
          requestId: req.id,
          submissionVersion: 1,
          sequence: 1,
          nodeId: 's1',
          nodeType: 'APPROVAL',
          name: 'S1',
          mode: 'ANY',
          status: 'ACTIVE',
          config: {} as any,
        },
      });
      await prisma.approvalStageApprover.create({
        data: {
          workspaceId: wsId,
          stageId: stg.id,
          userId: ownerId,
          status: 'PENDING',
          source: 'RULE',
          reason: 'Owner approver',
        },
      });

      const [d1, d2] = await Promise.allSettled([
        approvalEngine.decide(ownerId, req.id, { decision: 'APPROVE', submissionVersion: 1 }),
        approvalEngine.decide(ownerId, req.id, { decision: 'REJECT', submissionVersion: 1, comment: 'No' }),
      ]);
      expect([d1.status, d2.status].sort()).toEqual(['fulfilled', 'rejected']);

      // ACTIVATE_DEPENDENTS: C (DONE) + X (CANCELLED) + R (RELATED_TO) -> D activates cleanly
      const cTask = await seedTask({ statusId: statusDoneId, completedAt: new Date(), title: 'Predecessor C' });
      const xCancelled = await seedTask({ statusId: statusCancelledId, completedAt: new Date(), title: 'Cancelled X' });
      const rRelated = await seedTask({ statusId: statusTodoId, title: 'Related Open R' });
      const dDependent = await seedTask({ statusId: statusTodoId, title: 'Dependent D' });
      await prisma.taskDependency.createMany({
        data: [
          { workspaceId: wsId, predecessorTaskId: cTask.id, successorTaskId: dDependent.id, dependencyType: 'FINISH_TO_START', lagMinutes: 0, createdBy: ownerId },
          { workspaceId: wsId, predecessorTaskId: xCancelled.id, successorTaskId: dDependent.id, dependencyType: 'FINISH_TO_START', lagMinutes: 0, createdBy: ownerId },
          { workspaceId: wsId, predecessorTaskId: rRelated.id, successorTaskId: dDependent.id, dependencyType: 'RELATED_TO', lagMinutes: 0, createdBy: ownerId },
        ],
      });
      const actRes = await (approvalActions as any).execute(
        { id: 'exec-1', type: 'ACTIVATE_DEPENDENTS', config: {}, actorId: ownerId },
        { id: 'req-act', workspaceId: wsId, taskId: cTask.id, requestedById: ownerId },
      );
      expect(actRes.started).toContain(dDependent.id);

      // seat() with non-TASK entityType (MILESTONE) preserves MILESTONE on ClientApproval row
      const milestone = await prisma.milestone.create({
        data: { workspaceId: wsId, projectId, title: 'M1', targetDate: new Date(Date.now() + 86_400_000), createdBy: ownerId },
      });
      const mReq = await prisma.approvalRequest.create({
        data: {
          workspaceId: wsId,
          projectId,
          requestedById: memberId,
          title: 'Milestone Client Signoff',
          module: 'PROJECT',
          entityType: 'MILESTONE',
          entityId: milestone.id,
          status: 'IN_REVIEW',
          engineVersion: 2,
          currentStage: 1,
          totalStages: 1,
          pendingChange: { type: 'NONE' } as any,
        },
      });
      const mStage = await prisma.approvalRequestStage.create({
        data: {
          workspaceId: wsId,
          requestId: mReq.id,
          submissionVersion: 1,
          sequence: 1,
          nodeId: 'ms1',
          nodeType: 'APPROVAL',
          name: 'Client',
          mode: 'ANY',
          status: 'ACTIVE',
          config: {} as any,
        },
      });
      await prisma.$transaction(async (tx) => {
        await (approvalEngine as any).seat(
          { tx, request: mReq, actorId: ownerId, def: { stages: [] }, graph: { nodes: [] }, now: new Date() },
          mStage.id,
          { userId: ownerId, source: 'CLIENT', reason: 'External client', isExternal: true },
        );
      });
      const caMilestone = await prisma.clientApproval.findFirstOrThrow({
        where: { projectId, entityId: milestone.id },
      });
      expect(caMilestone.entityType).toBe('MILESTONE');

      // Stage closure closes pending ClientApproval and refreshes clientApprovalStatus
      const tSign = await seedTask({ title: 'Task stage signoff', clientApprovalStatus: 'AWAITING_CLIENT_APPROVAL' });
      const stReq = await prisma.approvalRequest.create({
        data: {
          workspaceId: wsId,
          projectId,
          taskId: tSign.id,
          requestedById: memberId,
          title: 'Stage close test',
          module: 'TASK',
          entityType: 'TASK',
          entityId: tSign.id,
          status: 'IN_REVIEW',
          engineVersion: 2,
          currentStage: 1,
          totalStages: 1,
          pendingChange: { type: 'NONE' } as any,
        },
      });
      const stStage = await prisma.approvalRequestStage.create({
        data: {
          workspaceId: wsId,
          requestId: stReq.id,
          submissionVersion: 1,
          sequence: 1,
          nodeId: 'cs1',
          nodeType: 'APPROVAL',
          name: 'External',
          mode: 'ANY',
          status: 'ACTIVE',
          config: {} as any,
        },
      });
      const caTask = await prisma.clientApproval.create({
        data: {
          workspaceId: wsId,
          projectId,
          approvalStageId: stStage.id,
          entityType: 'TASK',
          entityId: tSign.id,
          title: 'Client review',
          status: 'AWAITING_CLIENT_APPROVAL',
          requestedById: memberId,
          completionCycle: 1,
        },
      });
      await prisma.approvalStageApprover.create({
        data: {
          workspaceId: wsId,
          stageId: stStage.id,
          userId: ownerId,
          status: 'PENDING',
          source: 'CLIENT',
          reason: 'External reviewer',
          isExternal: true,
        },
      });
      await prisma.$transaction(async (tx) => {
        await (approvalEngine as any).closeStage(
          { tx, request: stReq, actorId: ownerId, def: { stages: [] }, graph: { nodes: [] }, now: new Date() },
          stStage,
          'APPROVED',
        );
      });
      expect((await prisma.clientApproval.findUniqueOrThrow({ where: { id: caTask.id } })).status).toBe('NOT_REQUESTED');
      expect((await prisma.task.findUniqueOrThrow({ where: { id: tSign.id } })).clientApprovalStatus).toBe('NOT_REQUESTED');
    });
  });

  // ---------------------------------------------------------------------------
  // 13 & 14 & 15: Evidence retention cursor progression, lease ownership, backup-status concurrency
  // ---------------------------------------------------------------------------
  describe('13/14/15. Retention cursor batching, lease ownership & backup-status concurrency', () => {
    it('advances evidence retention cursor across small batches without starving later tasks', async () => {
      const rules = JSON.stringify({ version: 1, location: { required: true }, retentionDays: 7 });
      const oldDate = new Date(Date.now() - 30 * 86_400_000);
      const tIds: string[] = [];
      for (let i = 0; i < 4; i++) {
        const t = await seedTask({ completionEvidenceRules: rules });
        tIds.push(t.id);
        await prisma.taskCompletionProof.create({
          data: {
            workspaceId: wsId,
            taskId: t.id,
            version: 1,
            proofType: 'COMMENT',
            notes: `Sensitive note ${i}`,
            evidenceJson: JSON.stringify({ location: { lat: 1, lng: 2 } }),
            submittedById: memberId,
            submittedAt: oldDate,
            reviewedAt: oldDate,
            status: 'APPROVED',
          },
        });
      }
      await prisma.systemSetting.deleteMany({ where: { key: { in: ['ops.evidenceRetentionLease', 'ops.evidenceRetentionCursor'] } } });
      const res = await evidenceRetention.sweep(new Date(), 'APPLY', { batchSize: 2 });
      expect(res.skippedDueToLease).not.toBe(true);
      expect(res.proofsExpired).toBeGreaterThanOrEqual(4);
      const redactedCount = await prisma.taskCompletionProof.count({
        where: { taskId: { in: tIds }, evidenceJson: { contains: '"expiredAt"' } },
      });
      expect(redactedCount).toBe(4);
    });

    it('enforces lease ownership across acquireSystemLease / releaseSystemLease and DataRetentionService', async () => {
      const leaseKey = `ops.p8TestLease.${Date.now()}`;
      const t0 = new Date('2030-01-01T10:00:00.000Z');
      const leaseA = await acquireSystemLease(prisma, {
        key: leaseKey,
        ownerId: 'worker-A',
        ttlMs: 10_000,
        now: t0,
      });
      expect(leaseA).not.toBeNull();
      expect(
        await acquireSystemLease(prisma2, { key: leaseKey, ownerId: 'worker-B', ttlMs: 10_000, now: new Date(t0.getTime() + 5_000) }),
      ).toBeNull();
      const tExpired = new Date(t0.getTime() + 15_000);
      const leaseB = await acquireSystemLease(prisma2, {
        key: leaseKey,
        ownerId: 'worker-B',
        ttlMs: 30_000,
        now: tExpired,
      });
      expect(leaseB).not.toBeNull();
      // Stalled worker-A cannot release worker-B's active lease!
      expect(await releaseSystemLease(prisma, leaseA!, tExpired)).toBe(false);
      // Worker-C still cannot steal worker-B's lease
      expect(
        await acquireSystemLease(prisma, { key: leaseKey, ownerId: 'worker-C', ttlMs: 10_000, now: tExpired }),
      ).toBeNull();
      expect(await releaseSystemLease(prisma2, leaseB!, tExpired)).toBe(true);

      expect(await (dataRetention as any).takeLease(new Date(), 10)).toBe(true);
      await (dataRetention as any).releaseLease();
    });

    it('serializes concurrent backup-status mutations on PG and flags overdue missing restore drill', async () => {
      await prisma.systemSetting.deleteMany({ where: { key: { in: ['ops.backupStatus', 'ops.lastBackupAt'] } } });
      await Promise.all([
        recordBackupRun(prisma as any, {
          kind: 'db',
          status: 'SUCCESS',
          startedAt: '2026-12-09T21:00:00.000Z',
          finishedAt: '2026-12-09T21:05:00.000Z',
        }),
        recordRestoreDrill(prisma2 as any, {
          status: 'PASSED',
          at: '2026-12-09T22:00:00.000Z',
          detail: 'verified 10 tables',
        }),
        recordAlertSent(prisma as any, new Date('2026-12-09T22:01:00.000Z')),
      ]);
      const status = await readBackupStatus(prisma as any);
      expect(status.lastSuccess?.finishedAt).toBe('2026-12-09T21:05:00.000Z');
      expect(status.lastRestoreDrill?.status).toBe('PASSED');
      expect(status.lastAlertAt).toBe('2026-12-09T22:01:00.000Z');

      const oldHealth = assessBackupHealth(
        {
          firstBackupAt: '2026-01-01T00:00:00.000Z',
          lastSuccess: { kind: 'db', status: 'SUCCESS', startedAt: '2026-03-01T09:00:00.000Z', finishedAt: '2026-03-01T09:05:00.000Z' },
          lastRun: { kind: 'db', status: 'SUCCESS', startedAt: '2026-03-01T09:00:00.000Z', finishedAt: '2026-03-01T09:05:00.000Z' },
          recentRuns: [],
        },
        new Date('2026-03-01T12:00:00.000Z'),
      );
      expect(oldHealth.problems.join(' ')).toContain('No restore drill');
    });
  });

  // ---------------------------------------------------------------------------
  // 16 & 17: Shared Redis rate limiting across replicas + degraded fallback + ApprovalGate TX check
  // ---------------------------------------------------------------------------
  describe('16/17. Distributed Redis rate limiting across replicas, degraded fallback & production approval gate TX', () => {
    it('shares throttler, auth rate limiter and notification usage counters across replicas and degrades safely offline', async () => {
      const resp = new SharedFakeRespServer();
      const port = await resp.start();
      const makeCfg = (p: number) =>
        ({
          get: (k: string, def?: any) => {
            if (k === 'redis.host') return '127.0.0.1';
            if (k === 'redis.port') return p;
            if (k === 'redis.db') return 0;
            if (k === 'redis.keyPrefix') return 'atmp:';
            if (k === 'redis.retryBaseDelayMs') return 25;
            if (k === 'redis.retryMaxDelayMs') return 100;
            return def;
          },
        }) as unknown as ConfigService;

      const redisA = new RedisService(makeCfg(port));
      const redisB = new RedisService(makeCfg(port));
      try {
        redisA.onModuleInit();
        redisB.onModuleInit();
        const waitReady = async (svc: RedisService) => {
          for (let i = 0; i < 60 && !svc.isReady(); i++) await new Promise((r) => setTimeout(r, 25));
          expect(svc.isReady()).toBe(true);
        };
        await Promise.all([waitReady(redisA), waitReady(redisB)]);

        const throttlerA = new RedisThrottlerStorage(redisA);
        const throttlerB = new RedisThrottlerStorage(redisB);
        const hit1 = await throttlerA.increment('shared-ip-1', 60_000);
        const hit2 = await throttlerB.increment('shared-ip-1', 60_000);
        const hit3 = await throttlerA.increment('shared-ip-1', 60_000);
        expect([hit1.totalHits, hit2.totalHits, hit3.totalHits]).toEqual([1, 2, 3]);

        const limiterA = new RateLimiterService(makeCfg(port), redisA);
        const limiterB = new RateLimiterService(makeCfg(port), redisB);
        await limiterA.consume('login', 'user-1', 2, 60);
        await limiterB.consume('login', 'user-1', 2, 60);
        await expect(limiterA.consume('login', 'user-1', 2, 60)).rejects.toMatchObject({ status: 429 });

        const usageA = new NotificationUsageService(prisma as unknown as PrismaService, redisA);
        const usageB = new NotificationUsageService(prisma2 as unknown as PrismaService, redisB);
        expect(await usageA.checkAndConsumeRateLimit(`p8:${wsId}`, 2)).toBe(true);
        expect(await usageB.checkAndConsumeRateLimit(`p8:${wsId}`, 2)).toBe(true);
        expect(await usageA.checkAndConsumeRateLimit(`p8:${wsId}`, 2)).toBe(false);

        await resp.stop();
        for (let i = 0; i < 40 && redisA.isReady(); i++) await new Promise((r) => setTimeout(r, 25));
        const deg1 = await throttlerA.increment('degraded-key', 60_000);
        const deg2 = await throttlerA.increment('degraded-key', 60_000);
        expect([deg1.totalHits, deg2.totalHits]).toEqual([1, 2]);

        await resp.start(port);
        await waitReady(redisA);
        const recoveredHit = await throttlerA.increment('recovered-key', 60_000);
        expect(recoveredHit.totalHits).toBe(1);
      } finally {
        await redisA.onModuleDestroy();
        await redisB.onModuleDestroy();
        await resp.stop();
      }
    });

    it('verifies production ApprovalGateService.created runs inside caller tx and rolls back hold cleanly on tx abort', async () => {
      await prisma.workspaceTaskPolicy.upsert({
        where: { workspaceId: wsId },
        create: { workspaceId: wsId, approvalMasterEnabled: true },
        update: { approvalMasterEnabled: true },
      });
      await prisma.approvalWorkflow.create({
        data: {
          workspaceId: wsId,
          name: 'P8 Gate Creation WF',
          module: 'TASK',
          status: 'ACTIVE',
          stages: JSON.stringify([{ order: 1, name: 'S1', mode: 'ANY', approvers: [{ type: 'USER', userId: ownerId }] }]),
          isDefault: true,
        },
      });

      const gateTask = await seedTask({ title: 'Gate TX rollback check' });
      await expect(
        prisma.$transaction(async (tx) => {
          await approvalGate.created(memberId, gateTask.id, tx as any);
          throw new Error('Abort TX after gate hold');
        }),
      ).rejects.toThrow('Abort TX after gate hold');

      const afterAbort = await prisma.task.findUniqueOrThrow({ where: { id: gateTask.id } });
      expect(afterAbort.approvalHold).toBeNull();
      expect(await prisma.approvalRequest.count({ where: { taskId: gateTask.id } })).toBe(0);
    });
  });
});
