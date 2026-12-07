import * as net from 'net';
import { AddressInfo } from 'net';
import {
  isBlockedAddress,
  ALLOWED_SMTP_PORTS,
} from '../../src/modules/integrations-hub/core/net-guard';
import { vettedAddress } from '../../src/modules/integrations-hub/messaging/workspace-smtp.service';
import { SmtpTransportService } from '../../src/modules/notifications/services/smtp-transport.service';
import {
  NotificationDispatchGuardService,
  findBlockingOptOut,
  isEventStillRelevant,
} from '../../src/modules/notifications/services/notification-dispatch-guard.service';
import {
  NotificationDeliveryService,
  UNKNOWN_OUTCOME_STATUS,
} from '../../src/modules/notifications/services/notification-delivery.service';
import {
  NOTIFICATION_PROVIDER_CAPABILITIES,
  billingOwnerForDelivery,
} from '../../src/modules/notifications/constants/notification-provider-capabilities';
import { summarizeBillingOwnership } from '../../src/modules/notifications/services/notification-usage.service';
import { TaskActionExecutorsRegistrar } from '../../src/modules/automations/runtime/task-action-executors';
import {
  AutomationExecutorRegistry,
  StepContext,
} from '../../src/modules/automations/runtime/runtime.types';

/**
 * Part 5A — security and reliability gaps in the existing notification pipeline:
 * SMTP SSRF / DNS rebinding, send-time consent and relevance checks, unknown provider outcomes,
 * provider capability descriptors, billing ownership, and idempotent Automation Studio notification steps.
 */

type Behaviour = 'ACCEPT' | 'SILENT_AFTER_BODY' | 'REJECT_AFTER_BODY' | 'SILENT_GREETING';

