/**
 * Notification Command Center (DEC-353): routing, financial authorization, kill switches, quotas, failover
 * rendering, webhook safety and template mapping.
 *
 * The delivery tests run the REAL NotificationDeliveryService -> REAL NotificationProviderService -> REAL
 * ChannelRouterService chain. Only the transports (Meta/SMTP/official sender), the wallet and the database are
 * fakes, so "was an official message sent?" is answered by the code that actually decides it.
 */
import * as crypto from 'crypto';
import { NotificationDeliveryService } from '../../src/modules/notifications/services/notification-delivery.service';
import { NotificationProviderService } from '../../src/modules/notifications/services/notification-provider.service';
import { NotificationWebhookService, verifyTokenMatches } from '../../src/modules/notifications/services/notification-webhook.service';
import { ChannelRouterService } from '../../src/modules/integrations-hub/messaging/channel-router.service';
import { WhatsAppCloudService } from '../../src/modules/integrations-hub/messaging/whatsapp-cloud.service';
import { channelRouterRegistry } from '../../src/modules/integrations-hub/core/channel-router.registry';
import { hmacSha256Matches, secretsMatch } from '../../src/common/utils/constant-time.util';
import { NotificationCommandCenterService } from '../../src/modules/notifications/services/notification-command-center.service';
import { NotificationUsageService } from '../../src/modules/notifications/services/notification-usage.service';

// ------------------------------------------------------------------------------------------------------------
// Fakes
// ------------------------------------------------------------------------------------------------------------

/** In-memory central wallet with the same contract as CentralWalletService (integer minor units). */
class FakeWallet {
  balance = 1000;
  rate = 50; // per official message
  included = 0;
  paused = false;
  budget: number | null = null;
  spent = 0;
  holds = new Map<string, { status: 'HELD' | 'COMMITTED' | 'RELEASED'; amount: number }>();
  includedTaken = new Set<string>();
  includedReleased = new Set<string>();
  commits = 0;

  available() {
    let held = 0;
    for (const h of this.holds.values()) if (h.status === 'HELD') held += h.amount;
    return this.balance - held;
  }
  quote = jest.fn(async (_ws: string, meterKey: string, quantity: number) => {
    if (this.included > 0) return { kind: 'INCLUDED', meterKey, quantity, unitPriceMinor: 0, unitSize: 1, amountMinor: 0, currency: 'INR', priceVersion: null };
    if (this.rate > 0) return { kind: 'CHARGEABLE', meterKey, quantity, unitPriceMinor: this.rate, unitSize: 1, amountMinor: this.rate, currency: 'INR', priceVersion: 'v1' };
    return { kind: 'FREE', meterKey, quantity, unitPriceMinor: 0, unitSize: 1, amountMinor: 0, currency: 'INR', priceVersion: null };
  });
  consumeIncluded = jest.fn(async (_ws: string, _m: string, _q: number, ref: string) => {
    if (this.includedTaken.has(ref)) return true;
    if (this.included <= 0) return false;
    this.included -= 1;
    this.includedTaken.add(ref);
    return true;
  });
  restoreIncluded = jest.fn(async (_ws: string, _m: string, _q: number, ref: string) => {
    if (!this.includedTaken.has(ref) || this.includedReleased.has(ref)) return false;
    this.includedReleased.add(ref);
    this.included += 1;
    return true;
  });
  reserve = jest.fn(async (_ws: string, input: { reference: string; quote: { amountMinor: number } }) => {
    const existing = this.holds.get(input.reference);
    if (existing) return { status: 'DUPLICATE', hold: { status: existing.status } };
    if (this.paused) return { status: 'SPEND_PAUSED', hold: null, detail: 'paused' };
    if (this.budget !== null && this.spent + input.quote.amountMinor > this.budget) return { status: 'BUDGET_EXCEEDED', hold: null, detail: 'budget' };
    if (this.available() < input.quote.amountMinor) return { status: 'INSUFFICIENT_FUNDS', hold: null, detail: 'funds' };
    this.holds.set(input.reference, { status: 'HELD', amount: input.quote.amountMinor });
    return { status: 'HELD', hold: { status: 'HELD' } };
  });
  commit = jest.fn(async (ref: string) => {
    const h = this.holds.get(ref);
    if (!h) return { status: 'NOT_FOUND', hold: null };
    if (h.status !== 'HELD') return { status: 'DUPLICATE', hold: { committedMinor: 0 } };
    h.status = 'COMMITTED';
    this.balance -= h.amount;
    this.spent += h.amount;
    this.commits += 1;
    return { status: 'COMMITTED', hold: { committedMinor: h.amount, currency: 'INR' } };
  });
  release = jest.fn(async (ref: string) => {
    const h = this.holds.get(ref);
    if (!h) return { status: 'NOT_FOUND', hold: null };
    if (h.status !== 'HELD') return { status: 'DUPLICATE', hold: h };
    h.status = 'RELEASED';
    return { status: 'RELEASED', hold: h };
  });
  recordUsage = jest.fn(async () => undefined);
  extendHold = jest.fn(async () => true);
  heldRefs() {
    return [...this.holds.entries()].filter(([, h]) => h.status === 'HELD').map(([k]) => k);
  }
}

interface Scenario {
  channel?: 'WHATSAPP' | 'EMAIL';
  /** Stored sender mode (null = legacy row). */
  mode?: string | null;
  connection?: { status: string; fallbackToPlatform?: boolean } | null;
  policy?: Partial<{ isEnabled: boolean; allowWorkspaceConnections: boolean; requireOwnCredentials: boolean; fallbackPolicy: string }>;
  platformChannel?: Partial<{ isEnabled: boolean; isForcedDisabled: boolean }> | null;
  ownResult?: Record<string, unknown>;
  officialResult?: Record<string, unknown>;
  quota?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  rowExtra?: Record<string, unknown>;
}

