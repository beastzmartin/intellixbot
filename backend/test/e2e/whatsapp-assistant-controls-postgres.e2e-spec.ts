/**
 * WhatsApp assistant phase 4 on a REAL PostgreSQL test database: settings, limits, cost ledger, retention, pause,
 * monitoring and load. Same harness and the same stand-ins as whatsapp-drafting-postgres.e2e-spec.ts (NOT live evidence).
 * Run with TEST_DATABASE_URL pointing to a *_whatsapp_test database; it is truncated.
 */
import * as crypto from 'crypto';
import * as http from 'http';
import { AddressInfo } from 'net';

const URL_ = process.env.TEST_DATABASE_URL || '';
const enabled = /_whatsapp_test(\?|$)/.test(URL_);

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as express from 'express';
import * as request from 'supertest';

const PLATFORM_ID = '1394500000000001';
const WS_PHONE_ID = '109876543210';
const WABA = '209876543210';
const SIGN = 'platform-signing-secret';
const APP_SECRET = 'workspace-app-secret';
const ANA = '919876543210';
const IVY = '14155550101'; // ideas only
const TIM = '14155550102'; // tasks only, may not assign others

const sent: Array<{ to: string; body: string; type: string; via: string; url: string }> = [];
const stub = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const j = b ? JSON.parse(b) : {};
    if (j.type)
      sent.push({
        to: j.to,
        body: j.text?.body,
        type: j.type,
        via: req.url?.startsWith('/graph') ? 'WORKSPACE' : 'PLATFORM',
        url: req.url || '',
      });
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}` }] }));
  });
});

class FakeRedis {
  store = new Map<string, { v: string; until: number }>();
  isReady = () => true;
  getClient = () => this;
  get = async (k: string) => {
    const e = this.store.get(k);
    return e && e.until > Date.now() ? e.v : null;
  };
  set = async (k: string, v: string, ex?: string | number, ttl?: number, nx?: string) => {
    if (nx === 'NX' && (await this.get(k)) !== null) return null;
    this.store.set(k, {
      v,
      until: Date.now() + Number(typeof ex === 'number' ? ex : (ttl ?? 60)) * 1000,
    });
    return 'OK';
  };
  del = async (k: string) => Number(this.store.delete(k));
}

jest.setTimeout(180_000);

(enabled ? describe : describe.skip)('WhatsApp assistant controls (PostgreSQL)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
  const redis = new FakeRedis();
  let app: INestApplication;
  let jobs: any;
  let worker: any;
  let policy: any;
  let creator: any;
  let ideas: any;
  let ai: any;
  let authz: any;
  let gate: any;
  let structured: jest.SpyInstance;
  let transcribe: jest.SpyInstance;
  let pilot: string[] = [];
  let seq = 0;
  let connectionId = '';
  const u: Record<string, string> = {};
  const w: Record<string, string> = {};
  /** The next raw model answers. A function sees the prompt variables, as the model would. */
  let intent = 'OTHER';
  let tasks: (v: any) => any[] = () => [];
  let idea: any = {};

  const key = (v: any, name: string): string => {
    const m = String(v.catalog).match(new RegExp(`(\\w+) = ${name}`));
    if (!m) throw new Error(`${name} is not in the catalogue`);
    return m[1];
  };
  const task = (over: object = {}) => ({
    ref: 'T1',
    title: 'Fix login bug',
    description: 'Users cannot sign in.',
    priority: 'HIGH',
    taskType: 'TASK',
    ...over,
  });
  const count = async () => [await prisma.task.count(), await prisma.workspaceIdea.count()];
  const calls = (name: string) =>
    structured.mock.calls.filter(([o]) => (o as any).schemaName === name).length;

  const send = async (
    from: string,
    message: object,
    over: { workspace?: boolean; ago?: number; drain?: boolean } = {},
  ) => {
    const id = `wamid.${++seq}`;
    const m = {
      id,
      from,
      timestamp: String(Math.floor(Date.now() / 1000) - (over.ago ?? 0)),
      ...message,
    };
    const body = JSON.stringify({
      entry: [
        {
          id: WABA,
          changes: [
            {
              value: {
                metadata: { phone_number_id: over.workspace ? WS_PHONE_ID : PLATFORM_ID },
                messages: [m],
              },
            },
          ],
        },
      ],
    });
    const sig = `sha256=${crypto
      .createHmac('sha256', over.workspace ? APP_SECRET : SIGN)
      .update(body)
      .digest('hex')}`;
    const r = await request(app.getHttpServer())
      .post(`/api/v1/integrations/webhooks/whatsapp${over.workspace ? `/${connectionId}` : ''}`)
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', sig)
      .send(body);
    expect(r.status).toBe(200);
    if (over.drain !== false) await jobs.drain();
    return id;
  };
  /** Sends a text and returns what the person sees, or null when nothing was answered. */
  const say = async (
    from: string,
    body: string,
    over: Parameters<typeof send>[2] = {},
  ): Promise<string | null> => {
    const before = sent.length;
    await send(from, { type: 'text', text: { body } }, over);
    expect(sent.length - before).toBeLessThanOrEqual(1);
    return sent[before]?.body ?? null;
  };
  const codeOf = (s: string | null): string =>
    (s?.match(/\b[A-Z]\d[A-Z]\d\b/) as RegExpMatchArray)[0];
  const action = () =>
    prisma.whatsAppAssistantAction.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
  const event = (wamid: string) =>
    prisma.whatsAppInboundEvent.findFirstOrThrow({
      where: { providerEventId: { endsWith: `msg:${wamid}` } },
    });
  /** What a crashed worker leaves behind: the event is handled again from the start. */
  const replay = async (wamid: string) => {
    await prisma.whatsAppInboundEvent.updateMany({
      where: { providerEventId: { endsWith: `msg:${wamid}` } },
      data: { processStatus: 'RECEIVED', nextAttemptAt: null, replyStatus: null },
    });
    const e = await event(wamid);
    await worker.processConversation({
      connectionId: e.connectionId,
      phoneNumberId: e.phoneNumberId,
      fromPhone: e.fromPhone,
    });
  };

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<
      Array<{ t: string }>
    >`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
    const s = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: URL_,
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: '1',
      DEFAULT_TEST_OTP: '',
      ADMIN_PHONE_NUMBER: '',
      INTELLIX_API_URL: s,
      INTELLIX_ACCESS_TOKEN: 'x',
      // Login codes leave from another number than the one members write to, as in production
      INTELLIX_PHONE_NUMBER_ID: '1394500000000002',
      WHATSAPP_ASSISTANT_PHONE_NUMBER_ID: PLATFORM_ID,
      INTELLIX_WEBHOOK_SIGNING_SECRET: SIGN,
      WHATSAPP_GRAPH_API_BASE: `${s}/graph`,
      INTEGRATIONS_ALLOW_PRIVATE_NETWORK: 'true',
      APP_WEB_URL: 'https://app.test',
      WHATSAPP_ASSISTANT_ENABLED: 'true',
      WHATSAPP_ASSISTANT_PLATFORM_TEXT_ENABLED: 'true',
      WHATSAPP_ASSISTANT_WORKSPACE_TEXT_ENABLED: 'true',
      WHATSAPP_ASSISTANT_DRAFTING_ENABLED: 'true',
      WHATSAPP_ASSISTANT_MESSAGES_PER_MINUTE: '20',
      WHATSAPP_ASSISTANT_PLATFORM_VOICE_ENABLED: 'true',
    });
    const load = async (p: string, n: string): Promise<any> =>
      app.get((await import(`../../src/modules/${p}`))[n], { strict: false });
    const { AppModule } = await import('../../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ bodyParser: false });
    app.use(
      express.json({
        verify: (req: any, _res, buf) => {
          if (req.originalUrl?.includes('/webhooks/')) req.rawBody = buf;
        },
      }),
    );
    app.setGlobalPrefix('api/v1');
    await app.init();
    const m = 'integrations-hub/messaging';
    worker = await load(`${m}/whatsapp-inbound-worker.service`, 'WhatsAppInboundWorkerService');
    policy = await load(`${m}/whatsapp-assistant-policy.service`, 'WhatsAppAssistantPolicyService');
    (await load(`${m}/whatsapp-session.service`, 'WhatsAppSessionService')).redis = redis;
    (await load(`${m}/whatsapp-assistant-reply.service`, 'WhatsAppAssistantReplyService')).redis =
      redis;
    const queue = await load('integrations-hub/core/hub-jobs.service', 'HubJobsService');
    // Conversations run in the worker's own pool; "drained" means the queue and the pool are both empty
    jobs = {
      drain: async () => {
        while ((await queue.drain()) > 0) await worker.idle();
      },
    };
    creator = await load('tasks/ai/ai-task-creator.service', 'AiTaskCreatorService');
    ideas = await load('ideas/services/ideas.service', 'IdeasService');
    authz = await load('rbac/services/authorization.service', 'AuthorizationService');
    gate = await load('approvals/services/approval-gate.service', 'ApprovalGateService');
    ai = await load('ai/services/ai-engine.service', 'AiEngineService');
    const core = await load('integrations-hub/core/hub-core.service', 'HubCoreService');
    jest.spyOn(policy, 'pilotWorkspaceIds').mockImplementation(() => pilot);
    const meta = {
      requestId: crypto.randomUUID(),
      model: 'm',
      cached: false,
      fallbackUsed: false,
      latencyMs: 1,
      inputLanguage: 'en',
    };
    structured = jest.spyOn(ai, 'structured').mockImplementation(async (o: any) => {
      if (o.schemaName === 'whatsapp_intent') return { data: { intent }, meta };
      if (o.schemaName === 'task_drafts') return { data: { tasks: tasks(o.variables) }, meta };
      return { data: idea, meta };
    });
    jest.spyOn(ai, 'availability').mockImplementation(async (_a: any, f: any) => ({
      [f[0]]: { available: true, reason: null, code: null },
    }));
    transcribe = jest.spyOn(creator, 'transcribe');
    jest
      .spyOn(await load(`${m}/whatsapp-media.service`, 'WhatsAppMediaService'), 'fetchVoice')
      .mockResolvedValue(Buffer.from('x') as never);

    const user = async (k: string, name: string, phone: string | null) => {
      u[k] = (
        await prisma.user.create({
          data: {
            phoneNumber: phone && `+${phone}`,
            displayName: name,
            phoneVerifiedAt: new Date(),
            status: 'ACTIVE',
            timezone: 'Asia/Kolkata',
          } as any,
        })
      ).id;
    };
    await user('ana', 'Ana Alpha', ANA);
    await user('ivy', 'Ivy Ideas', IVY);
    await user('tim', 'Tim Tasks', TIM);
    await user('rahulS', 'Rahul Sharma', '919800000001');
    await user('rahulK', 'Rahul Khan', '919800000002');
    await user('priya', 'Priya Nair', '919800000003');
    await user('outsider', 'Zed Outsider', '919800000004');
    const role = (k: string) =>
      prisma.role.findFirstOrThrow({ where: { key: k, scope: 'WORKSPACE', workspaceId: null } });
    const admin = await role('ADMIN');
    const memberRole = await role('MEMBER');
    const space = async (k: string, name: string, people: Array<[string, string]>) => {
      w[k] = (
        await prisma.workspace.create({
          data: {
            name,
            slug: `wd-${k}`,
            ownerId: u.outsider,
            createdBy: u.outsider,
            type: 'TEAM',
            timezone: 'Asia/Kolkata',
          },
        })
      ).id;
      for (const [p, r] of people)
        await prisma.workspaceMembership.create({
          data: { workspaceId: w[k], userId: u[p], roleId: r, status: 'ACTIVE' },
        });
    };
    await space('acme', 'Acme Corp', [
      ['ana', admin.id],
      ['ivy', memberRole.id],
      ['tim', memberRole.id],
      ['rahulS', memberRole.id],
      ['rahulK', memberRole.id],
      ['priya', memberRole.id],
    ]);
    await space('beta', 'Beta', [['ana', admin.id]]);
    // Effects of role and override settings, applied at the one place every service asks
    const real = authz.can.bind(authz);
    jest.spyOn(authz, 'can').mockImplementation(async (id: any, perm: any, ctx: any) => {
      if (id === u.ivy && perm === 'task.create') return false;
      if (id === u.tim && perm === 'idea.create') return false;
      return real(id, perm, ctx);
    });
    for (const workspaceId of Object.values(w)) {
      await prisma.whatsAppAssistantSettings.create({
        data: {
          workspaceId,
          enabled: true,
          platformNumber: true,
          workspaceNumber: true,
          tasks: true,
          ideas: true,
          voice: true,
          costsAcceptedAt: new Date(),
          costsAcceptedBy: u.ana,
        },
      });
    }
    connectionId = crypto.randomUUID();
    await prisma.integrationConnection.create({
      data: {
        id: connectionId,
        providerKey: 'WHATSAPP_CLOUD',
        scope: 'WORKSPACE',
        workspaceId: w.acme,
        name: 'Acme WA',
        status: 'CONNECTED',
        isEnabled: true,
        configJson: JSON.stringify({
          phoneNumberId: WS_PHONE_ID,
          wabaId: WABA,
          apiVersion: 'v21.0',
        }),
        credentialsEncrypted: core.seal(connectionId, {
          accessToken: 'ws-token',
          appSecret: APP_SECRET,
          webhookVerifyToken: 'v',
        }).sealed,
      } as any,
    });
    // The first run after a schema change compiles the whole app
  }, 600_000);

  beforeEach(async () => {
    sent.length = 0;
    pilot = [w.acme];
    redis.store.clear();
    structured.mockClear();
    transcribe.mockReset();
    intent = 'OTHER';
    tasks = () => [task()];
    idea = {
      title: 'Automated customer follow-ups',
      summary: 'Send a scheduled follow-up when a lead has not received a reply.',
      category: 'Sales',
      risks: ['Invented risk'],
      implementationApproach: 'Invented plan',
      priority: 'HIGH',
      tags: ['x'],
    };
    await prisma.whatsAppAssistantAction.deleteMany();
    await prisma.whatsAppInboundEvent.deleteMany();
    await prisma.integrationJob.deleteMany();
    await prisma.whatsAppAssistantSend.deleteMany();
    await prisma.whatsAppAssistantUsage.deleteMany();
    await prisma.workspaceIdea.deleteMany();
    await prisma.task.deleteMany();
  });

  afterEach(() => {
    // Session messages only, ever
    expect(sent.every((s) => s.type === 'text')).toBe(true);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
  });

  const settingsRow = (over: object = {}) =>
    prisma.whatsAppAssistantSettings.update({
      where: { workspaceId: w.acme },
      data: {
        enabled: true,
        platformNumber: true,
        workspaceNumber: true,
        tasks: true,
        ideas: true,
        voice: true,
        textPerUserPerDay: 100,
        voicePerUserPerDay: 20,
        requestsPerDay: 500,
        repliesPerMonth: 1000,
        retentionDays: 90,
        costsAcceptedAt: new Date(),
        ...over,
      },
    });
  const sends = () => prisma.whatsAppAssistantSend.findMany({ orderBy: { createdAt: 'asc' } });
  const last = () =>
    prisma.whatsAppInboundEvent.findFirstOrThrow({
      where: { kind: 'MESSAGE' },
      orderBy: { createdAt: 'desc' },
    });
  const svc = async (file: string, name: string): Promise<any> =>
    app.get((await import(`../../src/modules/${file}`))[name], { strict: false });
  const M = 'integrations-hub/messaging';
  const settings = () =>
    svc(`${M}/whatsapp-assistant-settings.service`, 'WhatsAppAssistantSettingsService');
  const actor = () => ({ userId: u.ana, label: 'Ana', ip: null });
  const rate = (amountMinor: number) =>
    prisma.usageRate.upsert({
      where: { metric: 'whatsapp_messages' },
      create: {
        metric: 'whatsapp_messages',
        amountMinor,
        unitSize: 1,
        currency: 'INR',
        isActive: amountMinor > 0,
      } as any,
      update: { amountMinor, unitSize: 1, isActive: amountMinor > 0 },
    });
  /** Wallet history is append-only, so the balance is moved to the wanted amount. */
  const fund = async (target: number) => {
    await prisma.walletHold.deleteMany({ where: { workspaceId: w.acme } });
    const wallets = await svc('saas/core/wallets.service', 'WalletsService');
    const diff = target - (await balance());
    const entry = {
      kind: 'CASH',
      amountMinor: Math.abs(diff),
      category: 'ADJUSTMENT',
      reason: 'test',
      reference: crypto.randomUUID(),
    };
    if (diff > 0) await wallets.credit(w.acme, entry);
    if (diff < 0) await wallets.debit(w.acme, entry);
  };
  const balance = async () =>
    (
      await prisma.wallet.aggregate({
        where: { workspaceId: w.acme },
        _sum: { balanceMinor: true },
      })
    )._sum.balanceMinor ?? 0;

  beforeEach(async () => {
    await settingsRow();
    await rate(0);
    await (
      await svc('saas/core/platform-settings.service', 'PlatformSettingsService')
    ).set({ 'whatsappAssistant.paused': false });
  });

  describe('workspace settings', () => {
    it('is off without a row, and only an administrator can switch it on, after choosing a number and accepting costs', async () => {
      await prisma.whatsAppAssistantSettings.deleteMany({ where: { workspaceId: w.acme } });
      const s = await settings();
      expect(await say(ANA, 'task fix it')).toContain('not available for your account');
      expect((await s.view(u.ana, w.acme)).status).toMatchObject({
        assistant: 'DISABLED',
        tasks: 'DISABLED',
      });
      await expect(
        s.update({ ...actor(), userId: u.tim }, w.acme, { enabled: true }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(s.update(actor(), w.acme, { enabled: true })).rejects.toMatchObject({
        response: {
          fieldIssues: expect.arrayContaining([
            expect.objectContaining({ field: 'platformNumber' }),
            expect.objectContaining({ field: 'acceptMessageCosts' }),
          ]),
        },
      });
      const v = await s.update(actor(), w.acme, {
        enabled: true,
        platformNumber: true,
        acceptMessageCosts: true,
      });
      expect(v.settings).toMatchObject({
        enabled: true,
        tasks: true,
        ideas: false,
        voice: false,
        messageCostsAccepted: true,
      });
      expect(v.status).toMatchObject({
        assistant: 'ENABLED',
        platformNumber: 'ENABLED',
        workspaceNumber: 'DISABLED',
        tasks: 'ENABLED',
        ideas: 'DISABLED',
      });
      expect(v.rules).toMatchObject({ confirmationRequired: true, templateMessages: false });
      expect(await say(ANA, 'task fix it')).toContain('Review task');
      expect(
        await prisma.integrationActivityLog.count({
          where: { workspaceId: w.acme, action: 'ASSISTANT_SETTINGS' },
        }),
      ).toBe(1);
      await prisma.whatsAppAssistantSettings.upsert({
        where: { workspaceId: w.acme },
        create: { workspaceId: w.acme },
        update: {},
      });
    });

    it('cannot be switched on outside the rollout', async () => {
      pilot = [w.beta];
      const s = await settings();
      await expect(s.update(actor(), w.acme, { enabled: true })).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED' },
      });
      expect((await s.view(u.ana, w.acme)).status.assistant).toBe('NOT_IN_ROLLOUT');
      pilot = ['*'];
      expect((await s.view(u.ana, w.acme)).status.assistant).toBe('ENABLED');
      expect(await say(TIM, 'task fix it')).toContain('Review task');
    });

    it('"*" opens it to every workspace, and each one still has to switch it on itself', async () => {
      pilot = ['*'];
      expect([w.acme, w.beta, crypto.randomUUID()].map((id) => policy.inRollout(id))).toEqual([
        true,
        true,
        true,
      ]);
      await settingsRow({ enabled: false });
      expect((await (await settings()).view(u.ana, w.acme)).status.assistant).toBe('DISABLED');
      expect(await say(TIM, 'task fix it')).not.toContain('Review task');
    });

    it('answers from the number the person wrote to, not from the one that sends login codes', async () => {
      expect(await say(TIM, 'help')).toBeTruthy();
      expect(sent[sent.length - 1].url).toContain(`/${PLATFORM_ID}/messages`);
    });

    it('checks input and permissions over HTTP too', async () => {
      const r = await request(app.getHttpServer())
        .patch(`/api/v1/workspaces/${w.acme}/integrations/whatsapp-assistant`)
        .send({ enabled: true });
      expect(r.status).toBe(401);
    });

    it('each number and each capability has its own switch, read again for every message', async () => {
      await settingsRow({ ideas: false, voice: false });
      expect(await say(ANA, 'idea demo day')).toContain('You cannot create ideas');
      await send(ANA, { type: 'audio', audio: { id: 'm1' } });
      expect([sent[1].body, transcribe.mock.calls.length]).toEqual([
        expect.stringContaining('Voice notes are not available'),
        0,
      ]);
      await settingsRow({ platformNumber: false });
      expect(await say(ANA, 'task a thing')).toContain('not available');
      expect(await say(ANA, 'task a thing', { workspace: true })).toContain('Review task');
    });

    it('switching off stops a draft that is already open', async () => {
      await say(ANA, 'task fix it');
      await settingsRow({ enabled: false });
      await say(ANA, '1');
      expect(await count()).toEqual([0, 0]);
    });

    it("a workspace number's messages are not even stored while its switch is off", async () => {
      await settingsRow({ workspaceNumber: false });
      await say(ANA, 'task a thing', { workspace: true });
      expect(await prisma.whatsAppInboundEvent.count()).toBe(0);
    });
  });

  describe('limits', () => {
    it('stops AI work at the daily limit, says so once, and leaves answers and lists working', async () => {
      await settingsRow({ textPerUserPerDay: 2 });
      await say(ANA, 'task one thing');
      const second = await say(ANA, 'task two things');
      expect(await say(ANA, 'task three things')).toContain("today's limit of 2 requests");
      expect(await say(ANA, 'task four things')).toBeNull();
      expect([(await last()).processNote, calls('task_drafts')]).toEqual([
        'LIMIT_USER_TEXT_LIMIT',
        2,
      ]);
      expect(await say(ANA, 'my tasks')).toContain('no open tasks');
      await say(ANA, `confirm ${codeOf(second)}`);
      expect((await count())[0]).toBe(1);
    });

    it('the personal limit spans numbers and workspaces; voice has its own', async () => {
      pilot = [w.acme, w.beta];
      await settingsRow({ textPerUserPerDay: 1, voicePerUserPerDay: 1 });
      await say(ANA, 'task one', { workspace: true });
      await say(ANA, 'task two');
      await say(ANA, '1'); // Acme Corp, where the limit is 1
      expect(calls('task_drafts')).toBe(1);
      transcribe.mockResolvedValue({ text: 'task by voice' });
      await send(ANA, { type: 'audio', audio: { id: 'm1' } });
      await send(ANA, { type: 'audio', audio: { id: 'm2' } });
      expect(transcribe).toHaveBeenCalledTimes(1);
    });

    it('the workspace limit covers everybody, and a refused message does not use up the personal limit', async () => {
      await settingsRow({ requestsPerDay: 1 });
      await say(ANA, 'task one thing');
      expect(await say(TIM, 'task another')).toContain('Your workspace has reached');
      const mine = await prisma.whatsAppAssistantUsage.findFirstOrThrow({
        where: { subject: `user:${u.tim}`, metric: 'TEXT' },
      });
      expect([mine.value, calls('task_drafts')]).toEqual([0, 1]);
    });

    it('simultaneous requests cannot pass a limit together, and a retried message counts once', async () => {
      const quota = await svc(
        `${M}/whatsapp-assistant-quota.service`,
        'WhatsAppAssistantQuotaService',
      );
      const r: boolean[] = await Promise.all(
        Array.from({ length: 40 }, () => quota.consume('user:x', 'TEXT', '2026-12-13', 7)),
      );
      expect(r.filter(Boolean)).toHaveLength(7);
      expect(await quota.consume('user:x', 'TEXT', '2026-12-13', 0)).toBe(false);
      structured.mockRejectedValueOnce(new Error('network'));
      await say(ANA, 'task one thing');
      await prisma.whatsAppInboundEvent.updateMany({
        where: { processStatus: 'RECEIVED' },
        data: { nextAttemptAt: null },
      });
      await prisma.integrationJob.updateMany({
        where: { status: 'PENDING' },
        data: { runAfter: new Date(0) },
      });
      await jobs.drain();
      expect((await last()).attempts).toBe(2);
      expect(
        (
          await prisma.whatsAppAssistantUsage.findFirstOrThrow({
            where: { subject: `user:${u.ana}`, metric: 'TEXT' },
          })
        ).value,
      ).toBe(1);
    });
  });

  describe('cost', () => {
    it('without a configured rate the price is recorded as unknown, not as free', async () => {
      await say(ANA, 'task fix it');
      expect(await sends()).toEqual([
        expect.objectContaining({
          status: 'ACCEPTED',
          authorization: 'NO_RATE',
          priceStatus: 'UNKNOWN',
          amountMinor: null,
          billingOwner: 'PLATFORM',
          workspaceId: w.acme,
        }),
      ]);
      const v = await (await settings()).view(u.ana, w.acme);
      expect(v.usage.thisMonth).toMatchObject({
        replies: 1,
        cost: [{ priceStatus: 'UNKNOWN', amountMinor: null, messages: 1 }],
      });
    });

    it('with a rate the money is reserved before and charged once; a workspace number is never charged here', async () => {
      await rate(50);
      await fund(120);
      await say(ANA, 'task fix it');
      await say(ANA, '1');
      expect((await sends()).map((s) => [s.authorization, s.status, s.amountMinor])).toEqual([
        ['HOLD', 'ACCEPTED', 50],
        ['HOLD', 'ACCEPTED', 50],
      ]);
      expect(await balance()).toBe(20);
      await say(ANA, 'help', { workspace: true });
      expect((await sends())[2]).toMatchObject({
        billingOwner: 'WORKSPACE',
        authorization: 'NONE',
        priceStatus: 'UNKNOWN',
        amountMinor: null,
      });
      expect(await balance()).toBe(20);
    });

    it('tells Billing the price and who pays the next reply, and never calls a missing price free', async () => {
      const billing = async () => (await (await settings()).view(u.ana, w.acme)).billing;
      expect(await billing()).toEqual({ price: null, nextReply: 'NO_PRICE', walletCovers: true });
      await rate(50);
      await fund(49);
      const price = { amountMinor: 50, unitSize: 1, currency: 'INR' };
      expect(await billing()).toEqual({ price, nextReply: 'WALLET', walletCovers: false });
      await fund(50);
      expect(await billing()).toEqual({ price, nextReply: 'WALLET', walletCovers: true });
      // Looking at the page reserves and charges nothing
      expect([await balance(), await prisma.walletHold.count()]).toEqual([50, 0]);
    });

    it('with an empty wallet no AI is bought and nothing is sent; a confirmed draft is still created', async () => {
      await rate(50);
      await fund(50);
      await say(ANA, 'task fix it');
      expect(await say(ANA, '1')).toBeNull();
      expect([(await count())[0], (await last()).replyStatus, await balance()]).toEqual([
        1,
        'SUPPRESSED:INSUFFICIENT_FUNDS',
        0,
      ]);
      const before = structured.mock.calls.length;
      expect(await say(ANA, 'task another')).toBeNull();
      expect([(await last()).processNote, structured.mock.calls.length]).toEqual([
        'NO_REPLY_INSUFFICIENT_FUNDS',
        before,
      ]);
    });

    it('the monthly reply limit holds', async () => {
      await settingsRow({ repliesPerMonth: 1 });
      await say(ANA, 'task fix it');
      expect(await say(ANA, 'my tasks')).toBeNull();
      expect((await sends()).map((s) => [s.status, s.reason])).toEqual([
        ['ACCEPTED', null],
        ['REFUSED', 'REPLY_LIMIT'],
      ]);
    });

    it('a delivery receipt is recorded once, with what Meta says about billing; undelivered is refunded once', async () => {
      await rate(50);
      await fund(100);
      await say(ANA, 'task fix it');
      const [s] = await sends();
      const receipt = async (status: string, secret = SIGN) => {
        const body = JSON.stringify({
          entry: [
            {
              id: WABA,
              changes: [
                {
                  value: {
                    metadata: { phone_number_id: PLATFORM_ID },
                    statuses: [
                      {
                        id: s.providerMessageId,
                        status,
                        recipient_id: ANA,
                        timestamp: '1700000000',
                        pricing: { billable: true, category: 'service' },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        });
        return request(app.getHttpServer())
          .post('/api/v1/integrations/webhooks/whatsapp')
          .set('content-type', 'application/json')
          .set(
            'x-hub-signature-256',
            `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`,
          )
          .send(body);
      };
      expect((await receipt('failed', 'wrong')).status).toBe(403);
      expect(await balance()).toBe(50);
      await Promise.all([receipt('failed'), receipt('failed')]);
      expect((await sends())[0]).toMatchObject({
        status: 'FAILED',
        providerBillable: true,
        providerCategory: 'service',
      });
      expect(await balance()).toBe(100);
      await receipt('delivered');
      expect((await sends())[0].status).toBe('FAILED');
    });

    it('an unclear send keeps its reservation; a refused one gives everything back', async () => {
      await rate(50);
      await fund(100);
      const billing = await svc(
        `${M}/whatsapp-assistant-billing.service`,
        'WhatsAppAssistantBillingService',
      );
      const wallet = await svc('saas/core/central-wallet.service', 'CentralWalletService');
      const reserve = (k: string) =>
        billing.reserve({
          logicalKey: k,
          channel: { kind: 'PLATFORM', receiverPhoneId: PLATFORM_ID },
          workspaceId: w.acme,
          userId: u.ana,
        });
      const a = await reserve('a');
      await billing.settle(a.send, { status: 'UNKNOWN', errorCode: 'PROVIDER_TIMEOUT' });
      expect([await wallet.available(w.acme), (await sends())[0].status]).toEqual([50, 'UNKNOWN']);
      expect(await reserve('a')).toMatchObject({ ok: false, duplicate: true });
      const b = await reserve('b');
      await billing.settle(b.send, { status: 'REJECTED', errorCode: 'META_131026' });
      expect([await wallet.available(w.acme), await balance()]).toEqual([50, 100]);
      const both = await Promise.all([reserve('c'), reserve('d')]);
      expect(both.filter((x: any) => x.ok)).toHaveLength(1);
    });

    it("an answer about another workspace's draft is paid by that workspace", async () => {
      pilot = [w.acme, w.beta];
      await say(ANA, 'task fix it');
      await say(ANA, '1'); // Acme Corp
      const c = codeOf((await action()).prompt);
      await say(ANA, 'workspace');
      await say(ANA, '2'); // Beta
      await say(ANA, `confirm ${c}`);
      expect((await sends()).at(-1)).toMatchObject({ workspaceId: w.acme });
    });
  });

  describe('stopping', () => {
    it('the platform pause stops work and replies at once, keeps messages, and resumes', async () => {
      const s = await settings();
      await say(ANA, 'task fix it');
      await expect(s.setPaused({ userId: u.ana, label: 'Ana' }, true, 'no')).rejects.toMatchObject({
        status: 400,
      });
      await s.setPaused({ userId: u.ana, label: 'Ana' }, true, 'provider incident');
      expect(await say(ANA, '1')).toBeNull();
      expect([(await last()).processStatus, await count()]).toEqual(['RECEIVED', [0, 0]]);
      expect((await s.view(u.ana, w.acme)).status.assistant).toBe('PAUSED');
      await s.setPaused({ userId: u.ana, label: 'Ana' }, false, 'incident over');
      await prisma.whatsAppInboundEvent.updateMany({
        where: { processStatus: 'RECEIVED' },
        data: { createdAt: new Date(Date.now() - 20_000) },
      });
      await worker.sweep();
      await jobs.drain();
      expect((await count())[0]).toBe(1);
      expect(
        await prisma.platformAuditLog.count({
          where: { action: { startsWith: 'integrations_hub.assistant_' } },
        }),
      ).toBe(2);
    });

    it('STOP withdraws open drafts, and counts even when it is read hours later', async () => {
      await say(ANA, 'task fix it');
      await say(ANA, 'STOP');
      expect((await action()).state).toBe('CANCELLED');
      await prisma.notificationConsent.deleteMany();
      const id = await send(
        TIM,
        { type: 'text', text: { body: 'stop' } },
        { ago: 3 * 3600, drain: false },
      );
      const other = await send(
        TIM,
        { type: 'text', text: { body: 'task old' } },
        { ago: 3 * 3600, drain: false },
      );
      await prisma.integrationJob.deleteMany();
      await prisma.whatsAppInboundEvent.updateMany({
        where: { processStatus: 'RECEIVED' },
        data: { createdAt: new Date(Date.now() - 3 * 3600_000) },
      });
      await worker.sweep();
      await jobs.drain();
      expect([(await event(id)).processNote, (await event(other)).processNote]).toEqual([
        'CONSENT_STOP',
        'STALE',
      ]);
      expect(
        await prisma.notificationConsent.findFirst({ where: { userId: u.tim } }),
      ).toMatchObject({ status: 'OPTED_OUT' });
      await prisma.notificationConsent.deleteMany();
    });
  });

  describe('retention', () => {
    const DAY = 86_400_000;
    const now = new Date('2027-06-15T00:00:00.000Z');
    const at = (days: number, ms = 0) => new Date(now.getTime() - days * DAY + ms);
    const ev = (over: object = {}) =>
      prisma.whatsAppInboundEvent.create({
        data: {
          providerEventId: `msg:${crypto.randomUUID()}`,
          kind: 'MESSAGE',
          fromPhone: ANA,
          phoneNumberId: PLATFORM_ID,
          text: 'secret words',
          normalizedText: 'n',
          replyText: 'r',
          mediaId: 'm',
          workspaceId: w.acme,
          userId: u.ana,
          processStatus: 'PROCESSED',
          createdAt: at(100),
          ...over,
        } as any,
      });
    const draft = (over: object = {}) =>
      prisma.whatsAppAssistantAction.create({
        data: {
          userId: u.ana,
          workspaceId: w.acme,
          channelKey: 'platform:x',
          type: 'TASK_CREATE',
          state: 'CREATED',
          code: 'A1A1',
          instruction: 'secret words',
          draftJson: '{"a":1}',
          prompt: 'secret words',
          promptedAt: at(100),
          expiresAt: at(100),
          sourceEventId: crypto.randomUUID(),
          lastEventId: 'x',
          resultId: 'task-1',
          resultTitle: 'secret',
          createdAt: at(100),
          ...over,
        },
      });
    const run = async (mode: 'REPORT' | 'APPLY') =>
      (
        await svc(`${M}/whatsapp-assistant-retention.service`, 'WhatsAppAssistantRetentionService')
      ).run(now, mode);
    const cleared = async (id: string) =>
      Boolean((await prisma.whatsAppInboundEvent.findUnique({ where: { id } }))?.contentPurgedAt);

    it('removes words, media ids and phone numbers at the boundary, keeps the result, and deletes the empty rows later', async () => {
      const due = await ev({ createdAt: at(90, -1) });
      const notYet = await ev({ createdAt: at(90, 1) });
      const d = await draft();
      const open = await draft({ state: 'AWAITING_CONFIRMATION' });
      const busy = await ev({ processStatus: 'PROCESSING' });
      const unsent = await ev({ replyStatus: 'PENDING' });
      expect(await run('REPORT')).toMatchObject({ eventsCleared: 1, draftsCleared: 1 });
      expect(await cleared(due.id)).toBe(false);
      expect(await run('APPLY')).toMatchObject({
        eventsCleared: 1,
        draftsCleared: 1,
        eventsDeleted: 0,
      });
      expect(await prisma.whatsAppInboundEvent.findUnique({ where: { id: due.id } })).toMatchObject(
        {
          text: null,
          normalizedText: null,
          replyText: null,
          mediaId: null,
          fromPhone: null,
          providerEventId: due.providerEventId,
        },
      );
      expect([await cleared(notYet.id), await cleared(busy.id), await cleared(unsent.id)]).toEqual([
        false,
        false,
        false,
      ]);
      expect(
        await prisma.whatsAppAssistantAction.findUnique({ where: { id: d.id } }),
      ).toMatchObject({
        instruction: '',
        draftJson: '{}',
        prompt: '',
        resultTitle: null,
        resultId: 'task-1',
        state: 'CREATED',
      });
      expect(
        (await prisma.whatsAppAssistantAction.findUnique({ where: { id: open.id } }))?.instruction,
      ).toBe('secret words');
      await prisma.whatsAppInboundEvent.update({
        where: { id: due.id },
        data: { createdAt: at(121) },
      });
      expect(await run('APPLY')).toMatchObject({ eventsDeleted: 1, eventsCleared: 0 });
    });

    it('honours a shorter period, a legal hold, deleted accounts, and clears many rows in batches', async () => {
      await settingsRow({ retentionDays: 10 });
      const short = await ev({ createdAt: at(11) });
      const held = await ev({ workspaceId: w.beta, createdAt: at(200) });
      await prisma.workspaceDataRetentionSetting.create({
        data: { workspaceId: w.beta, legalHold: true },
      });
      const gone = await prisma.user.create({
        data: { displayName: 'Gone', status: 'DELETED' } as any,
      });
      const fresh = await ev({ userId: gone.id, workspaceId: null, createdAt: at(1) });
      await prisma.whatsAppInboundEvent.createMany({
        data: Array.from({ length: 1200 }, (_, i) => ({
          providerEventId: `msg:bulk${i}`,
          kind: 'MESSAGE',
          text: 'x',
          createdAt: at(95),
        })),
      });
      expect((await run('APPLY')).eventsCleared).toBe(1202);
      expect([await cleared(short.id), await cleared(held.id), await cleared(fresh.id)]).toEqual([
        true,
        false,
        true,
      ]);
      await prisma.workspaceDataRetentionSetting.deleteMany();
    });

    it('the existing retention job runs it once a day, and only reports until the platform switches to APPLY', async () => {
      const job = await svc('data-retention/data-retention.service', 'DataRetentionService');
      const e = await ev();
      expect(await job.cleanupWhatsAppAssistant(now, 'REPORT')).toMatchObject({
        mode: 'REPORT',
        eventsCleared: 1,
      });
      expect(await cleared(e.id)).toBe(false);
      expect(await job.cleanupWhatsAppAssistant(now, 'APPLY')).toMatchObject({
        mode: 'APPLY',
        eventsCleared: 1,
      });
      await ev();
      expect(await job.cleanupWhatsAppAssistant(now, 'APPLY')).toMatchObject({ eventsCleared: 1 }); // the stored result of today
      expect(await prisma.whatsAppInboundEvent.count({ where: { contentPurgedAt: null } })).toBe(1);
      await prisma.systemSetting.deleteMany({ where: { key: 'retention.whatsapp.lastRun' } });
    });
  });

  describe('monitoring', () => {
    it('shows health, funnel and cost without any words, names or phone numbers', async () => {
      await say(ANA, 'task call the secret client');
      await say(ANA, '1');
      const monitor = await svc(
        `${M}/whatsapp-assistant-monitor.service`,
        'WhatsAppAssistantMonitorService',
      );
      const m = await monitor.overview(7);
      expect(m).toMatchObject({
        state: 'HEALTHY',
        queue: { waiting: 0, abandoned: 0 },
        drafts: { created: 1 },
        replies: { sent: 2, perCreatedItem: 2, templates: 0 },
      });
      expect(m.secondsToAnswer.p95).toEqual(expect.any(Number));
      expect(JSON.stringify(m)).not.toMatch(/secret|Ana|Fix login|9876543210/);
      await prisma.whatsAppInboundEvent.updateMany({
        data: { processStatus: 'PROCESSING', lockedAt: new Date(0) },
      });
      expect((await monitor.overview(7)).warnings).toContain('ABANDONED_WORK');
    });

    it('the admin test view hides what known people wrote', async () => {
      await say(ANA, 'task call the secret client');
      const v = await (
        await svc(`${M}/whatsapp-inbound.service`, 'WhatsAppInboundService')
      ).adminOverview();
      expect(v.events[0]).toMatchObject({ text: null, mediaId: null, redacted: true });
    });
  });

  it('load: a burst with slow AI stays inside the pool, answers everybody once, and other jobs keep running', async () => {
    const people = 30;
    const ids: string[] = [];
    const memberRole = await prisma.role.findFirstOrThrow({
      where: { key: 'MEMBER', scope: 'WORKSPACE', workspaceId: null },
    });
    for (let i = 0; i < people; i++) {
      const p = await prisma.user.create({
        data: {
          phoneNumber: `+1415556${String(1000 + i)}`,
          displayName: `Load ${i}`,
          phoneVerifiedAt: new Date(),
          status: 'ACTIVE',
        } as any,
      });
      ids.push(p.id);
      await prisma.workspaceMembership.create({
        data: { workspaceId: w.acme, userId: p.id, roleId: memberRole.id, status: 'ACTIVE' },
      });
    }
    let now = 0;
    let peak = 0;
    const impl = structured.getMockImplementation();
    structured.mockImplementation(async (o: any) => {
      peak = Math.max(peak, ++now);
      await new Promise((r) => setTimeout(r, 400));
      now--;
      return impl!(o);
    });
    const queue = await svc('integrations-hub/core/hub-jobs.service', 'HubJobsService');
    const otherJob: number[] = [];
    const t0 = Date.now();
    queue.register('TEST_OTHER', async () => void otherJob.push(Date.now() - t0));
    const post = async (i: number) => {
      const body = JSON.stringify({
        entry: [
          {
            id: WABA,
            changes: [
              {
                value: {
                  metadata: { phone_number_id: PLATFORM_ID },
                  messages: [
                    {
                      id: `wamid.load${i}`,
                      from: `1415556${1000 + i}`,
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      type: 'text',
                      text: { body: 'task load test item' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const t = Date.now();
      const r = await request(app.getHttpServer())
        .post('/api/v1/integrations/webhooks/whatsapp')
        .set('content-type', 'application/json')
        .set(
          'x-hub-signature-256',
          `sha256=${crypto.createHmac('sha256', SIGN).update(body).digest('hex')}`,
        )
        .send(body);
      expect(r.status).toBe(200);
      return Date.now() - t;
    };
    // Every message twice, as a provider does when it retries
    const hooks = (
      await Promise.all(Array.from({ length: people * 2 }, (_, i) => post(i % people)))
    ).sort((a, b) => a - b);
    await queue.enqueue({ kind: 'TEST_OTHER' });
    const health: number[] = [];
    while (
      await prisma.whatsAppInboundEvent.count({
        where: { processStatus: { in: ['RECEIVED', 'PROCESSING'] } },
      })
    ) {
      const t = Date.now();
      await request(app.getHttpServer()).get('/api/v1/health/live');
      health.push(Date.now() - t);
      await queue.tick(50);
      await new Promise((r) => setTimeout(r, 50));
      if (Date.now() - t0 > 150_000) throw new Error('did not finish');
    }
    await worker.idle();
    const lag = (
      await prisma.whatsAppInboundEvent.findMany({ select: { createdAt: true, processedAt: true } })
    )
      .map((e) => e.processedAt!.getTime() - e.createdAt.getTime())
      .sort((a, b) => a - b);
    const p = (xs: number[], q: number) => xs[Math.min(xs.length - 1, Math.floor(xs.length * q))];
    health.sort((a, b) => a - b);
    console.info(
      `LOAD people=${people} aiMs=400 pool=4 total=${Date.now() - t0}ms webhook p50/p95=${p(hooks, 0.5)}/${p(hooks, 0.95)}ms answer p50/p95/p99=${p(lag, 0.5)}/${p(lag, 0.95)}/${p(lag, 0.99)}ms otherJob=${otherJob[0]}ms http p95=${p(health, 0.95)}ms peakAI=${peak}`,
    );
    expect([sent.length, await prisma.whatsAppAssistantAction.count()]).toEqual([people, people]);
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThan(1);
    expect(otherJob[0]).toBeLessThan(p(lag, 0.99));
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });
});