/** Minimal SMTP stand-in on 127.0.0.1 with a chosen failure mode. */
async function fakeSmtp(behaviour: Behaviour) {
  const received: string[] = [];
  const server = net.createServer((sock) => {
    if (behaviour === 'SILENT_GREETING') return; // never says 220
    sock.write('220 fake ESMTP\r\n');
    let inData = false;
    let buf = '';
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (inData) {
        if (!buf.includes('\r\n.\r\n')) return;
        inData = false;
        received.push(buf);
        buf = '';
        if (behaviour === 'ACCEPT') sock.write('250 2.0.0 queued\r\n');
        if (behaviour === 'REJECT_AFTER_BODY') sock.write('554 5.7.1 rejected\r\n');
        return; // SILENT_AFTER_BODY: no answer
      }
      let idx: number;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') sock.write('250-fake\r\n250 8BITMIME\r\n');
        else if (cmd === 'MAIL' || cmd === 'RCPT' || cmd === 'NOOP') sock.write('250 ok\r\n');
        else if (cmd === 'DATA') {
          sock.write('354 go ahead\r\n');
          inData = true;
          return;
        } else if (cmd === 'QUIT') sock.end('221 bye\r\n');
        else sock.write('502 unknown\r\n');
      }
    });
    sock.on('error', () => undefined);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  return { port, received, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const mail = { to: 'person@example.com', subject: 'Hello', text: 'Body' };

describe('Part 5A — SMTP outbound network security', () => {
  it('blocks IPv4-mapped and IPv4-compatible IPv6 written in hex (loopback, metadata, private)', () => {
    expect(isBlockedAddress('::ffff:7f00:1')).toBe(true); // 127.0.0.1
    expect(isBlockedAddress('::ffff:a9fe:a9fe')).toBe(true); // 169.254.169.254 metadata
    expect(isBlockedAddress('::a00:1')).toBe(true); // 10.0.0.1
    expect(isBlockedAddress('::ffff:5db8:d822')).toBe(false); // 93.184.216.34, public
    expect(isBlockedAddress('169.254.169.254')).toBe(true);
    expect(isBlockedAddress('2606:4700::1111')).toBe(false);
  });

  describe('vettedAddress (production rules)', () => {
    const prev = process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
    beforeAll(() => delete process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK);
    afterAll(() => {
      if (prev === undefined) delete process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
      else process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK = prev;
    });

    it('only allows the SMTP ports', async () => {
      expect(ALLOWED_SMTP_PORTS).toEqual([25, 465, 587, 2525]);
      await expect(vettedAddress({ host: '93.184.216.34', port: 6379 })).rejects.toMatchObject({
        code: 'PORT_NOT_ALLOWED',
      });
      await expect(vettedAddress({ host: '93.184.216.34', port: 22 })).rejects.toMatchObject({
        code: 'PORT_NOT_ALLOWED',
      });
    });

    it('refuses private, loopback, metadata and internal names', async () => {
      for (const host of [
        '127.0.0.1',
        '10.1.2.3',
        '192.168.1.10',
        '169.254.169.254',
        'localhost',
        'metadata.google.internal',
        'mail.corp.local',
      ]) {
        await expect(vettedAddress({ host, port: 587 })).rejects.toMatchObject({
          code: 'BLOCKED_HOST',
        });
      }
    });

    it('returns the checked public address the socket must connect to', async () => {
      await expect(vettedAddress({ host: '93.184.216.34', port: 587 })).resolves.toBe(
        '93.184.216.34',
      );
    });
  });

  it('connects to the vetted address, not a fresh DNS answer for the host name', async () => {
    const srv = await fakeSmtp('ACCEPT');
    try {
      const res = await new SmtpTransportService().sendEmail(
        // The name does not resolve at all: success proves the socket used connectAddress.
        {
          host: 'smtp.never-resolves.invalid',
          connectAddress: '127.0.0.1',
          port: srv.port,
          encryptionMode: 'NONE',
          senderEmail: 'a@example.com',
          timeoutMs: 3000,
        },
        mail,
      );
      expect(res).toMatchObject({ success: true, status: 'ACCEPTED' });
      expect(srv.received).toHaveLength(1);
    } finally {
      await srv.close();
    }
  });
});

describe('Part 5A — ambiguous SMTP outcomes', () => {
  const cfg = (port: number) => ({
    host: '127.0.0.1',
    port,
    encryptionMode: 'NONE' as const,
    senderEmail: 'a@example.com',
    timeoutMs: 400,
  });

  it('reports TIMEOUT (outcome unknown) when the server goes silent after receiving the body', async () => {
    const srv = await fakeSmtp('SILENT_AFTER_BODY');
    try {
      const res = await new SmtpTransportService().sendEmail(cfg(srv.port), mail);
      expect(res.success).toBe(false);
      expect(res.status).toBe('TIMEOUT');
      expect(srv.received).toHaveLength(1);
    } finally {
      await srv.close();
    }
  });

  it('reports a retryable FAILED when the server times out before the body was sent', async () => {
    const srv = await fakeSmtp('SILENT_GREETING');
    try {
      const res = await new SmtpTransportService().sendEmail(cfg(srv.port), mail);
      expect(res).toMatchObject({ success: false, status: 'FAILED', errorCategory: 'TIMEOUT' });
    } finally {
      await srv.close();
    }
  });

  it('reports a definite FAILED with the code when the server rejects the body', async () => {
    const srv = await fakeSmtp('REJECT_AFTER_BODY');
    try {
      const res = await new SmtpTransportService().sendEmail(cfg(srv.port), mail);
      expect(res).toMatchObject({ success: false, status: 'FAILED', smtpResponseCode: '554' });
    } finally {
      await srv.close();
    }
  });
});

describe('Part 5A — send-time relevance and consent', () => {
  it('drops reminders for closed tasks, decided approvals and closed projects', () => {
    const openTask = {
      kind: 'TASK' as const,
      deleted: false,
      archived: false,
      completed: false,
      statusCategory: 'ACTIVE',
    };
    expect(isEventStillRelevant('task.overdue', openTask)).toEqual({ relevant: true });
    expect(
      isEventStillRelevant('task.overdue', { ...openTask, statusCategory: 'DONE' }),
    ).toMatchObject({ relevant: false, reason: 'TASK_CLOSED' });
    expect(
      isEventStillRelevant('task.reminder.triggered', { ...openTask, completed: true }),
    ).toMatchObject({ relevant: false });
    expect(isEventStillRelevant('task.due_soon', { ...openTask, deleted: true })).toMatchObject({
      reason: 'TASK_DELETED',
    });
    expect(isEventStillRelevant('task.due_today', null)).toMatchObject({
      relevant: false,
      reason: 'TASK_NOT_FOUND',
    });
    expect(
      isEventStillRelevant('approval.reminder', { kind: 'APPROVAL', status: 'PENDING' }),
    ).toEqual({ relevant: true });
    expect(
      isEventStillRelevant('approval.reminder', { kind: 'APPROVAL', status: 'IN_REVIEW' }),
    ).toEqual({ relevant: true });
    for (const status of ['APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'WITHDRAWN']) {
      expect(
        isEventStillRelevant('approval.escalated', { kind: 'APPROVAL', status }),
      ).toMatchObject({ relevant: false, reason: 'APPROVAL_DECIDED' });
    }
    expect(
      isEventStillRelevant('project.overdue', {
        kind: 'PROJECT',
        status: 'COMPLETED',
        deleted: false,
        archived: false,
      }),
    ).toMatchObject({ relevant: false });
    // Events without a rule are never dropped by this check
    expect(isEventStillRelevant('task.assigned', null)).toEqual({ relevant: true });
  });

  it('finds opt-outs by channel, workspace scope and category; in-app is never blocked', () => {
    const consents = [
      {
        scopeKey: 'ws-2',
        channel: 'WHATSAPP',
        category: 'ALL',
        status: 'OPTED_OUT',
        source: 'WEBHOOK_STOP',
      },
      {
        scopeKey: 'GLOBAL',
        channel: 'EMAIL',
        category: 'REMINDERS',
        status: 'OPTED_OUT',
        source: 'USER_SETTINGS',
      },
      {
        scopeKey: 'GLOBAL',
        channel: 'WEB_PUSH',
        category: 'ALL',
        status: 'OPTED_IN',
        source: 'USER_SETTINGS',
      },
    ];
    expect(
      findBlockingOptOut(consents, { channel: 'WHATSAPP', workspaceId: 'ws-1', category: null })
        .blocked,
    ).toBe(false);
    expect(
      findBlockingOptOut(consents, { channel: 'WHATSAPP', workspaceId: 'ws-2', category: null }),
    ).toEqual({ blocked: true, source: 'WEBHOOK_STOP' });
    expect(
      findBlockingOptOut(consents, { channel: 'EMAIL', workspaceId: 'ws-1', category: 'REMINDERS' })
        .blocked,
    ).toBe(true);
    expect(
      findBlockingOptOut(consents, {
        channel: 'EMAIL',
        workspaceId: 'ws-1',
        category: 'TASK_UPDATE',
      }).blocked,
    ).toBe(false);
    expect(
      findBlockingOptOut(consents, { channel: 'WEB_PUSH', workspaceId: 'ws-1', category: null })
        .blocked,
    ).toBe(false);
    expect(
      findBlockingOptOut([{ ...consents[0], channel: 'IN_APP', scopeKey: 'GLOBAL' }], {
        channel: 'IN_APP',
        workspaceId: 'ws-1',
        category: null,
      }).blocked,
    ).toBe(false);
  });

  function guardWith(overrides: Record<string, any>) {
    const prisma: any = {
      notificationConsent: { findMany: jest.fn().mockResolvedValue([]) },
      task: { findFirst: jest.fn().mockResolvedValue(null) },
      approvalRequest: { findFirst: jest.fn().mockResolvedValue(null) },
      project: { findFirst: jest.fn().mockResolvedValue(null) },
      milestone: { findFirst: jest.fn().mockResolvedValue(null) },
      ...overrides,
    };
    return { guard: new NotificationDispatchGuardService(prisma), prisma };
  }
  const row = {
    channel: 'EMAIL',
    eventKey: 'approval.reminder',
    userId: 'u-1',
    workspaceId: 'ws-1',
    resourceType: 'APPROVAL',
    resourceId: 'ap-1',
  };

  it('blocks an approval reminder decided while it waited, reading only the delivery workspace', async () => {
    const { guard, prisma } = guardWith({
      approvalRequest: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED' }) },
    });
    await expect(guard.check(row, {})).resolves.toMatchObject({
      ok: false,
      category: 'RELEVANCE',
      code: 'EVENT_NO_LONGER_RELEVANT',
    });
    expect(prisma.approvalRequest.findFirst).toHaveBeenCalledWith({
      where: { id: 'ap-1', workspaceId: 'ws-1' },
      select: { status: true },
    });
  });

  it('blocks when consent was revoked after queueing, before any resource lookup', async () => {
    const { guard, prisma } = guardWith({
      notificationConsent: {
        findMany: jest.fn().mockResolvedValue([
          {
            scopeKey: 'GLOBAL',
            channel: 'EMAIL',
            category: 'ALL',
            status: 'OPTED_OUT',
            source: 'USER_SETTINGS',
          },
        ]),
      },
    });
    await expect(guard.check(row, {})).resolves.toMatchObject({
      ok: false,
      category: 'CONSENT',
      code: 'CONSENT_REVOKED_BEFORE_DELIVERY',
    });
    expect(prisma.approvalRequest.findFirst).not.toHaveBeenCalled();
  });

  it('passes an open approval, and never looks up a record of another kind than the delivery points at', async () => {
    const open = guardWith({
      approvalRequest: { findFirst: jest.fn().mockResolvedValue({ status: 'PENDING' }) },
    });
    await expect(open.guard.check(row, {})).resolves.toEqual({ ok: true });

    // milestone.overdue is filed under its project: the milestone table must not be asked (it would report "missing")
    const ms = guardWith({});
    await expect(
      ms.guard.check(
        { ...row, eventKey: 'milestone.overdue', resourceType: 'PROJECT', resourceId: 'p-1' },
        {},
      ),
    ).resolves.toEqual({ ok: true });
    expect(ms.prisma.milestone.findFirst).not.toHaveBeenCalled();
  });

  it('skips the consent query for in-app deliveries', async () => {
    const { guard, prisma } = guardWith({
      task: {
        findFirst: jest.fn().mockResolvedValue({
          deletedAt: null,
          isArchived: false,
          archivedAt: null,
          completedAt: null,
          status: { category: 'ACTIVE' },
        }),
      },
    });
    await expect(
      guard.check(
        {
          ...row,
          channel: 'IN_APP',
          eventKey: 'task.overdue',
          resourceType: 'TASK',
          resourceId: 't-1',
        },
        {},
      ),
    ).resolves.toEqual({ ok: true });
    expect(prisma.notificationConsent.findMany).not.toHaveBeenCalled();
  });
});

describe('Part 5A — delivery worker', () => {
  function makeWorker(opts: { guardVerdict?: any; emailResult?: any }) {
    const row = {
      id: 'd-1',
      status: 'PENDING',
      channel: 'EMAIL',
      eventKey: 'task.overdue',
      userId: 'u-1',
      workspaceId: 'ws-1',
      resourceType: 'TASK',
      resourceId: 't-1',
      payloadJson: '{}',
      recipientAddressEncrypted: 'sealed',
      retryCount: 0,
      maxRetries: 4,
      idempotencyKey: 'k',
      subject: 'Overdue',
      correlationId: null,
      providerKey: null,
      failedAt: null,
    };
    const prisma: any = {
      notificationDelivery: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(row),
        update: jest.fn().mockResolvedValue({}),
      },
      notificationDeliveryAttempt: { create: jest.fn().mockResolvedValue({}) },
      notificationMute: { findFirst: jest.fn().mockResolvedValue(null) },
      notificationChannelConfig: {
        findUnique: jest.fn().mockResolvedValue({
          isEnabled: true,
          isForcedDisabled: false,
          rateLimitPerMinute: 120,
          dailyLimit: null,
          monthlyLimit: null,
          quotaWarningThresholdPct: 80,
          quotaExhaustedAction: 'BLOCK',
        }),
      },
    };
    const providers: any = {
      sendEmailViaConfiguredProviders: jest
        .fn()
        .mockResolvedValue(opts.emailResult ?? { success: true, status: 'ACCEPTED' }),
    };
    const usage: any = {
      checkAndConsumeRateLimit: jest.fn().mockResolvedValue(true),
      checkAndReserveQuota: jest.fn().mockResolvedValue({ allowed: true }),
      recordOutcomeCounter: jest.fn(),
    };
    const policy: any = {
      getSystemSettings: jest.fn().mockResolvedValue({ retryBaseBackoffSeconds: 60 }),
    };
    const recipients: any = {
      canUserAccessNotificationTarget: jest
        .fn()
        .mockResolvedValue({ allowed: true, isPrivateResource: false }),
    };
    const guard: any = { check: jest.fn().mockResolvedValue(opts.guardVerdict ?? { ok: true }) };
    const secretBox: any = {
      open: jest.fn().mockReturnValue('person@example.com'),
      seal: jest.fn(),
    };
    const svc = new NotificationDeliveryService(
      prisma,
      secretBox,
      {} as any,
      providers,
      {} as any,
      usage,
      policy,
      {} as any,
      {} as any,
      undefined,
      recipients,
      guard,
    );
    jest.spyOn(svc as any, 'openAddress').mockReturnValue('person@example.com');
    const failover = jest.spyOn(svc as any, 'maybeTriggerFailover').mockResolvedValue(undefined);
    const retry = jest.spyOn(svc as any, 'scheduleRetryOrFail').mockResolvedValue(undefined);
    return { svc, prisma, providers, failover, retry, guard };
  }

  it('suppresses before contacting any provider when the guard refuses', async () => {
    const w = makeWorker({
      guardVerdict: {
        ok: false,
        category: 'RELEVANCE',
        code: 'EVENT_NO_LONGER_RELEVANT',
        message: 'Not sent: task closed before delivery.',
      },
    });
    await w.svc.executeSingleDelivery('d-1');
    expect(w.providers.sendEmailViaConfiguredProviders).not.toHaveBeenCalled();
    expect(w.prisma.notificationDelivery.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SUPPRESSED',
          errorCode: 'EVENT_NO_LONGER_RELEVANT',
        }),
      }),
    );
  });

  it('marks an ambiguous provider timeout UNKNOWN_OUTCOME with no retry and no fallback', async () => {
    const w = makeWorker({
      emailResult: {
        success: false,
        status: 'TIMEOUT',
        providerKey: 'WORKSPACE_SMTP:c-1',
        errorCategory: 'TIMEOUT',
        errorMessage: 'timed out',
      },
    });
    await w.svc.executeSingleDelivery('d-1');
    expect(w.retry).not.toHaveBeenCalled();
    expect(w.failover).not.toHaveBeenCalled();
    expect(w.prisma.notificationDelivery.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: UNKNOWN_OUTCOME_STATUS,
          errorCategory: 'AMBIGUOUS',
          providerKey: 'WORKSPACE_SMTP:c-1',
        }),
      }),
    );
  });

  it('still retries a definite, retryable failure', async () => {
    const w = makeWorker({
      emailResult: {
        success: false,
        status: 'FAILED',
        errorCategory: 'TIMEOUT',
        errorMessage: 'connect timed out',
      },
    });
    await w.svc.executeSingleDelivery('d-1');
    expect(w.retry).toHaveBeenCalledTimes(1);
  });
});