function harness(sc: Scenario = {}) {
  const channel = sc.channel || 'WHATSAPP';
  const wallet = new FakeWallet();
  const row: Record<string, any> = {
    id: 'd-1',
    status: 'PENDING',
    channel,
    eventKey: 'task.overdue',
    userId: 'u-1',
    workspaceId: 'ws-1',
    resourceType: 'TASK',
    resourceId: 't-1',
    payloadJson: JSON.stringify({ providerTemplateName: 'task_overdue', bodyParams: [{ type: 'text', text: 'A' }], ...(sc.payload || {}) }),
    recipientAddressEncrypted: 'sealed',
    retryCount: 0,
    maxRetries: 4,
    idempotencyKey: 'k',
    subject: 'Overdue',
    correlationId: null,
    providerKey: null,
    holdReference: null,
    isFailover: false,
    failedAt: null,
    ...(sc.rowExtra || {}),
  };
  const updates: any[] = [];
  const platformCfg =
    sc.platformChannel === null
      ? null
      : { isEnabled: true, isForcedDisabled: false, rateLimitPerMinute: 120, dailyLimit: null, monthlyLimit: null, quotaWarningThresholdPct: 80, quotaExhaustedAction: 'BLOCK', ...(sc.platformChannel || {}) };
  const connection =
    sc.connection === null || sc.connection === undefined
      ? null
      : { id: 'conn-1', status: sc.connection.status, isEnabled: true, configJson: JSON.stringify({ fallbackToPlatform: sc.connection.fallbackToPlatform }) };

  const prisma: any = {
    notificationDelivery: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue(row),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn(async (args: any) => {
        updates.push(args.data);
        return {};
      }),
    },
    notificationDeliveryAttempt: { create: jest.fn().mockResolvedValue({}) },
    notificationMute: { findFirst: jest.fn().mockResolvedValue(null) },
    notificationChannelConfig: {
      findUnique: jest.fn(async (args: any) => (args.where.scopeKey_channel.scopeKey === 'PLATFORM' ? platformCfg : null)),
    },
    usageRate: { findUnique: jest.fn().mockResolvedValue(null) },
    walletTransaction: { findFirst: jest.fn().mockResolvedValue({ id: 'txn-1' }) },
    workspace: { findUnique: jest.fn().mockResolvedValue({ ownerId: 'owner-1', name: 'Acme' }) },
  };

  // ---- real router with fake hub core ----
  const policy = { isEnabled: true, allowWorkspaceConnections: true, requireOwnCredentials: false, fallbackPolicy: 'WORKSPACE_CHOICE', ...(sc.policy || {}) };
  const coreFake: any = {
    policy: jest.fn(async () => policy),
    availability: jest.fn(async () =>
      policy.isEnabled && policy.allowWorkspaceConnections ? { available: true } : { available: false, reason: 'off' },
    ),
    prisma: {
      integrationConnection: {
        findFirst: jest.fn(async () => (connection && ['CONNECTED', 'ERROR'].includes(connection.status) ? connection : null)),
        findUnique: jest.fn(async () => connection),
      },
      notificationWorkspaceSetting: {
        findUnique: jest.fn(async () => ({
          whatsappSenderMode: channel === 'WHATSAPP' ? sc.mode ?? null : null,
          emailSenderMode: channel === 'EMAIL' ? sc.mode ?? null : null,
        })),
      },
      integrationMessageLog: { create: jest.fn().mockResolvedValue({}) },
    },
  };
  const sends = { own: 0, official: 0 };
  const ownResult = { success: true, status: 'ACCEPTED', providerKey: 'WORKSPACE_WHATSAPP:conn-1', providerMessageId: 'own-1', ...(sc.ownResult || {}) };
  const officialResult = { success: true, status: 'ACCEPTED', providerKey: 'WHATSAPP_INTELLIX', providerMessageId: 'off-1', ...(sc.officialResult || {}) };
  const whatsappFake: any = { send: jest.fn(async () => { sends.own += 1; return ownResult; }) };
  const smtpFake: any = { send: jest.fn(async () => { sends.own += 1; return ownResult; }) };
  const router = new ChannelRouterService(coreFake, {} as any, smtpFake, whatsappFake, {} as any);
  router.onModuleInit();

  // ---- real provider with fake official transports ----
  const provider = new NotificationProviderService({} as any, {} as any, {} as any, {} as any, {} as any, { get: (_k: string, d?: unknown) => d } as any);
  jest.spyOn(provider as any, 'sendWhatsAppViaPlatform').mockImplementation(async () => {
    sends.official += 1;
    return officialResult;
  });
  jest.spyOn(provider as any, 'sendEmailViaPlatformProviders').mockImplementation(async () => {
    sends.official += 1;
    return officialResult;
  });

  const usage: any = {
    checkAndConsumeRateLimit: jest.fn().mockResolvedValue(true),
    checkAndReserveQuota: jest.fn().mockResolvedValue({ allowed: true, reserved: true, dailyUsed: 1, dailyLimit: null, monthlyUsed: 1, monthlyLimit: null, ...(sc.quota || {}) }),
    releaseQuota: jest.fn().mockResolvedValue(undefined),
    recordOutcomeCounter: jest.fn(),
  };
  const policySvc: any = { getSystemSettings: jest.fn().mockResolvedValue({ retryBaseBackoffSeconds: 60 }) };
  const recipients: any = {
    canUserAccessNotificationTarget: jest.fn().mockResolvedValue({ allowed: true, isPrivateResource: false }),
    resolveWorkspaceAdminUserIds: jest.fn().mockResolvedValue(['admin-1']),
  };
  const audit: any = { record: jest.fn() };
  const svc = new NotificationDeliveryService(
    prisma,
    { open: jest.fn().mockReturnValue('919876543210'), seal: jest.fn() } as any,
    { recordEvent: jest.fn() } as any,
    provider,
    {} as any,
    usage,
    policySvc,
    audit,
    {} as any,
    undefined,
    recipients,
    wallet as any,
    undefined,
  );
  jest.spyOn(svc as any, 'openAddress').mockReturnValue(channel === 'EMAIL' ? 'person@example.com' : '919876543210');
  const retry = jest.spyOn(svc as any, 'scheduleRetryOrFail').mockResolvedValue(undefined);
  const failover = jest.spyOn(svc as any, 'maybeTriggerFailover').mockResolvedValue(undefined);
  const dispatched: any[] = [];
  svc.registerDeferredDispatcher(async (ctx) => {
    dispatched.push(ctx);
    return {};
  });
  const final = () => Object.assign({}, ...updates);
  return { svc, wallet, sends, updates, final, usage, prisma, retry, failover, dispatched, router, row, whatsappFake };
}

