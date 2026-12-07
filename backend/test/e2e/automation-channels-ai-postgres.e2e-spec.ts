import { createHmac } from 'crypto';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { AutomationRuntimeService } from '../../src/modules/automations/runtime/automation-runtime.service';
import { AutomationStudioService } from '../../src/modules/automations/runtime/automation-studio.service';
import { AUTOMATION_CLOCK, Clock } from '../../src/modules/automations/runtime/runtime.types';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { WalletsService } from '../../src/modules/saas/core/wallets.service';
import { CentralWalletService } from '../../src/modules/saas/core/central-wallet.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { NotificationDeliveryService } from '../../src/modules/notifications/services/notification-delivery.service';
import { NotificationEngineService } from '../../src/modules/notifications/services/notification-engine.service';
import { NotificationProviderService } from '../../src/modules/notifications/services/notification-provider.service';
import { NotificationWebhookService } from '../../src/modules/notifications/services/notification-webhook.service';
import { channelRouterRegistry } from '../../src/modules/integrations-hub/core/channel-router.registry';
import { HubCoreService } from '../../src/modules/integrations-hub/core/hub-core.service';
import { OpenRouterClient } from '../../src/modules/ai/openrouter/openrouter.client';
import { AiSettingsService } from '../../src/modules/ai/services/ai-settings.service';
import { AiCatalogService } from '../../src/modules/ai/services/ai-catalog.service';

/**
 * Automation Studio Part 6 on PostgreSQL 16: the notification engine and delivery worker, the Google Calendar sync
 * queue and the Intellix AI Engine, each behind a deterministic sandbox seam (provider sends, channel-router
 * connection state, OpenRouter client). No outbound traffic; test funds are adjustment entries in this test DB only.
 *
 * TEST_DATABASE_URL=<…/task_management_domainpack_test> npx jest --config ./test/jest-e2e.json \
 *   test/e2e/automation-channels-ai-postgres.e2e-spec.ts
 */
jest.setTimeout(240000);

type SendMode = 'ok' | 'timeout' | 'fail';