describe('Part 5A — provider capabilities and billing ownership', () => {
  it('describes each provider once, claims no unverified status, and names what blocks partial providers', () => {
    const ids = NOTIFICATION_PROVIDER_CAPABILITIES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of NOTIFICATION_PROVIDER_CAPABILITIES) {
      if (p.readiness !== 'OPERATIONAL') expect(p.blocked.length).toBeGreaterThan(0);
      if (p.statusSource === 'NONE')
        expect(p.reportedStatuses).not.toEqual(expect.arrayContaining(['DELIVERED']));
      // Descriptors carry field names only, never values
      expect(JSON.stringify(p)).not.toMatch(/-----BEGIN|EAA[A-Za-z0-9]{20}/);
    }
    const intellix = NOTIFICATION_PROVIDER_CAPABILITIES.find((p) => p.id === 'WHATSAPP_INTELLIX')!;
    expect(intellix.readiness).toBe('PARTIAL');
    expect(intellix.reportedStatuses).not.toContain('DELIVERED');
  });

  it('resolves who bears the cost from the provider key', () => {
    expect(billingOwnerForDelivery('IN_APP', null)).toBe('NONE');
    expect(billingOwnerForDelivery('EMAIL', 'SMTP_PRIMARY')).toBe('PLATFORM');
    expect(billingOwnerForDelivery('EMAIL', 'WORKSPACE_SMTP:c-1')).toBe('WORKSPACE_PROVIDER');
    expect(billingOwnerForDelivery('WHATSAPP', 'WORKSPACE_WHATSAPP:c-2')).toBe(
      'WORKSPACE_PROVIDER',
    );
    expect(billingOwnerForDelivery('WHATSAPP', 'WHATSAPP_INTELLIX')).toBe('PLATFORM');
  });

  it('folds delivery counts per channel and billing owner, counting unknown outcomes separately', () => {
    const rows = summarizeBillingOwnership([
      { channel: 'EMAIL', providerKey: 'SMTP_PRIMARY', status: 'ACCEPTED', _count: { _all: 5 } },
      {
        channel: 'EMAIL',
        providerKey: 'WORKSPACE_SMTP:c-1',
        status: 'ACCEPTED',
        _count: { _all: 3 },
      },
      {
        channel: 'EMAIL',
        providerKey: 'WORKSPACE_SMTP:c-1',
        status: 'UNKNOWN_OUTCOME',
        _count: { _all: 1 },
      },
      {
        channel: 'WHATSAPP',
        providerKey: 'WHATSAPP_INTELLIX',
        status: 'DELIVERED',
        _count: { _all: 2 },
      },
    ]);
    expect(rows).toEqual([
      { channel: 'EMAIL', billingOwner: 'PLATFORM', handedOver: 5, unknownOutcome: 0 },
      { channel: 'EMAIL', billingOwner: 'WORKSPACE_PROVIDER', handedOver: 4, unknownOutcome: 1 },
      { channel: 'WHATSAPP', billingOwner: 'PLATFORM', handedOver: 2, unknownOutcome: 0 },
    ]);
  });
});