afterEach(() => {
  channelRouterRegistry.router = null;
});

// ------------------------------------------------------------------------------------------------------------
// Delivery routing and financial authorization (verification matrix 1-14, 17)
// ------------------------------------------------------------------------------------------------------------

describe('official sender: authorized before dispatch', () => {
  it('1. sends and settles once with sufficient funds', async () => {
    const h = harness({ mode: 'INTELLIX_OFFICIAL' });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 0, official: 1 });
    expect(h.wallet.commits).toBe(1);
    expect(h.wallet.balance).toBe(950);
    expect(h.final()).toMatchObject({ status: 'ACCEPTED', billingMode: 'PLATFORM_PROVIDED', actualSender: 'INTELLIX_OFFICIAL', billingAmountMinor: 50 });
  });

  it('2. uses included allowance without charging', async () => {
    const h = harness({ mode: 'INTELLIX_OFFICIAL' });
    h.wallet.included = 3;
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends.official).toBe(1);
    expect(h.wallet.included).toBe(2);
    expect(h.wallet.commits).toBe(0);
    expect(h.final()).toMatchObject({ status: 'ACCEPTED', billingMode: 'INCLUDED', actualSender: 'INTELLIX_OFFICIAL' });
  });

  it.each([
    ['3. insufficient funds', (w: FakeWallet) => (w.balance = 10), 'INSUFFICIENT_FUNDS'],
    ['4. paused spending', (w: FakeWallet) => (w.paused = true), 'SPEND_PAUSED'],
    ['5. exceeded budget', (w: FakeWallet) => (w.budget = 20), 'BUDGET_EXCEEDED'],
  ])('%s: nothing is sent on the official sender', async (_n, setup, code) => {
    const h = harness({ mode: 'INTELLIX_OFFICIAL' });
    setup(h.wallet);
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends.official).toBe(0);
    expect(h.wallet.commits).toBe(0);
    expect(h.final()).toMatchObject({ status: 'SUPPRESSED', errorCategory: 'BILLING', errorCode: code });
  });
});

