import { ConfigService } from '@nestjs/config';
import { IntellixService } from '../../src/modules/auth/providers/intellix/intellix.service';
import { WhatsAppAssistantPolicyService } from '../../src/modules/integrations-hub/messaging/whatsapp-assistant-policy.service';
import { WhatsAppAssistantReplyService } from '../../src/modules/integrations-hub/messaging/whatsapp-assistant-reply.service';
import { AssistantChannelContext } from '../../src/modules/integrations-hub/messaging/whatsapp-assistant.types';
import { WhatsAppCloudService } from '../../src/modules/integrations-hub/messaging/whatsapp-cloud.service';

const makeConfig = (overrides: Record<string, unknown> = {}) =>
  ({
    get: jest.fn((key: string, defaultValue: unknown) => {
      if (key in overrides) return overrides[key];
      if (key === 'intellix.phoneNumberId') return 'plat-phone-1';
      if (key === 'intellix.accessToken') return 'plat-token-secret';
      if (key === 'intellix.apiUrl') return 'https://crmapi.intellixapi.com/api/meta';
      if (key === 'intellix.apiVersion') return 'v19.0';
      if (key === 'intellix.authTemplate') return 'authentication_template';
      if (key === 'intellix.templateLanguage') return 'en';
      if (key === 'intellix.requestTimeoutMs') return 5000;
      return defaultValue;
    }),
  }) as unknown as ConfigService;