describe('Part 5A — Automation Studio notification step', () => {
  it('registers Send notification as idempotent and passes the step operation key to the engine', async () => {
    const registry = new AutomationExecutorRegistry();
    const runStudioAction = jest
      .fn()
      .mockResolvedValue({ notificationDispatched: 1, deliveryIds: ['d-1'] });
    new TaskActionExecutorsRegistrar(registry, { runStudioAction } as any).onModuleInit();
    const exec = registry.get('notifications.action.send_notification', 1)!;
    expect(exec).toBeDefined();
    expect(exec.idempotentRetry).toBe(true);
    const ctx: StepContext = {
      workspaceId: 'ws-1',
      runId: 'r-1',
      stepId: 's-1',
      nodeId: 'n-1',
      operationKey: 'op-123',
      principalId: 'u-1',
      resource: { type: 'task', id: 't-1' },
      input: { eventKey: 'task.updated' },
      chainDepth: 0,
      attempt: 2,
      now: new Date(),
    };
    await exec.execute(ctx);
    expect(runStudioAction).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'SEND_NOTIFICATION', operationKey: 'op-123' }),
    );
    // Non-idempotent actions stay held for review on an unknown outcome
    expect(registry.get('tasks.action.add_comment', 1)?.idempotentRetry ?? false).toBe(false);
  });
});