describe('workspace-owned sender: never blocked by official controls', () => {
  it('6. sends with a zero platform wallet and charges nothing', async () => {
    const h = harness({ mode: 'WORKSPACE_OWN', connection: { status: 'CONNECTED' } });
    h.wallet.balance = 0;
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 1, official: 0 });
    expect(h.wallet.reserve).not.toHaveBeenCalled();
    expect(h.final()).toMatchObject({ status: 'ACCEPTED', billingMode: 'WORKSPACE_OWNED', actualSender: 'WORKSPACE_OWN', billingAmountMinor: 0 });
  });

  it('7. sends while the platform switched its official channel off', async () => {
    const h = harness({ mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK', connection: { status: 'CONNECTED' }, platformChannel: { isEnabled: false } });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 1, official: 0 });
    // Official is off, so no fallback authorization is even requested
    expect(h.wallet.reserve).not.toHaveBeenCalled();
    expect(h.final()).toMatchObject({ status: 'ACCEPTED', actualSender: 'WORKSPACE_OWN' });
  });

  it('7b. official channel off: an own-channel failure does not fall back', async () => {
    const h = harness({
      mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK',
      connection: { status: 'ERROR' },
      platformChannel: { isEnabled: false },
      ownResult: { success: false, status: 'FAILED', errorCategory: 'NETWORK', errorMessage: 'boom' },
    });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 1, official: 0 });
  });

  it('8. emergency shutdown stops the workspace channel too', async () => {
    const h = harness({ mode: 'WORKSPACE_OWN', connection: { status: 'CONNECTED' }, platformChannel: { isForcedDisabled: true } });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 0, official: 0 });
    expect(h.final()).toMatchObject({ status: 'SUPPRESSED', errorCode: 'CHANNEL_EMERGENCY_DISABLED' });
  });

  it('9. own failure with fallback disabled never reaches the official sender', async () => {
    const h = harness({
      mode: 'WORKSPACE_OWN',
      connection: { status: 'ERROR' },
      ownResult: { success: false, status: 'FAILED', errorCategory: 'NETWORK', errorCode: 'META_DOWN', errorMessage: 'down' },
    });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 1, official: 0 });
    expect(h.wallet.reserve).not.toHaveBeenCalled();
    expect(h.retry).toHaveBeenCalledTimes(1);
    expect(h.usage.releaseQuota).toHaveBeenCalledTimes(1);
  });

  it('10. own failure with authorized fallback: official carries it and is charged exactly once', async () => {
    const h = harness({
      mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK',
      connection: { status: 'ERROR' },
      ownResult: { success: false, status: 'FAILED', errorCategory: 'NETWORK', errorMessage: 'down' },
    });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 1, official: 1 });
    // The hold was taken BEFORE the own channel was tried
    expect(h.wallet.reserve.mock.invocationCallOrder[0]).toBeLessThan(h.whatsappFake.send.mock.invocationCallOrder[0]);
    expect(h.wallet.commits).toBe(1);
    expect(h.wallet.balance).toBe(950);
    expect(h.final()).toMatchObject({ status: 'ACCEPTED', actualSender: 'INTELLIX_OFFICIAL', fallbackReason: 'WORKSPACE_CHANNEL_FAILED', billingMode: 'PLATFORM_PROVIDED', billingAmountMinor: 50 });
  });

  it('11. own failure with insufficient fallback funds: own send still happens, no free official message (P0-1)', async () => {
    const h = harness({
      mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK',
      connection: { status: 'ERROR' },
      ownResult: { success: false, status: 'FAILED', errorCategory: 'NETWORK', errorMessage: 'down' },
    });
    h.wallet.balance = 0;
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 1, official: 0 });
    expect(h.wallet.commits).toBe(0);
    expect(h.wallet.recordUsage).not.toHaveBeenCalled();
  });

  it('11b. legacy row (no stored mode) with an ERROR connection and $0 wallet: no free official fallback', async () => {
    const h = harness({
      mode: null,
      connection: { status: 'ERROR', fallbackToPlatform: true },
      ownResult: { success: false, status: 'FAILED', errorCategory: 'NETWORK', errorMessage: 'down' },
    });
    h.wallet.balance = 0;
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends.official).toBe(0);
  });

  it('12. own success releases the unused fallback hold', async () => {
    const h = harness({ mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK', connection: { status: 'CONNECTED' } });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 1, official: 0 });
    expect(h.wallet.reserve).toHaveBeenCalledTimes(1);
    expect(h.wallet.heldRefs()).toEqual([]);
    expect(h.wallet.release).toHaveBeenCalledWith('notif-fb:d-1:a1');
    expect(h.wallet.balance).toBe(1000);
  });

  it('12b. own success gives back an included-allowance fallback reservation', async () => {
    const h = harness({ mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK', connection: { status: 'CONNECTED' } });
    h.wallet.included = 1;
    await h.svc.executeSingleDelivery('d-1');
    expect(h.wallet.restoreIncluded).toHaveBeenCalledWith('ws-1', 'whatsapp_messages', 1, 'notif-fb:d-1:a1');
    expect(h.wallet.included).toBe(1);
  });

  it('own-only mode without a connection fails clearly instead of using the official sender', async () => {
    const h = harness({ mode: 'WORKSPACE_OWN', connection: null });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 0, official: 0 });
    expect(h.final()).toMatchObject({ status: 'FAILED', errorCode: 'WORKSPACE_CHANNEL_REQUIRED' });
  });

  it('own channel uses the workspace limits, not the platform quota and rate bucket', async () => {
    const h = harness({ mode: 'WORKSPACE_OWN', connection: { status: 'CONNECTED' }, platformChannel: { dailyLimit: 1, monthlyLimit: 1 } as any });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.usage.checkAndConsumeRateLimit).toHaveBeenCalledWith('ws-1:WHATSAPP:own', 120);
    expect(h.usage.checkAndReserveQuota).toHaveBeenCalledWith(expect.objectContaining({ dailyLimit: null, monthlyLimit: null }));
  });
});