describe('Phase 1: WhatsApp Assistant Dispatch Policy & Channel Reply Routing', () => {
  const platformChannel: AssistantChannelContext = {
    kind: 'PLATFORM',
    receiverPhoneId: 'plat-phone-1',
  };
  const workspaceChannel: AssistantChannelContext = {
    kind: 'WORKSPACE',
    receiverPhoneId: 'ws-phone-1',
    connectionId: 'conn-1',
    workspaceId: 'ws-1',
  };

  describe('WhatsAppAssistantPolicyService', () => {
    it('defaults all assistant flags to OFF (fail closed)', () => {
      const policy = new WhatsAppAssistantPolicyService(makeConfig());
      const flags = policy.getFlags();
      expect(flags.enabled).toBe(false);
      expect(flags.platformTextEnabled).toBe(false);
      expect(flags.workspaceTextEnabled).toBe(false);
      expect(flags.interactiveEnabled).toBe(false);
      expect(flags.templateFallbackEnabled).toBe(false);
      expect(flags.sessionSafetyMarginSeconds).toBe(60);

      const evalRes = policy.evaluateDispatchPolicy({
        channel: platformChannel,
        lastInboundAt: new Date(),
      });
      expect(evalRes.decision).toBe('SUPPRESS_POLICY');
      expect(evalRes.reasonCode).toBe('ASSISTANT_DISABLED');
    });

    it('enforces 24h customer-service window boundaries and 60s safety margin', () => {
      const policy = new WhatsAppAssistantPolicyService(makeConfig());
      const enabledFlags = { enabled: true, platformTextEnabled: true };
      const t0 = new Date('2026-12-13T00:00:00.000Z');
      const at = (secondsAfter: number) => new Date(t0.getTime() + secondsAfter * 1000);

      // 23h58m (86280s) -> 120s remaining > 60s safety margin -> SESSION_TEXT
      expect(
        policy.evaluateDispatchPolicy({
          channel: platformChannel,
          lastInboundAt: t0,
          now: at(23 * 3600 + 58 * 60),
          featureFlags: enabledFlags,
        }).decision,
      ).toBe('SESSION_TEXT');

      // 23h59m (86340s) -> 60s remaining <= 60s safety margin -> SUPPRESS_WINDOW
      expect(
        policy.evaluateDispatchPolicy({
          channel: platformChannel,
          lastInboundAt: t0,
          now: at(23 * 3600 + 59 * 60),
          featureFlags: enabledFlags,
        }),
      ).toMatchObject({ decision: 'SUPPRESS_WINDOW', reasonCode: 'WINDOW_SAFETY_MARGIN_EXCEEDED' });

      // Exactly 24h (86400s) -> SUPPRESS_WINDOW
      expect(
        policy.evaluateDispatchPolicy({
          channel: platformChannel,
          lastInboundAt: t0,
          now: at(24 * 3600),
          featureFlags: enabledFlags,
        }),
      ).toMatchObject({ decision: 'SUPPRESS_WINDOW', reasonCode: 'WINDOW_EXPIRED' });

      // After expiry (24h05m) -> SUPPRESS_WINDOW
      expect(
        policy.evaluateDispatchPolicy({
          channel: platformChannel,
          lastInboundAt: t0,
          now: at(24 * 3600 + 300),
          featureFlags: enabledFlags,
        }).decision,
      ).toBe('SUPPRESS_WINDOW');

      // Missing or future-invalid inbound timestamp -> fail closed SUPPRESS_WINDOW
      expect(
        policy.evaluateDispatchPolicy({
          channel: platformChannel,
          lastInboundAt: null,
          now: t0,
          featureFlags: enabledFlags,
        }),
      ).toMatchObject({ decision: 'SUPPRESS_WINDOW', reasonCode: 'MISSING_INBOUND_TIMESTAMP' });

      expect(
        policy.evaluateDispatchPolicy({
          channel: platformChannel,
          lastInboundAt: at(600), // 10 min in future beyond 5 min skew
          now: t0,
          featureFlags: enabledFlags,
        }),
      ).toMatchObject({ decision: 'SUPPRESS_WINDOW', reasonCode: 'FUTURE_INBOUND_TIMESTAMP' });
    });

    it('falls back to SESSION_TEXT when interactive is unverified/disabled and never authorizes implicit template fallback', () => {
      const policy = new WhatsAppAssistantPolicyService(makeConfig());
      const res = policy.evaluateDispatchPolicy({
        channel: platformChannel,
        lastInboundAt: new Date('2026-12-13T10:00:00.000Z'),
        now: new Date('2026-12-13T10:05:00.000Z'),
        wantsInteractive: true,
        featureFlags: { enabled: true, platformTextEnabled: true, interactiveEnabled: false },
      });
      expect(res.decision).toBe('SESSION_TEXT');

      expect(
        policy.isTemplateExceptionAuthorized({
          explicitlyAuthorized: true,
          approvedTemplateName: 'some_template',
        }),
      ).toBe(false);
    });
  });

  describe('WhatsAppAssistantReplyService & Channel Routing', () => {
    const enabledConfig = makeConfig({
      'intellix.assistant.enabled': true,
      'intellix.assistant.platformTextEnabled': true,
      'intellix.assistant.workspaceTextEnabled': true,
      'intellix.assistant.sessionSafetyMarginSeconds': 60,
    });

    const buildSut = (opts?: {
      connection?: any;
      optedOut?: boolean;
      intellixMock?: Partial<IntellixService>;
      cloudMock?: Partial<WhatsAppCloudService>;
    }) => {
      const prisma = {
        integrationConnection: {
          findUnique: jest.fn().mockResolvedValue(opts?.connection ?? null),
        },
        notificationConsent: {
          findFirst: jest.fn().mockResolvedValue(opts?.optedOut ? { id: 'consent-1' } : null),
        },
        whatsAppInboundEvent: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      } as any;

      const intellix = {
        sendTextMessage: jest.fn().mockResolvedValue({
          success: true,
          status: 'ACCEPTED',
          providerMessageId: 'wamid.plat.1',
        }),
        sendAuthenticationOtp: jest.fn().mockResolvedValue({
          success: true,
          status: 'ACCEPTED',
          providerMessageId: 'wamid.otp.1',
        }),
        ...opts?.intellixMock,
      } as unknown as IntellixService;

      const cloud = {
        sendSessionText: jest.fn().mockResolvedValue({
          success: true,
          status: 'ACCEPTED',
          providerKey: 'WORKSPACE_WHATSAPP:conn-1',
          providerId: 'conn-1',
          providerMessageId: 'wamid.ws.1',
        }),
        ...opts?.cloudMock,
      } as unknown as WhatsAppCloudService;

      const policy = new WhatsAppAssistantPolicyService(enabledConfig);
      const reply = new WhatsAppAssistantReplyService(
        prisma,
        enabledConfig,
        intellix,
        cloud,
        policy,
      );

      return { prisma, intellix, cloud, policy, reply };
    };

    it('routes PLATFORM replies exclusively to IntellixService with 0 templates', async () => {
      const { intellix, cloud, reply } = buildSut();
      const now = new Date('2026-12-13T12:00:00.000Z');
      const inbound = new Date('2026-12-13T11:55:00.000Z');

      const out = await reply.sendReply({
        logicalReplyKey: 'evt-1:DRAFT_PREVIEW:plat',
        channel: platformChannel,
        toPhone: '+919876543210',
        purpose: 'DRAFT_PREVIEW',
        text: 'Review task: Call client',
        inboundTimestamp: inbound,
        now,
      });

      expect(out).toMatchObject({
        sent: true,
        status: 'ACCEPTED',
        dispatchDecision: 'SESSION_TEXT',
        providerMessageId: 'wamid.plat.1',
        templateCount: 0,
      });
      expect(intellix.sendTextMessage).toHaveBeenCalledTimes(1);
      expect(intellix.sendAuthenticationOtp).not.toHaveBeenCalled();
      expect(cloud.sendSessionText).not.toHaveBeenCalled();
    });

    it('routes WORKSPACE replies exclusively to verified WhatsAppCloudService connection and blocks wrong tenant or disabled connection without platform fallback', async () => {
      const validConn = {
        id: 'conn-1',
        workspaceId: 'ws-1',
        providerKey: 'WHATSAPP_CLOUD',
        scope: 'WORKSPACE',
        status: 'CONNECTED',
        isEnabled: true,
        configJson: JSON.stringify({ phoneNumberId: 'ws-phone-1' }),
      };

      const { intellix, cloud, reply } = buildSut({ connection: validConn });
      const now = new Date('2026-12-13T12:00:00.000Z');
      const inbound = new Date('2026-12-13T11:50:00.000Z');

      const okRes = await reply.sendReply({
        logicalReplyKey: 'evt-2:DRAFT_PREVIEW:ws',
        channel: workspaceChannel,
        toPhone: '+919876543210',
        purpose: 'DRAFT_PREVIEW',
        text: 'Review idea: Auto-reports',
        inboundTimestamp: inbound,
        now,
      });
      expect(okRes).toMatchObject({
        sent: true,
        status: 'ACCEPTED',
        providerMessageId: 'wamid.ws.1',
        templateCount: 0,
      });
      expect(cloud.sendSessionText).toHaveBeenCalledTimes(1);
      expect(intellix.sendTextMessage).not.toHaveBeenCalled();

      // Wrong tenant (ws-2 trying to use conn-1 owned by ws-1) -> SUPPRESS_POLICY, zero fallback
      const wrongTenant = buildSut({ connection: { ...validConn, workspaceId: 'ws-other' } });
      const deniedTenant = await wrongTenant.reply.sendReply({
        logicalReplyKey: 'evt-3:DRAFT_PREVIEW:ws',
        channel: workspaceChannel,
        toPhone: '+919876543210',
        purpose: 'DRAFT_PREVIEW',
        text: 'Should not send',
        inboundTimestamp: inbound,
        now,
      });
      expect(deniedTenant).toMatchObject({
        sent: false,
        status: 'SUPPRESSED',
        dispatchDecision: 'SUPPRESS_POLICY',
        errorCode: 'CONNECTION_UNAVAILABLE',
        templateCount: 0,
      });
      expect(wrongTenant.intellix.sendTextMessage).not.toHaveBeenCalled();
      expect(wrongTenant.cloud.sendSessionText).not.toHaveBeenCalled();

      // Disabled / revoked connection -> SUPPRESS_POLICY, zero fallback
      const disabled = buildSut({
        connection: { ...validConn, isEnabled: false, status: 'DISABLED' },
      });
      const deniedDisabled = await disabled.reply.sendReply({
        logicalReplyKey: 'evt-4:DRAFT_PREVIEW:ws',
        channel: workspaceChannel,
        toPhone: '+919876543210',
        purpose: 'DRAFT_PREVIEW',
        text: 'Should not send',
        inboundTimestamp: inbound,
        now,
      });
      expect(deniedDisabled).toMatchObject({
        sent: false,
        status: 'SUPPRESSED',
        dispatchDecision: 'SUPPRESS_POLICY',
        templateCount: 0,
      });
      expect(disabled.intellix.sendTextMessage).not.toHaveBeenCalled();
    });

    it('isolates customer-service windows across two receiving numbers for the same user and ignores stale out-of-order timestamps', async () => {
      const validConn = {
        id: 'conn-1',
        workspaceId: 'ws-1',
        providerKey: 'WHATSAPP_CLOUD',
        scope: 'WORKSPACE',
        status: 'CONNECTED',
        isEnabled: true,
        configJson: JSON.stringify({ phoneNumberId: 'ws-phone-1' }),
      };
      const { reply } = buildSut({ connection: validConn });
      const phone = '+919876543210';

      const now = new Date('2026-12-13T12:00:00.000Z');
      const freshPlat = new Date('2026-12-13T11:55:00.000Z');
      const stalePlat = new Date('2026-12-13T09:00:00.000Z');
      const futureInvalidPlat = new Date('2026-12-13T13:00:00.000Z');
      const oldWs = new Date('2026-12-12T10:00:00.000Z'); // > 24h ago relative to 2026-12-13T12:00Z

      await reply.recordTrustedInboundTimestamp(platformChannel, phone, freshPlat, now);
      // Out-of-order older webhook must NOT move platform window backwards
      const afterStale = await reply.recordTrustedInboundTimestamp(
        platformChannel,
        phone,
        stalePlat,
        now,
      );
      expect(afterStale?.toISOString()).toBe(freshPlat.toISOString());
      // Future-invalid timestamp must be ignored
      const afterFuture = await reply.recordTrustedInboundTimestamp(
        platformChannel,
        phone,
        futureInvalidPlat,
        now,
      );
      expect(afterFuture?.toISOString()).toBe(freshPlat.toISOString());

      // Workspace channel has its own expired inbound timestamp
      await reply.recordTrustedInboundTimestamp(workspaceChannel, phone, oldWs, now);

      const platSend = await reply.sendReply({
        logicalReplyKey: 'evt-5:HELP:plat',
        channel: platformChannel,
        toPhone: phone,
        purpose: 'HELP',
        text: 'Help from platform',
        now,
      });
      expect(platSend.sent).toBe(true);

      const wsSend = await reply.sendReply({
        logicalReplyKey: 'evt-5:HELP:ws',
        channel: workspaceChannel,
        toPhone: phone,
        purpose: 'HELP',
        text: 'Help from workspace',
        now,
      });
      expect(wsSend).toMatchObject({
        sent: false,
        status: 'SUPPRESSED',
        dispatchDecision: 'SUPPRESS_WINDOW',
        templateCount: 0,
      });
    });

    it('suppresses on provider window rejection (META_131047) without template retry, blocks duplicates, and locks UNKNOWN timeout for reconciliation', async () => {
      const now = new Date('2026-12-13T12:00:00.000Z');
      const inbound = new Date('2026-12-13T11:55:00.000Z');

      // 1. Provider window rejection
      const winRej = buildSut({
        intellixMock: {
          sendTextMessage: jest.fn().mockResolvedValue({
            success: false,
            status: 'REJECTED',
            errorCode: 'META_131047',
            errorMessage: 'Re-engagement message',
          }),
        },
      });
      const winRes = await winRej.reply.sendReply({
        logicalReplyKey: 'evt-6:DRAFT_PREVIEW:plat',
        channel: platformChannel,
        toPhone: '+919876543210',
        purpose: 'DRAFT_PREVIEW',
        text: 'Preview',
        inboundTimestamp: inbound,
        now,
      });
      expect(winRes).toMatchObject({
        sent: false,
        status: 'SUPPRESSED',
        dispatchDecision: 'SUPPRESS_WINDOW',
        templateCount: 0,
      });

      // 2. Duplicate logical reply key
      const dup = buildSut();
      const first = await dup.reply.sendReply({
        logicalReplyKey: 'evt-7:ACTION_RESULT:plat',
        channel: platformChannel,
        toPhone: '+919876543210',
        purpose: 'ACTION_RESULT',
        text: 'Task created',
        inboundTimestamp: inbound,
        now,
      });
      const second = await dup.reply.sendReply({
        logicalReplyKey: 'evt-7:ACTION_RESULT:plat',
        channel: platformChannel,
        toPhone: '+919876543210',
        purpose: 'ACTION_RESULT',
        text: 'Task created',
        inboundTimestamp: inbound,
        now,
      });
      expect(first.sent).toBe(true);
      expect(second).toMatchObject({
        sent: false,
        status: 'DUPLICATE_SUPPRESSED',
        errorCode: 'DUPLICATE_LOGICAL_REPLY',
        templateCount: 0,
      });
      expect(dup.intellix.sendTextMessage).toHaveBeenCalledTimes(1);

      // 3. Timeout UNKNOWN locks against blind retry
      const ambig = buildSut({
        intellixMock: {
          sendTextMessage: jest.fn().mockResolvedValue({
            success: false,
            status: 'UNKNOWN',
            errorCode: 'PROVIDER_TIMEOUT',
            errorMessage: 'Timed out',
          }),
        },
      });
      const u1 = await ambig.reply.sendReply({
        logicalReplyKey: 'evt-8:ACTION_RESULT:plat',
        channel: platformChannel,
        toPhone: '+919876543210',
        purpose: 'ACTION_RESULT',
        text: 'Task created',
        inboundTimestamp: inbound,
        now,
      });
      const u2 = await ambig.reply.sendReply({
        logicalReplyKey: 'evt-8:ACTION_RESULT:plat',
        channel: platformChannel,
        toPhone: '+919876543210',
        purpose: 'ACTION_RESULT',
        text: 'Task created',
        inboundTimestamp: inbound,
        now,
      });
      expect(u1.status).toBe('UNKNOWN');
      expect(u2).toMatchObject({
        sent: false,
        status: 'DUPLICATE_SUPPRESSED',
        errorCode: 'RECONCILIATION_REQUIRED',
        templateCount: 0,
      });
      expect(ambig.intellix.sendTextMessage).toHaveBeenCalledTimes(1);
    });

    it('suppresses sends when recipient opted out (STOP) and leaves OTP path unaffected', async () => {
      const { intellix, reply } = buildSut({ optedOut: true });
      const res = await reply.sendReply({
        logicalReplyKey: 'evt-9:HELP:plat',
        channel: platformChannel,
        toPhone: '+919876543210',
        purpose: 'HELP',
        text: 'Help message',
        inboundTimestamp: new Date('2026-12-13T11:55:00.000Z'),
        now: new Date('2026-12-13T12:00:00.000Z'),
      });
      expect(res).toMatchObject({
        sent: false,
        status: 'SUPPRESSED',
        dispatchDecision: 'SUPPRESS_POLICY',
        errorCode: 'RECIPIENT_OPTED_OUT',
        templateCount: 0,
      });
      expect(intellix.sendTextMessage).not.toHaveBeenCalled();

      // OTP service remains operational independently of assistant flags
      const otpService = new IntellixService(makeConfig());
      const originalFetch = global.fetch;
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ messages: [{ id: 'wamid.otp.live' }] }),
      }) as any;
      try {
        const otpRes = await otpService.sendAuthenticationOtp('919876543210', '123456', 'otp-1');
        expect(otpRes).toMatchObject({
          success: true,
          status: 'ACCEPTED',
          providerMessageId: 'wamid.otp.live',
        });
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('WhatsAppCloudService.sendSessionText', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('rejects disconnected or cross-workspace connections and sends session text when verified', async () => {
      const core = {
        prisma: {
          notificationConsent: { findFirst: jest.fn().mockResolvedValue(null) },
          integrationMessageLog: { create: jest.fn().mockResolvedValue({}) },
        },
        open: jest.fn().mockReturnValue({ accessToken: 'ws-token-secret' }),
        countUsage: jest.fn().mockResolvedValue(undefined),
        markHealth: jest.fn().mockResolvedValue(undefined),
      } as any;
      const connections = { registerHooks: jest.fn() } as any;
      const jobs = { register: jest.fn() } as any;
      const svc = new WhatsAppCloudService(core, connections, jobs);

      const conn = {
        id: 'conn-1',
        workspaceId: 'ws-1',
        providerKey: 'WHATSAPP_CLOUD',
        scope: 'WORKSPACE',
        status: 'CONNECTED',
        isEnabled: true,
        configJson: JSON.stringify({ phoneNumberId: 'ws-phone-1', apiVersion: 'v21.0' }),
      } as any;

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ messages: [{ id: 'wamid.cloud.1' }] }),
      }) as any;

      const ok = await svc.sendSessionText(conn, {
        toPhone: '+91 9876543210',
        text: 'Workspace reply',
        workspaceId: 'ws-1',
      });
      expect(ok).toMatchObject({
        success: true,
        status: 'ACCEPTED',
        providerMessageId: 'wamid.cloud.1',
      });

      const wrongWs = await svc.sendSessionText(conn, {
        toPhone: '919876543210',
        text: 'Workspace reply',
        workspaceId: 'ws-other',
      });
      expect(wrongWs).toMatchObject({
        success: false,
        status: 'CONFIGURATION_ERROR',
        errorCode: 'CONNECTION_UNAVAILABLE',
      });
    });
  });
});