describe('Automation Studio Part 6 — channels, Calendar and AI (PostgreSQL, sandbox providers)', () => {
  let fx: HierarchyRbacFixture;
  let runtime: AutomationRuntimeService;
  let studio: AutomationStudioService;
  let worker: NotificationDeliveryService;
  let wallets: WalletsService;
  let central: CentralWalletService;
  let clock: Clock;
  const nowMs = Date.now();
  let ws: string;
  let owner: string;
  let listId: string;
  let todoId: string;
  let seq = 11000;

  // ---- sandbox seams
  const sent: Array<{ channel: string; to: string; workspaceChannel: boolean; mode: SendMode }> =
    [];
  let sendMode: SendMode = 'ok';
  let ownConnection = false;
  const aiCalls: Array<{ schema: string }> = [];
  let aiReply: (schemaName: string, body: unknown) => unknown = () => ({});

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
  const publish = async (actor: string, name: string, definition: Record<string, unknown>) => {
    const created = await studio.createStudioRule(actor, ws, { name, definition });
    await studio.publish(actor, created.ruleId, { expectedRevision: 1 });
    return created.ruleId;
  };
  const manualRule = (
    actor: string,
    name: string,
    action: ReturnType<typeof node>,
    more: { nodes?: unknown[]; edges?: unknown[] } = {},
  ) =>
    publish(
      actor,
      name,
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          action,
          ...(more.nodes || []),
        ],
        [edge('t', action.id), ...(more.edges || [])],
      ),
    );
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
  const deliver = async (rounds = 3) => {
    for (let i = 0; i < rounds; i++) await worker.runWorkerTick();
  };
  const runOf = (id: string) =>
    fx.prisma.automationRun.findUniqueOrThrow({ where: { id }, include: { steps: true } });
  const stepOf = async (runId: string, nodeId: string) =>
    (await runOf(runId)).steps.find((s) => s.nodeId === nodeId)!;
  const start = async (ruleId: string, taskId: string, actor = owner) =>
    (await studio.startManual(actor, ruleId, { taskId })).runId;
  const newTask = (title: string, extra: Record<string, unknown> = {}) =>
    fx.prisma.task.create({
      data: {
        workspaceId: ws,
        taskListId: listId,
        taskNumber: ++seq,
        taskKey: `CH-${seq}`,
        title,
        priority: 'LOW',
        statusId: todoId,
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
  const deliveriesOf = async (runId: string, nodeId: string) => {
    const s = await stepOf(runId, nodeId);
    return fx.prisma.notificationDelivery.findMany({
      where: { idempotencyKey: { contains: `:auto:${s.operationKey}:` } },
    });
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    runtime = fx.app.get(AutomationRuntimeService);
    studio = fx.app.get(AutomationStudioService);
    worker = fx.app.get(NotificationDeliveryService);
    wallets = fx.app.get(WalletsService);
    central = fx.app.get(CentralWalletService);
    clock = fx.app.get(AUTOMATION_CLOCK) as Clock;
    clock.now = () => new Date(nowMs);
    ws = fx.wsA1Id;
    owner = fx.actors.orgAOwner.id;
    const { prisma } = fx;
    todoId = (
      (await prisma.taskStatus.findFirst({
        where: { workspaceId: ws, category: 'NOT_STARTED' },
      })) ||
      (await prisma.taskStatus.create({
        data: {
          workspaceId: ws,
          name: 'Open',
          category: 'NOT_STARTED',
          color: '#64748b',
          sortOrder: 1,
          isDefault: true,
        },
      }))
    ).id;
    listId = (
      await prisma.taskList.create({
        data: { workspaceId: ws, name: 'Channels', createdBy: owner },
      })
    ).id;
    await prisma.workspaceSubscription.updateMany({
      where: { workspaceId: ws },
      data: {
        overrides: JSON.stringify({
          grant: ['automation', 'tasks', 'projects', 'departments', 'ai'],
          limits: { automations_max: 500, automation_runs: 100000 },
        }),
      },
    });
    fx.app.get(EntitlementsService).invalidate(ws);
    const wsRow = await prisma.workspace.findUniqueOrThrow({
      where: { id: ws },
      select: { enabledModules: true },
    });
    const mods = JSON.parse(wsRow.enabledModules || 'null') as string[] | null;
    if (mods && !mods.includes('billing'))
      await prisma.workspace.update({
        where: { id: ws },
        data: { enabledModules: JSON.stringify([...mods, 'billing']) },
      });
    const settings = await prisma.workspaceSettings.findUnique({ where: { workspaceId: ws } });
    const smods = JSON.parse(settings?.enabledModules || 'null') as string[] | null;
    if (smods && !smods.includes('billing'))
      await prisma.workspaceSettings.update({
        where: { workspaceId: ws },
        data: { enabledModules: JSON.stringify([...smods, 'billing']) },
      });
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws, owner, false);

    // Sandbox: provider sends (platform and workspace-owned) and workspace connection state
    const providers = fx.app.get(NotificationProviderService) as unknown as Record<string, unknown>;
    const fake =
      (channel: string) => async (msg: { to?: string; toPhone?: string; workspaceId?: string }) => {
        const workspaceChannel = ownConnection;
        sent.push({ channel, to: String(msg.to || msg.toPhone), workspaceChannel, mode: sendMode });
        if (sendMode === 'timeout')
          return {
            success: false,
            status: 'TIMEOUT',
            errorCategory: 'TIMEOUT',
            errorMessage: 'sandbox timeout',
            usedWorkspaceChannel: workspaceChannel,
          };
        if (sendMode === 'fail')
          return {
            success: false,
            status: 'FAILED',
            errorCategory: 'NETWORK',
            errorMessage: 'sandbox failure',
            usedWorkspaceChannel: workspaceChannel,
          };
        return {
          success: true,
          status: 'SENT',
          providerKey: workspaceChannel ? 'WORKSPACE_SANDBOX' : 'PLATFORM_SANDBOX',
          providerMessageId: `wamid.${sent.length}`,
          usedWorkspaceChannel: workspaceChannel,
        };
      };
    providers.sendEmailViaConfiguredProviders = fake('EMAIL');
    providers.sendWhatsAppTemplateViaProvider = fake('WHATSAPP');
    const router = channelRouterRegistry.router as unknown as Record<string, unknown> | undefined;
    if (router) router.hasActiveWorkspaceConnection = async () => ownConnection;
    else
      (channelRouterRegistry as unknown as { router: unknown }).router = {
        hasActiveWorkspaceConnection: async () => ownConnection,
      };

    // Sandbox: OpenRouter (catalog, key check, chat) — the real engine, ledger and validation run
    const or = fx.app.get(OpenRouterClient) as unknown as Record<string, unknown>;
    or.listModels = async () => [
      {
        id: 'sandbox/model',
        name: 'Sandbox',
        context_length: 32000,
        pricing: { prompt: '0.000001', completion: '0.000002' },
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        supported_parameters: ['response_format', 'structured_outputs'],
        top_provider: { max_completion_tokens: 4000, context_length: 32000 },
      },
    ];
    or.keyInfo = async () => ({ limit: 10, usage: 0 });
    or.generation = async () => ({
      totalCostUsd: null,
      promptTokens: null,
      completionTokens: null,
    });
    or.chat = async (
      _key: string,
      req: { response_format?: { json_schema?: { name: string } } },
    ) => {
      const schema = req.response_format?.json_schema?.name || 'text';
      aiCalls.push({ schema });
      const out = aiReply(schema, req);
      return {
        generationId: `gen-${aiCalls.length}`,
        model: 'sandbox/model',
        provider: 'sandbox',
        content: typeof out === 'string' ? out : JSON.stringify(out),
        finishReason: 'stop',
        usage: {
          promptTokens: 120,
          completionTokens: 30,
          reasoningTokens: 0,
          cachedTokens: 0,
          costUsd: 0.0002,
        },
      };
    };
    const ai = fx.app.get(AiSettingsService);
    await ai.setPlatformKey('sk-or-v1-sandbox-key', null);
    await ai.markPlatformKeyVerified();
    const platform = await ai.platformConfig();
    await ai.savePlatformConfig(
      {
        ...platform,
        enabled: true,
        allowedPlanCodes: [],
        defaultTextModel: 'sandbox/model',
      } as never,
      null,
    );
    await ai.saveWorkspaceConfig(
      ws,
      { ...(await ai.workspaceConfig(ws)), enabled: true } as never,
      owner,
    );
    await (
      fx.app.get(AiCatalogService) as unknown as { ensureLoaded: () => Promise<void> }
    ).ensureLoaded();
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  // ------------------------------------------------------------------ notifications

  it('in-app: resolves people at send time, deduplicates them, and a retried step sends nothing twice', async () => {
    const task = await newTask('Visit the client');
    await fx.prisma.taskAssignment.create({
      data: {
        taskId: task.id,
        userId: fx.actors.level3Lead.id,
        workspaceId: ws,
        assignedBy: owner,
      },
    });
    const rule = await manualRule(
      owner,
      'Tell the team',
      node('m', 'notifications.action.send_message', {
        channels: ['IN_APP'],
        groups: ['TASK_ASSIGNEE'],
        memberIds: [fx.actors.level3Lead.id, fx.actors.level2Manager.id],
        title: 'Heads up: {{trigger.task.title}}',
        message: 'Please look at {{trigger.task.key}}.',
      }),
    );
    const before = await balance();
    const runId = await start(rule, task.id);
    await drain();
    await deliver();
    const run = await runOf(runId);
    expect(run.status).toBe('SUCCEEDED');
    const rows = await deliveriesOf(runId, 'm');
    expect(rows.map((r) => r.userId).sort()).toEqual(
      [fx.actors.level2Manager.id, fx.actors.level3Lead.id].sort(),
    );
    expect(rows.every((r) => r.status === 'DELIVERED')).toBe(true);
    const notes = await fx.prisma.notification.findMany({
      where: { workspaceId: ws, title: 'Heads up: Visit the client' },
    });
    expect(notes).toHaveLength(2);
    // Replay: the same logical operation dispatched again (a retried step) finds the same deliveries
    const engine = fx.app.get(NotificationEngineService);
    const s = await stepOf(runId, 'm');
    await engine.dispatch({
      eventKey: 'automation.message',
      workspaceId: ws,
      actorId: owner,
      resourceType: 'TASK',
      resourceId: task.id,
      occurrenceKey: `auto:${s.operationKey}`,
      suppressSelf: false,
      variables: { title: 'Heads up: Visit the client', message: 'again' },
      metadata: {
        overrideChannels: ['IN_APP'],
        overrideRecipientTypes: ['TASK_ASSIGNEE'],
        overrideSpecificUserIds: [fx.actors.level2Manager.id],
        platformChargeAllowed: false,
      },
    });
    await deliver();
    expect(await deliveriesOf(runId, 'm')).toHaveLength(2);
    expect(
      await fx.prisma.notification.count({
        where: { workspaceId: ws, title: 'Heads up: Visit the client' },
      }),
    ).toBe(2);
    expect(await balance()).toBe(before);
  });

  it('a recipient who cannot see the record, or has left, gets nothing', async () => {
    const task = await newTask('Private plan', { projectId: fx.projPrivateId });
    const rule = await manualRule(
      owner,
      'Private notice',
      node('m', 'notifications.action.send_message', {
        channels: ['IN_APP'],
        memberIds: [fx.actors.level4Employee.id, fx.actors.level2Manager.id],
        title: 'Private {{trigger.task.title}}',
        message: 'x',
      }),
    );
    const runId = await start(rule, task.id);
    await drain();
    await deliver();
    const delivered = (
      await fx.prisma.notification.findMany({ where: { title: 'Private Private plan' } })
    ).map((n) => n.recipientUserId);
    expect(delivered).not.toContain(fx.actors.level4Employee.id);
    expect((await runOf(runId)).status).toBe('SUCCEEDED');
  });

  it('quiet hours hold a message instead of sending it', async () => {
    await fx.prisma.notificationQuietHours.upsert({
      where: { userId: fx.actors.wsAdmin.id },
      create: {
        userId: fx.actors.wsAdmin.id,
        enabled: true,
        dndUntil: new Date(Date.now() + 3 * 3600_000),
      },
      update: { enabled: true, dndUntil: new Date(Date.now() + 3 * 3600_000) },
    });
    try {
      const task = await newTask('Quiet');
      const rule = await manualRule(
        owner,
        'Quiet notice',
        node('m', 'notifications.action.send_message', {
          channels: ['IN_APP'],
          memberIds: [fx.actors.wsAdmin.id],
          title: 'Quiet one',
          message: 'x',
        }),
      );
      const runId = await start(rule, task.id);
      await drain();
      await deliver();
      const out = (await stepOf(runId, 'm')).output as { deferred: number };
      expect(out.deferred).toBe(1);
      expect(await fx.prisma.notification.count({ where: { title: 'Quiet one' } })).toBe(0);
    } finally {
      await fx.prisma.notificationQuietHours.delete({ where: { userId: fx.actors.wsAdmin.id } });
    }
  });

  it('email/WhatsApp without the workspace’s own account is refused (no platform charge), with nothing sent', async () => {
    ownConnection = false;
    const task = await newTask('No channel');
    const rule = await manualRule(
      owner,
      'WhatsApp only',
      node('m', 'notifications.action.send_message', {
        channels: ['WHATSAPP'],
        whatsappTemplate: 'task_update',
        memberIds: [fx.actors.wsAdmin.id],
        title: 't',
        message: 'x',
      }),
    );
    const before = {
      balance: await balance(),
      sent: sent.length,
      holds: await fx.prisma.walletHold.count({ where: { workspaceId: ws } }),
    };
    const runId = await start(rule, task.id);
    await drain();
    const step = await stepOf(runId, 'm');
    expect(step.status).toBe('FAILED');
    expect(step.failureCode).toBe('CHANNELS_UNAVAILABLE');
    expect(sent.length).toBe(before.sent);
    expect(await balance()).toBe(before.balance);
    expect(await fx.prisma.walletHold.count({ where: { workspaceId: ws } })).toBe(before.holds);
    // Mixed request: in-app goes, email is listed as refused
    const mixed = await manualRule(
      owner,
      'Mixed',
      node('m', 'notifications.action.send_message', {
        channels: ['IN_APP', 'EMAIL'],
        memberIds: [fx.actors.wsAdmin.id],
        title: 'Mixed',
        message: 'x',
      }),
    );
    const r2 = await start(mixed, task.id);
    await drain();
    const out = (await stepOf(r2, 'm')).output as {
      channels: string[];
      refusedChannels: Array<{ channel: string; reason: string }>;
    };
    expect(out.channels).toEqual(['IN_APP']);
    expect(out.refusedChannels).toEqual([
      { channel: 'EMAIL', reason: 'PLATFORM_CHARGE_NOT_AUTHORIZED' },
    ]);
  });

  it('workspace-owned WhatsApp: accepted, externally billed, callbacks deduplicated and never regress', async () => {
    ownConnection = true;
    sendMode = 'ok';
    const task = await newTask('Own WhatsApp');
    const rule = await manualRule(
      owner,
      'Own WA',
      node('m', 'notifications.action.send_message', {
        channels: ['WHATSAPP'],
        whatsappTemplate: 'task_update',
        memberIds: [fx.actors.wsAdmin.id],
        title: 't',
        message: 'x',
      }),
    );
    const before = await balance();
    const runId = await start(rule, task.id);
    await drain();
    await deliver();
    const [row] = await deliveriesOf(runId, 'm');
    expect(row.status).toBe('ACCEPTED');
    expect(row.billingMode).toBe('WORKSPACE_OWNED');
    expect(row.billingAmountMinor).toBe(0);
    expect(await balance()).toBe(before);

    // Signed callbacks: DELIVERED, then a duplicate, then an older SENT (out of order)
    const hooks = fx.app.get(NotificationWebhookService);
    const providers = fx.app.get(NotificationProviderService) as unknown as Record<string, unknown>;
    const realRuntime = providers.getActiveWhatsAppRuntimeConfig;
    providers.getActiveWhatsAppRuntimeConfig = async () => ({
      providerKey: 'SANDBOX_WA',
      webhookSigningSecret: 'sandbox-secret',
    });
    try {
      const post = (status: string, ts: number) => {
        const body = {
          entry: [
            {
              changes: [
                {
                  value: {
                    statuses: [{ id: row.providerMessageId, status, timestamp: String(ts) }],
                  },
                },
              ],
            },
          ],
        };
        const raw = Buffer.from(JSON.stringify(body));
        const sig = `sha256=${createHmac('sha256', 'sandbox-secret').update(raw).digest('hex')}`;
        return hooks.handleWhatsAppWebhook({ body, rawBody: raw, signatureHeader: sig });
      };
      const t0 = Math.floor(Date.now() / 1000);
      await post('delivered', t0 + 2);
      await post('delivered', t0 + 2);
      await post('sent', t0 + 1);
      const after = await fx.prisma.notificationDelivery.findUniqueOrThrow({
        where: { id: row.id },
      });
      expect(after.status).toBe('DELIVERED');
      expect(
        await fx.prisma.notificationWebhookEvent.count({
          where: { providerMessageId: row.providerMessageId },
        }),
      ).toBe(2);
      // Unsigned callback is refused
      await expect(
        hooks.handleWhatsAppWebhook({ body: { entry: [] }, rawBody: Buffer.from('{"entry":[]}') }),
      ).rejects.toBeTruthy();
      // Without a configured secret callbacks are refused too (fail closed)
      providers.getActiveWhatsAppRuntimeConfig = async () => ({
        providerKey: 'SANDBOX_WA',
        webhookSigningSecret: '',
      });
      await expect(
        hooks.handleWhatsAppWebhook({ body: { entry: [] }, rawBody: Buffer.from('{"entry":[]}') }),
      ).rejects.toBeTruthy();
    } finally {
      providers.getActiveWhatsAppRuntimeConfig = realRuntime;
    }
  });

  it('a provider timeout is an unknown outcome: no retry, no fallback, until an admin resolves it', async () => {
    ownConnection = true;
    sendMode = 'timeout';
    const task = await newTask('Timeout');
    const rule = await manualRule(
      owner,
      'Timeout WA',
      node('m', 'notifications.action.send_message', {
        channels: ['WHATSAPP'],
        whatsappTemplate: 'task_update',
        fallbackChannel: 'IN_APP',
        memberIds: [fx.actors.wsAdmin.id],
        title: 'Timeout',
        message: 'x',
      }),
    );
    const runId = await start(rule, task.id);
    await drain();
    const calls = sent.length;
    await deliver(4);
    expect(sent.length).toBe(calls + 1);
    const rows = await deliveriesOf(runId, 'm');
    expect(rows.map((r) => r.status)).toEqual(['UNKNOWN_OUTCOME']);
    expect(
      await fx.prisma.notificationDelivery.count({ where: { fallbackFromDeliveryId: rows[0].id } }),
    ).toBe(0);
    // Wait out every retry window: still one send
    const later = await fx.prisma.notificationDelivery.update({
      where: { id: rows[0].id },
      data: { nextRetryAt: new Date(0) },
    });
    await deliver(3);
    expect(sent.length).toBe(calls + 1);
    // A member cannot resolve; an admin with billing.manage can
    const denied = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${ws}/notification-deliveries/${later.id}/resolve`,
      { outcome: 'SENT' },
    );
    expect(denied.status).toBe(403);
    const ok = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${ws}/notification-deliveries/${later.id}/resolve`,
      { outcome: 'SENT' },
    );
    expect(ok.status).toBeLessThan(300);
    expect(
      (await fx.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: later.id } })).status,
    ).toBe('ACCEPTED');
    sendMode = 'ok';
  });

  it('platform-paid sends stay with the wallet: sufficient funds commit once; a timeout keeps the hold; insufficient funds send nothing paid', async () => {
    // A non-automation platform WhatsApp delivery (the notification module's own metered path), sandbox provider
    ownConnection = false;
    sendMode = 'ok';
    const currency =
      (await fx.prisma.wallet.findFirst({ where: { workspaceId: ws } }))?.currency || 'INR';
    await fx.prisma.usageRate.upsert({
      where: { metric: 'whatsapp_messages' },
      create: {
        metric: 'whatsapp_messages',
        amountMinor: 50,
        unitSize: 1,
        currency,
        isActive: true,
        restrictWhenEmpty: true,
      } as never,
      update: { amountMinor: 50, unitSize: 1, currency, isActive: true } as never,
    });
    const fundTo = async (target: number) => {
      const have = await central.available(ws);
      if (have < target)
        await wallets.credit(ws, {
          kind: 'CASH',
          amountMinor: target - have,
          category: 'ADJUSTMENT',
          reason: 'test funds',
          reference: `fund:${++seq}`,
        });
      if (have > target) {
        let left = have - target;
        for (const w of await fx.prisma.wallet.findMany({ where: { workspaceId: ws } })) {
          const take = Math.min(left, w.balanceMinor);
          if (take > 0)
            await wallets.debit(ws, {
              kind: w.kind as 'CASH',
              amountMinor: take,
              category: 'ADJUSTMENT',
              reason: 'test funds',
              reference: `drain:${++seq}`,
            });
          left -= take;
        }
      }
    };
    const paidTask = await newTask('Paid notice');
    const enqueue = (key: string) =>
      worker.enqueueDelivery({
        workspaceId: ws,
        userId: fx.actors.wsAdmin.id,
        eventKey: 'task.assigned',
        eventId: key,
        correlationId: key,
        idempotencyKey: `paid-test:${key}`,
        channel: 'WHATSAPP',
        resourceType: 'TASK',
        resourceId: paidTask.id,
        recipientAddress: '+10000000001',
        subject: 'Paid',
        payload: { providerTemplateName: 'task_update', fallbackToInAppOnBillingBlock: false },
        priority: 'MEDIUM',
      } as never);
    await fundTo(100);
    const ok = await enqueue('p1');
    await deliver();
    let row = await fx.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: ok!.id } });
    expect(row.status).toBe('ACCEPTED');
    expect(row.billingAmountMinor).toBe(50);
    expect(
      await fx.prisma.walletTransaction.count({
        where: { workspaceId: ws, reference: { startsWith: `hold:${row.holdReference}` } },
      }),
    ).toBe(1);
    expect(await central.available(ws)).toBe(50);

    // Timeout after the hold: the hold stays (no release, no second send), so funds stay reserved until resolved
    sendMode = 'timeout';
    const t = await enqueue('p2');
    const calls = sent.length;
    await deliver(3);
    row = await fx.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: t!.id } });
    expect(row.status).toBe('UNKNOWN_OUTCOME');
    expect(sent.length).toBe(calls + 1);
    expect((await central.getHold(row.holdReference!))?.status).toBe('HELD');
    expect(await central.available(ws)).toBe(0);
    // Resolved as not sent: the hold is released, nothing is charged
    const res = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${ws}/notification-deliveries/${row.id}/resolve`,
      { outcome: 'NOT_SENT' },
    );
    expect(res.status).toBeLessThan(300);
    expect((await central.getHold(row.holdReference!))?.status).toBe('RELEASED');
    expect(await central.available(ws)).toBe(50);

    // Insufficient funds: suppressed by billing, provider never called
    sendMode = 'ok';
    await fundTo(10);
    const poor = await enqueue('p3');
    const c3 = sent.length;
    await deliver();
    row = await fx.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: poor!.id } });
    expect(row.status).toBe('SUPPRESSED');
    expect(row.errorCategory).toBe('BILLING');
    expect(sent.length).toBe(c3);
    expect(await central.available(ws)).toBe(10);
    await fx.prisma.usageRate.update({
      where: { metric: 'whatsapp_messages' },
      data: { isActive: false },
    });
  });

  it('an automation delivery never falls through to the paid platform sender even if the own account disappears', async () => {
    ownConnection = true;
    sendMode = 'ok';
    const task = await newTask('Connection drops');
    const rule = await manualRule(
      owner,
      'Drop',
      node('m', 'notifications.action.send_message', {
        channels: ['WHATSAPP'],
        whatsappTemplate: 'task_update',
        memberIds: [fx.actors.wsAdmin.id],
        title: 'Drop',
        message: 'x',
      }),
    );
    const runId = await start(rule, task.id);
    await drain(); // verdict taken while connected
    ownConnection = false; // gone before the worker sends
    const before = { sent: sent.length, balance: await balance() };
    await deliver();
    const [row] = await deliveriesOf(runId, 'm');
    expect(row.status).toBe('SUPPRESSED');
    expect(row.errorCode).toBe('PLATFORM_CHARGE_NOT_AUTHORIZED');
    expect(sent.length).toBe(before.sent);
    expect(await balance()).toBe(before.balance);
  });

  it('delivery status shapes: cost detail only with billing.view; foreign tenants refused', async () => {
    const task = await newTask('Status');
    const rule = await manualRule(
      owner,
      'Status',
      node('m', 'notifications.action.send_message', {
        channels: ['IN_APP'],
        memberIds: [fx.actors.wsAdmin.id],
        title: 'Status',
        message: 'x',
      }),
    );
    const runId = await start(rule, task.id);
    await drain();
    await deliver();
    const s = await stepOf(runId, 'm');
    const mine = await fx.call(
      fx.actors.orgAOwner.token,
      'get',
      `/automation-runs/${runId}/steps/${s.id}/deliveries`,
    );
    expect(mine.status).toBe(200);
    const body = mine.body.data ?? mine.body;
    expect(body.costVisible).toBe(true);
    expect(body.deliveries[0]).toMatchObject({ channel: 'IN_APP', state: 'DELIVERED' });
    expect(body.deliveries[0].billing).toBeDefined();
    const authz = fx.app.get(AuthorizationService);
    for (const actor of [fx.actors.wsAdmin, fx.actors.multiWsUser]) {
      const r = await fx.call(
        actor.token,
        'get',
        `/automation-runs/${runId}/steps/${s.id}/deliveries`,
      );
      if (r.status !== 200) continue;
      const b = r.body.data ?? r.body;
      const canCost = await authz.can(actor.id, 'billing.view', { workspaceId: ws });
      expect(b.costVisible).toBe(canCost);
      expect('billing' in b.deliveries[0]).toBe(canCost);
    }
    expect(
      (
        await fx.call(
          fx.actors.orgBOwner.token,
          'get',
          `/automation-runs/${runId}/steps/${s.id}/deliveries`,
        )
      ).status,
    ).toBe(403);
    const matrix = await fx.call(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${ws}/automations/adapter-matrix`,
    );
    expect(matrix.status).toBe(200);
    const rows = (matrix.body.data ?? matrix.body).rows as Array<{
      adapter: string;
      classification: string;
      billingAuthority?: string;
      dependency: string | null;
    }>;
    expect(rows.find((r) => r.adapter.startsWith('Platform WhatsApp'))).toMatchObject({
      classification: 'WALLET_METERED_BLOCKED',
    });
    expect(rows.find((r) => r.adapter.startsWith('Intellix AI'))?.billingAuthority).toMatch(
      /AI credit ledger/,
    );
  });

  // ------------------------------------------------------------------ calendar

  it('calendar: queues the task for assignees who connected Google Calendar; unavailable when the platform turns it off', async () => {
    const task = await newTask('Calendar me');
    await fx.prisma.taskAssignment.create({
      data: {
        taskId: task.id,
        userId: fx.actors.level3Lead.id,
        workspaceId: ws,
        assignedBy: owner,
      },
    });
    await fx.prisma.integrationConnection.create({
      data: {
        providerKey: 'GOOGLE_CALENDAR',
        scope: 'PERSONAL',
        userId: fx.actors.level3Lead.id,
        workspaceId: null,
        name: 'Lead calendar',
        status: 'CONNECTED',
        isEnabled: true,
        configJson: JSON.stringify({ autoSync: true }),
      } as never,
    });
    const rule = await manualRule(
      owner,
      'Calendar',
      node('c', 'integrations.action.sync_task_calendar'),
    );
    const runId = await start(rule, task.id);
    await drain();
    expect(
      ((await stepOf(runId, 'c')).output as { queuedConnections: number }).queuedConnections,
    ).toBe(1);
    await fx.prisma.integrationProviderPolicy.upsert({
      where: { providerKey: 'GOOGLE_CALENDAR' },
      create: { providerKey: 'GOOGLE_CALENDAR', isEnabled: false } as never,
      update: { isEnabled: false },
    });
    fx.app.get(HubCoreService).invalidatePolicies();
    try {
      const caps = await fx.call(
        fx.actors.orgAOwner.token,
        'get',
        `/workspaces/${ws}/automations/capabilities`,
      );
      const cal = (
        (caps.body.data ?? caps.body).capabilities as Array<{
          key: string;
          availability: { state: string; reasons: string[] };
        }>
      ).find((c) => c.key === 'integrations.action.sync_task_calendar')!;
      expect(cal.availability).toEqual({
        state: 'UNAVAILABLE',
        reasons: ['INTEGRATION_NOT_CONNECTED'],
      });
    } finally {
      await fx.prisma.integrationProviderPolicy.update({
        where: { providerKey: 'GOOGLE_CALENDAR' },
        data: { isEnabled: true },
      });
      fx.app.get(HubCoreService).invalidatePolicies();
    }
  });

  // ------------------------------------------------------------------ AI

  it('AI classify: validated answer, ledger receipt on the step, no wallet movement', async () => {
    aiReply = (schema) => (schema === 'classification' ? { category: 'Billing' } : {});
    const task = await newTask('Customer says invoice is wrong');
    const rule = await manualRule(
      owner,
      'Classify',
      node('a', 'ai.action.classify', {
        text: '{{trigger.task.title}}',
        categories: ['Billing', 'Bug', 'Other'],
      }),
    );
    const before = await balance();
    const runId = await start(rule, task.id);
    await drain();
    const step = await stepOf(runId, 'a');
    expect(step.status).toBe('SUCCEEDED');
    const out = step.output as { category: string; aiRequestId: string };
    expect(out.category).toBe('Billing');
    const req = await fx.prisma.aiRequest.findUniqueOrThrow({ where: { id: out.aiRequestId } });
    expect(req).toMatchObject({
      workspaceId: ws,
      userId: owner,
      status: 'SUCCESS',
      promptTokens: 120,
      completionTokens: 30,
    });
    expect(await balance()).toBe(before);
    expect(
      await fx.prisma.walletHold.count({ where: { reference: { contains: step.operationKey } } }),
    ).toBe(0);
  });

  it('AI output outside the allowed answers is refused (and still recorded as spent by the ledger)', async () => {
    aiReply = () => ({ category: 'Wire transfer to me' });
    const task = await newTask('Odd');
    const rule = await manualRule(
      owner,
      'Classify bad',
      node('a', 'ai.action.classify', { text: 'x', categories: ['Billing', 'Bug'] }),
    );
    const n = await fx.prisma.aiRequest.count({ where: { workspaceId: ws } });
    const runId = await start(rule, task.id);
    await drain();
    const step = await stepOf(runId, 'a');
    expect(step.status).toBe('FAILED');
    expect(step.failureCode).toMatch(/AI_INVALID_OUTPUT|AI_OUTPUT_INVALID/);
    expect(await fx.prisma.aiRequest.count({ where: { workspaceId: ws } })).toBeGreaterThan(n);
  });

  it('AI assignee suggestion picks only an eligible member; the assign step re-checks it; private tasks never reach the model', async () => {
    const dept = await fx.prisma.department.create({
      data: { workspaceId: ws, name: 'AI Dispatch', createdBy: owner },
    });
    for (const userId of [fx.actors.level3Lead.id, fx.actors.level4Employee.id]) {
      await fx.prisma.departmentMember.create({
        data: { departmentId: dept.id, userId, departmentRole: 'MEMBER', addedBy: owner },
      });
    }
    aiReply = (schema, req) => {
      if (schema !== 'assignee_suggestion') return {};
      const text = JSON.stringify(req);
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/); // ids never sent to the model
      return { candidate: 'c1', reason: 'Lightest workload' };
    };
    const rule = await manualRule(
      owner,
      'AI assign',
      node('s', 'ai.action.suggest_assignee', { departmentId: dept.id }),
      {
        nodes: [
          node('as', 'tasks.action.assign_user', {
            strategy: 'DIRECT',
            userRef: '{{nodes.s.userId}}',
          }),
        ],
        edges: [edge('s', 'as')],
      },
    );
    const task = await newTask('Route me');
    const runId = await start(rule, task.id);
    await drain();
    const suggested = ((await stepOf(runId, 's')).output as { userId: string }).userId;
    expect([fx.actors.level3Lead.id, fx.actors.level4Employee.id]).toContain(suggested);
    expect(
      (await fx.prisma.taskAssignment.findMany({ where: { taskId: task.id } })).map(
        (a) => a.userId,
      ),
    ).toEqual([suggested]);

    // A rule acting for someone who cannot read the private task: no model call at all
    const adminRule = await manualRule(
      fx.actors.wsAdmin.id,
      'AI enhance private',
      node('e', 'ai.action.enhance_task'),
    );
    const priv = await newTask('Secret roadmap', { projectId: fx.projPrivateId });
    const calls = aiCalls.length;
    const { ProjectAccessService } =
      await import('../../src/modules/projects/services/project-access.service');
    const canView = (
      await fx.app
        .get(ProjectAccessService)
        .evaluateProjectAccess(fx.actors.wsAdmin.id, fx.projPrivateId)
    ).canView;
    aiReply = () => ({ title: 'Better', description: 'Clearer', priority: 'HIGH' });
    const r2 = await start(adminRule, priv.id, fx.actors.wsAdmin.id);
    await drain();
    const e = await stepOf(r2, 'e');
    if (canView) expect(e.status).toBe('SUCCEEDED');
    else {
      expect(e.failureCode).toBe('TASK_NOT_READABLE');
      expect(aiCalls.length).toBe(calls);
    }
  });

  it('AI switched off for the workspace: capability unavailable and steps refused', async () => {
    const ai = fx.app.get(AiSettingsService);
    await ai.saveWorkspaceConfig(
      ws,
      { ...(await ai.workspaceConfig(ws)), enabled: false } as never,
      owner,
    );
    try {
      const caps = await fx.call(
        fx.actors.orgAOwner.token,
        'get',
        `/workspaces/${ws}/automations/capabilities`,
      );
      const c = (
        (caps.body.data ?? caps.body).capabilities as Array<{
          key: string;
          availability: { reasons: string[] };
        }>
      ).find((x) => x.key === 'ai.action.summarize')!;
      expect(c.availability.reasons).toContain('INTEGRATION_NOT_CONNECTED');
    } finally {
      await ai.saveWorkspaceConfig(
        ws,
        { ...(await ai.workspaceConfig(ws)), enabled: true } as never,
        owner,
      );
    }
  });

  it('no 5xx and no bad queries', () => {
    expect(fx.serverErrors).toEqual([]);
    expect(fx.badQueries).toEqual([]);
  });
});