describe('settlement safety', () => {
  it('13/14. a second worker on the same delivery cannot settle again', async () => {
    const h = harness({ mode: 'INTELLIX_OFFICIAL' });
    await h.svc.executeSingleDelivery('d-1');
    // The claim (status condition) fails for the duplicate job: nothing is sent or charged again
    h.prisma.notificationDelivery.updateMany.mockResolvedValueOnce({ count: 0 });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends.official).toBe(1);
    expect(h.wallet.commits).toBe(1);
  });

  it('13b. committing an already-committed hold is a no-op', async () => {
    const w = new FakeWallet();
    await w.reserve('ws', { reference: 'r', quote: { amountMinor: 50 } });
    await Promise.all([w.commit('r'), w.commit('r')]);
    expect(w.commits).toBe(1);
    expect(w.balance).toBe(950);
  });

  it('17. official timeout keeps the hold (may have been sent) and marks the outcome unknown', async () => {
    const h = harness({ mode: 'INTELLIX_OFFICIAL', officialResult: { success: false, status: 'TIMEOUT', errorMessage: 'slow' } });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.wallet.heldRefs()).toEqual(['notif:d-1:a1']);
    expect(h.wallet.release).not.toHaveBeenCalled();
    expect(h.wallet.extendHold).toHaveBeenCalled();
    expect(h.final()).toMatchObject({ status: 'UNKNOWN_OUTCOME', holdReference: 'notif:d-1:a1' });
    expect(h.retry).not.toHaveBeenCalled();
  });

  it('17b. own-channel timeout: no fallback, the unused fallback hold is released, nothing is retried', async () => {
    const h = harness({
      mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK',
      connection: { status: 'CONNECTED' },
      ownResult: { success: false, status: 'TIMEOUT', errorMessage: 'slow' },
    });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends).toEqual({ own: 1, official: 0 });
    expect(h.wallet.heldRefs()).toEqual([]);
    expect(h.final()).toMatchObject({ status: 'UNKNOWN_OUTCOME', holdReference: null });
  });

  it('a manual retry refuses anything that may already have been sent', async () => {
    for (const status of ['ACCEPTED', 'DELIVERED', 'UNKNOWN_OUTCOME']) {
      const h = harness({ rowExtra: { status } });
      h.prisma.notificationDelivery.findFirst.mockResolvedValueOnce({ ...h.row, status });
      await expect(h.svc.retryDelivery('d-1', { userId: 'u', workspaceId: 'ws-1' })).rejects.toMatchObject({
        response: { code: status === 'UNKNOWN_OUTCOME' ? 'OUTCOME_UNKNOWN' : 'NOT_RETRYABLE' },
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------------------
// Quotas (24-26)
// ------------------------------------------------------------------------------------------------------------

describe('quota warnings and exhaustion', () => {
  it('24. tells owner and admins once at the warning level, and still sends', async () => {
    const h = harness({ mode: 'INTELLIX_OFFICIAL', quota: { warningTriggeredPct: 82, monthlyUsed: 82, monthlyLimit: 100 } });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends.official).toBe(1);
    expect(h.dispatched).toHaveLength(1);
    expect(h.dispatched[0]).toMatchObject({ eventKey: 'usage.limit_approaching', recipientUserIds: ['owner-1', 'admin-1'], metadata: { quotaAlert: true } });
  });

  it('25/26. NOTIFY_ADMIN at 100 %: suppresses and tells the admins on the first refusal only', async () => {
    const h = harness({ mode: 'INTELLIX_OFFICIAL', quota: { allowed: false, reserved: false, reason: 'MONTHLY_LIMIT_EXCEEDED', exhaustedAction: 'NOTIFY_ADMIN', exhaustionAlertDue: true, monthlyUsed: 100, monthlyLimit: 100 } });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.sends.official).toBe(0);
    expect(h.final()).toMatchObject({ status: 'SUPPRESSED', errorCode: 'QUOTA_EXHAUSTED' });
    expect(h.dispatched.map((d) => d.eventKey)).toEqual(['usage.quota_exceeded']);

    const again = harness({ mode: 'INTELLIX_OFFICIAL', quota: { allowed: false, reason: 'MONTHLY_LIMIT_EXCEEDED', exhaustedAction: 'NOTIFY_ADMIN', exhaustionAlertDue: false, monthlyUsed: 100, monthlyLimit: 100 } });
    await again.svc.executeSingleDelivery('d-1');
    expect(again.dispatched).toHaveLength(0);
  });

  it('a quota alert never raises another quota alert (loop guard)', async () => {
    const h = harness({ mode: 'INTELLIX_OFFICIAL', payload: { quotaAlert: true }, quota: { warningTriggeredPct: 90, monthlyUsed: 90, monthlyLimit: 100 } });
    await h.svc.executeSingleDelivery('d-1');
    expect(h.dispatched).toHaveLength(0);
  });

  it('a billing refusal gives the reserved quota back', async () => {
    const h = harness({ mode: 'INTELLIX_OFFICIAL' });
    h.wallet.balance = 0;
    await h.svc.executeSingleDelivery('d-1');
    expect(h.usage.releaseQuota).toHaveBeenCalledTimes(1);
  });
});

describe('quota counters (usage service)', () => {
  function usageWith(rows: { day: number; month: number }, limits: { daily: number | null; monthly: number | null }) {
    const store: Record<string, any> = {
      DAILY: { id: 'day', sentCount: rows.day, alerted100At: null, alerted80At: null },
      MONTHLY: { id: 'month', sentCount: rows.month, alerted100At: null, alerted80At: null },
    };
    const tx: any = {
      notificationUsage: {
        upsert: jest.fn(),
        update: jest.fn(async ({ where, data }: any) => {
          const r = where.id ? Object.values(store).find((x: any) => x.id === where.id) : store[where.scopeKey_periodType_periodKey_channel.periodType];
          if (data.sentCount?.increment) r.sentCount += data.sentCount.increment;
          if (data.sentCount?.decrement) r.sentCount -= data.sentCount.decrement;
          if (data.alerted80At) r.alerted80At = data.alerted80At;
          return r;
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const r = Object.values(store).find((x: any) => x.id === where.id);
          if (r.alerted100At) return { count: 0 };
          r.alerted100At = data.alerted100At;
          return { count: 1 };
        }),
        findUnique: jest.fn(async ({ where }: any) => store[where.scopeKey_periodType_periodKey_channel.periodType]),
      },
      $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: any[]) => {
        const sql = strings.join('?');
        const type = sql.includes("'DAILY'") ? 'DAILY' : 'MONTHLY';
        const limit = values[values.length - 1];
        if (store[type].sentCount < limit) {
          store[type].sentCount += 1;
          return 1;
        }
        return 0;
      }),
    };
    const prisma: any = { $transaction: async (fn: any) => fn(tx) };
    return { svc: new NotificationUsageService(prisma), store, limits };
  }

  it('reports the 80 % warning once per month', async () => {
    const u = usageWith({ day: 0, month: 79 }, { daily: null, monthly: 100 });
    const first = await u.svc.checkAndReserveQuota({ workspaceId: 'ws', channel: 'EMAIL', dailyLimit: null, monthlyLimit: 100, warningThresholdPct: 80 });
    const second = await u.svc.checkAndReserveQuota({ workspaceId: 'ws', channel: 'EMAIL', dailyLimit: null, monthlyLimit: 100, warningThresholdPct: 80 });
    expect(first).toMatchObject({ allowed: true, reserved: true, warningTriggeredPct: 80 });
    expect(second.warningTriggeredPct).toBeUndefined();
  });

  it('marks exhaustion due only for the first refusal of the period', async () => {
    const u = usageWith({ day: 0, month: 100 }, { daily: null, monthly: 100 });
    const a = await u.svc.checkAndReserveQuota({ workspaceId: 'ws', channel: 'EMAIL', dailyLimit: null, monthlyLimit: 100, exhaustedAction: 'NOTIFY_ADMIN' });
    const b = await u.svc.checkAndReserveQuota({ workspaceId: 'ws', channel: 'EMAIL', dailyLimit: null, monthlyLimit: 100, exhaustedAction: 'NOTIFY_ADMIN' });
    expect(a).toMatchObject({ allowed: false, exhaustionAlertDue: true, exhaustedAction: 'NOTIFY_ADMIN' });
    expect(b).toMatchObject({ allowed: false, exhaustionAlertDue: false });
  });
});

// ------------------------------------------------------------------------------------------------------------
// Cross-channel failover rendering (29)
// ------------------------------------------------------------------------------------------------------------

describe('29. failover renders the target channel template', () => {
  function failoverHarness(rendered: Record<string, any>) {
    const enqueued: any[] = [];
    const templates: any = { renderForDelivery: jest.fn().mockResolvedValue(rendered) };
    const svc = new NotificationDeliveryService(
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      undefined, undefined, undefined, undefined, templates,
    );
    jest.spyOn(svc, 'enqueueDelivery').mockImplementation(async (input: any) => {
      enqueued.push(input);
      return {} as any;
    });
    return { svc, enqueued, templates };
  }
  const emailRow = { id: 'd-9', channel: 'EMAIL', eventKey: 'task.overdue', workspaceId: 'ws-1', userId: 'u-1', isFailover: false, priority: 'HIGH', subject: 'Task overdue' };
  const emailPayload = { subject: 'Task overdue', html: '<p>Hi</p>', text: 'Hi', safeVariables: { task_title: 'Ship it' }, fallbackPhone: '919876543210', title: 'Task overdue' };

  it('EMAIL -> WHATSAPP sends the WhatsApp template and parameters, not the email HTML', async () => {
    const f = failoverHarness({ providerTemplateName: 'task_overdue_v2', bodyParams: [{ type: 'text', text: 'Ship it' }], templateId: 'tpl-wa', title: 'Task overdue' });
    await (f.svc as any).triggerFallback(emailRow, 'WHATSAPP', emailPayload);
    expect(f.templates.renderForDelivery).toHaveBeenCalledWith(expect.objectContaining({ channel: 'WHATSAPP', variables: { task_title: 'Ship it' } }));
    const p = f.enqueued[0].payload;
    expect(p.providerTemplateName).toBe('task_overdue_v2');
    expect(p.bodyParams).toEqual([{ type: 'text', text: 'Ship it' }]);
    expect(p.html).toBeUndefined();
    expect(f.enqueued[0]).toMatchObject({ channel: 'WHATSAPP', isFailover: true, recipientAddress: '919876543210', templateId: 'tpl-wa' });
  });

  it('skips a WhatsApp failover that has no template instead of sending a broken payload', async () => {
    const f = failoverHarness({ title: 'x' });
    await (f.svc as any).triggerFallback(emailRow, 'WHATSAPP', emailPayload);
    expect(f.enqueued).toHaveLength(0);
  });

  it('never chains a failover into another external failover', async () => {
    const f = failoverHarness({ providerTemplateName: 't', bodyParams: [] });
    await (f.svc as any).triggerFallback({ ...emailRow, isFailover: true }, 'WHATSAPP', emailPayload);
    expect(f.enqueued).toHaveLength(0);
  });

  it('redacts private values when failing over to an external channel', async () => {
    const f = failoverHarness({ subject: 's', title: 't', html: '<p/>' });
    await (f.svc as any).triggerFallback({ ...emailRow, channel: 'WHATSAPP' }, 'EMAIL', { ...emailPayload, isPrivateResource: true, safeVariables: { comment_preview: 'secret' } });
    expect(f.templates.renderForDelivery.mock.calls[0][0].variables.comment_preview).toBe('Sign in to view this comment.');
  });
});

// ------------------------------------------------------------------------------------------------------------
// Routing decisions and migration preservation (35)
// ------------------------------------------------------------------------------------------------------------

describe('35. route plans and legacy rows', () => {
  async function plan(sc: Scenario) {
    const h = harness(sc);
    return h.router.resolveRoute('ws-1', sc.channel || 'WHATSAPP');
  }
  it('legacy row + connected account with fallback on keeps own-first with fallback', async () => {
    const p = await plan({ mode: null, connection: { status: 'CONNECTED' } });
    expect(p).toMatchObject({ mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK', modeSource: 'DERIVED', primary: 'WORKSPACE', fallbackPermitted: true });
  });
  it('legacy row + connection that turned fallback off stays own-only', async () => {
    const p = await plan({ mode: null, connection: { status: 'CONNECTED', fallbackToPlatform: false } });
    expect(p).toMatchObject({ mode: 'WORKSPACE_OWN', primary: 'WORKSPACE', fallbackPermitted: false });
  });
  it('legacy row without a connection uses the official sender', async () => {
    const p = await plan({ mode: null, connection: null });
    expect(p).toMatchObject({ mode: 'INTELLIX_OFFICIAL', primary: 'OFFICIAL' });
  });
  it('explicit official mode does not touch a connected own account', async () => {
    const p = await plan({ mode: 'INTELLIX_OFFICIAL', connection: { status: 'CONNECTED' } });
    expect(p).toMatchObject({ mode: 'INTELLIX_OFFICIAL', modeSource: 'EXPLICIT', primary: 'OFFICIAL' });
  });
  it('NEVER_FALLBACK and require-own-credentials remove the fallback', async () => {
    expect(await plan({ mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK', connection: { status: 'CONNECTED' }, policy: { fallbackPolicy: 'NEVER_FALLBACK' } })).toMatchObject({ fallbackPermitted: false });
    expect(await plan({ mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK', connection: { status: 'CONNECTED' }, policy: { requireOwnCredentials: true } })).toMatchObject({ fallbackPermitted: false, officialPermitted: false });
  });
  it('a disconnected / reauth connection is not used', async () => {
    const p = await plan({ mode: 'WORKSPACE_OWN', connection: { status: 'NEEDS_REAUTH' } });
    expect(p).toMatchObject({ primary: 'NONE', hasWorkspaceConnection: false });
  });
});

// ------------------------------------------------------------------------------------------------------------
// Webhook verification (18-20) and signatures
// ------------------------------------------------------------------------------------------------------------

describe('webhook verification never crashes', () => {
  const webhook = (token: string) =>
    new NotificationWebhookService({} as any, { getActiveWhatsAppRuntimeConfig: async () => ({ webhookVerifyToken: token }) } as any, {} as any);

  it('18. different-length token is a clean 401, not a RangeError', async () => {
    await expect(webhook('secret-token').verifyWhatsAppChallenge({ mode: 'subscribe', token: 'x', challenge: 'c' })).rejects.toMatchObject({ status: 401 });
  });
  it('18b. same JS length but different UTF-8 byte length is a clean mismatch', () => {
    expect(() => verifyTokenMatches('é'.repeat(4), 'abcd')).not.toThrow();
    expect(verifyTokenMatches('é'.repeat(4), 'abcd')).toBe(false);
  });
  it('19. missing or non-string token is refused', async () => {
    await expect(webhook('secret-token').verifyWhatsAppChallenge({ mode: 'subscribe', challenge: 'c' })).rejects.toMatchObject({ status: 401 });
    expect(secretsMatch(['secret-token'], 'secret-token')).toBe(false);
    expect(secretsMatch('', '')).toBe(false);
  });
  it('20. a valid challenge is echoed', async () => {
    await expect(webhook('secret-token').verifyWhatsAppChallenge({ mode: 'subscribe', token: 'secret-token', challenge: '1158201444' })).resolves.toBe('1158201444');
  });
  it('signatures: non-hex or wrong-length headers are mismatches, a correct one matches', () => {
    const body = Buffer.from('{"a":1}');
    const good = 'sha256=' + crypto.createHmac('sha256', 'app-secret').update(body).digest('hex');
    expect(hmacSha256Matches('app-secret', body, good)).toBe(true);
    expect(hmacSha256Matches('app-secret', body, 'sha256=' + 'z'.repeat(64))).toBe(false);
    expect(hmacSha256Matches('app-secret', body, 'sha256=' + 'é'.repeat(64))).toBe(false);
    expect(hmacSha256Matches('app-secret', body, 'sha256=abc')).toBe(false);
    expect(hmacSha256Matches('app-secret', body, undefined)).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------------------
// Dynamic WhatsApp template mapping (27-28)
// ------------------------------------------------------------------------------------------------------------

describe('dynamic WhatsApp template mapping', () => {
  function wa(templates: Array<{ name: string; language: string; status: string; bodyParamCount: number; category?: string }>, provided = 2) {
    const saved: any[] = [];
    const connection = { id: 'conn-1', configJson: '{}' };
    const core: any = {
      prisma: {
        integrationWhatsAppTemplate: {
          findFirst: jest.fn(async ({ where }: any) => templates.find((t) => t.name === where.name && (!where.language || t.language === where.language) && (!where.status || t.status === where.status)) || null),
          findMany: jest.fn(async () => templates),
        },
        integrationConnection: { update: jest.fn(async (a: any) => saved.push(a)) },
      },
      log: jest.fn(),
    };
    const connections: any = { loadInWorkspace: jest.fn(async () => connection), registerHooks: jest.fn() };
    const registry: any = {
      listDescriptors: () => [
        { eventKey: 'attendance.missed_punch', displayName: 'Missed punch', category: 'ATTENDANCE', module: 'ATTENDANCE', availableChannels: ['IN_APP', 'WHATSAPP'], availableVariables: ['user_name'] },
        { eventKey: 'hr.leave.approved', displayName: 'Leave approved', category: 'HRMS', module: 'HRMS', availableChannels: ['WHATSAPP'], availableVariables: [] },
        { eventKey: 'auth.otp', displayName: 'Login code', category: 'SECURITY', module: 'AUTH', availableChannels: ['WHATSAPP'], availableVariables: [] },
        { eventKey: 'task.comment', displayName: 'Comment', category: 'TASK', module: 'TASK', availableChannels: ['IN_APP'], availableVariables: [] },
      ],
      getDescriptor: () => ({ availableVariables: ['user_name'] }),
    };
    const tpl: any = { renderForDelivery: jest.fn(async () => ({ bodyParams: Array.from({ length: provided }, () => ({ type: 'text', text: 'x' })) })) };
    const svc = new WhatsAppCloudService(core, connections, {} as any, registry, tpl);
    return { svc, saved };
  }
  const actor = { userId: 'u-1', label: 'Admin' } as any;

  it('27. lists Attendance and HRMS events from the registry, not a hardcoded list; excludes OTP and in-app-only events', () => {
    const keys = wa([]).svc.mappableEvents().map((e) => e.key);
    expect(keys).toEqual(expect.arrayContaining(['attendance.missed_punch', 'hr.leave.approved', 'task.assigned']));
    expect(keys).not.toContain('auth.otp');
    expect(keys).not.toContain('task.comment');
  });

  it('27b. maps an Attendance event to an approved template with compatible parameters', async () => {
    const w = wa([{ name: 'punch_alert', language: 'en', status: 'APPROVED', bodyParamCount: 2 }]);
    await w.svc.saveMapping(actor, 'ws-1', 'conn-1', [{ eventKey: 'attendance.missed_punch', templateName: 'punch_alert', language: 'en' }]);
    expect(JSON.parse(w.saved[0].data.configJson).templateMap['attendance.missed_punch']).toEqual({ name: 'punch_alert', language: 'en' });
  });

  it('28. rejects a template that needs more values than the notification provides, and saves nothing', async () => {
    const w = wa([{ name: 'big', language: 'en', status: 'APPROVED', bodyParamCount: 5 }], 2);
    await expect(w.svc.saveMapping(actor, 'ws-1', 'conn-1', [{ eventKey: 'attendance.missed_punch', templateName: 'big', language: 'en' }])).rejects.toMatchObject({
      response: { code: 'TEMPLATE_PARAMETER_MISMATCH', fieldIssues: [expect.objectContaining({ field: 'mappings.attendance.missed_punch' })] },
    });
    expect(w.saved).toHaveLength(0);
  });

  it('rejects unapproved templates and a language that was not synced', async () => {
    const w = wa([{ name: 'pending_t', language: 'en', status: 'PENDING', bodyParamCount: 1 }]);
    await expect(w.svc.saveMapping(actor, 'ws-1', 'conn-1', [{ eventKey: 'hr.leave.approved', templateName: 'pending_t', language: 'en' }])).rejects.toMatchObject({ response: { code: 'TEMPLATE_NOT_APPROVED' } });
    await expect(w.svc.saveMapping(actor, 'ws-1', 'conn-1', [{ eventKey: 'hr.leave.approved', templateName: 'pending_t', language: 'hi' }])).rejects.toMatchObject({ response: { code: 'TEMPLATE_NOT_FOUND' } });
  });
});

// ------------------------------------------------------------------------------------------------------------
// Sender-mode changes and permission-safe overview (31, 33)
// ------------------------------------------------------------------------------------------------------------

describe('sender mode changes', () => {
  function cc(opts: { perms: string[]; rate?: { amountMinor: number; isActive: boolean } | null; connection?: boolean; policy?: Record<string, unknown> }) {
    const upserts: any[] = [];
    const prisma: any = {
      integrationProviderPolicy: { findUnique: jest.fn(async () => ({ isEnabled: true, allowWorkspaceConnections: true, requireOwnCredentials: false, fallbackPolicy: 'WORKSPACE_CHOICE', ...(opts.policy || {}) })) },
      integrationConnection: { findFirst: jest.fn(async () => (opts.connection ? { id: 'c' } : null)) },
      usageRate: {
        findUnique: jest.fn(async () => (opts.rate ? { ...opts.rate, unitSize: 1, currency: 'INR' } : null)),
        findMany: jest.fn(async () => []),
      },
      notificationWorkspaceSetting: { findUnique: jest.fn(async () => null), upsert: jest.fn(async (a: any) => upserts.push(a)) },
    };
    const authz: any = {
      can: jest.fn(async (_u: string, p: string) => opts.perms.includes(p)),
      assertPermission: jest.fn(async (_u: string, p: string) => {
        if (!opts.perms.includes(p)) throw Object.assign(new Error('forbidden'), { status: 403 });
      }),
    };
    const svc = new NotificationCommandCenterService(prisma, authz, {} as any, undefined, undefined, { logEvent: jest.fn(async () => undefined) } as any);
    return { svc, upserts };
  }

  it('33. a notifications admin can switch to own-only (no charges)', async () => {
    const c = cc({ perms: ['notifications.manage'], connection: true });
    jest.spyOn(c.svc, 'senderModes').mockResolvedValue({} as any);
    await c.svc.updateSenderMode('u', 'ws', { channel: 'WHATSAPP', mode: 'WORKSPACE_OWN' });
    expect(c.upserts[0].update).toEqual({ whatsappSenderMode: 'WORKSPACE_OWN', updatedBy: 'u' });
  });

  it('enabling a paid fallback needs billing rights and an explicit acknowledgement', async () => {
    const noBilling = cc({ perms: ['notifications.manage'], connection: true, rate: { amountMinor: 80, isActive: true } });
    await expect(noBilling.svc.updateSenderMode('u', 'ws', { channel: 'WHATSAPP', mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK', acknowledgeCharges: true })).rejects.toMatchObject({ response: { code: 'BILLING_AUTHORIZATION_REQUIRED' } });
    const noAck = cc({ perms: ['notifications.manage', 'billing.manage'], connection: true, rate: { amountMinor: 80, isActive: true } });
    await expect(noAck.svc.updateSenderMode('u', 'ws', { channel: 'WHATSAPP', mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK' })).rejects.toMatchObject({ response: { code: 'CHARGES_NOT_ACKNOWLEDGED' } });
    expect(noAck.upserts).toHaveLength(0);
  });

  it('rejects own modes without a connection and official when the platform requires own credentials', async () => {
    await expect(cc({ perms: ['notifications.manage'], connection: false }).svc.updateSenderMode('u', 'ws', { channel: 'EMAIL', mode: 'WORKSPACE_OWN' })).rejects.toMatchObject({ response: { code: 'SENDER_MODE_NOT_AVAILABLE' } });
    await expect(cc({ perms: ['notifications.manage'], connection: true, policy: { requireOwnCredentials: true } }).svc.updateSenderMode('u', 'ws', { channel: 'EMAIL', mode: 'INTELLIX_OFFICIAL' })).rejects.toMatchObject({ response: { code: 'OFFICIAL_SENDER_NOT_ALLOWED' } });
  });

  it('31. overview leaves out financial data for an admin without billing rights', async () => {
    const c = cc({ perms: ['notifications.manage'] });
    const svc: any = c.svc;
    jest.spyOn(svc, 'financial').mockResolvedValue({ secret: true });
    jest.spyOn(svc, 'deliveryHealth').mockResolvedValue({ failed: 0, unknownOutcome: 0 });
    jest.spyOn(svc, 'channelHealth').mockResolvedValue(null);
    jest.spyOn(svc, 'quotaState').mockResolvedValue([]);
    const o = await c.svc.overview('u', 'ws');
    expect(o.financial).toBeNull();
    expect(o.delivery).toBeNull(); // no notifications.logs.view either
    expect(svc.financial).not.toHaveBeenCalled();
  });

  it('30. someone with none of the rights gets nothing', async () => {
    await expect(cc({ perms: [] }).svc.overview('u', 'ws')).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
  });
});
