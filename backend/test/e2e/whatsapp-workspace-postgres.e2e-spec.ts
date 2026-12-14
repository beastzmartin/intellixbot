/**
 * Conversational workspace 3.0 on a REAL PostgreSQL test database: menu, buttons and lists, task questions, starting
 * and completing tasks, corrections, context and languages. AI, media and the provider are stand-ins, so this is NOT
 * live evidence. Run with TEST_DATABASE_URL pointing to a *_whatsapp_test database; it is truncated.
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

const sent: Array<{
  to: string;
  body: string;
  type: string;
  via: string;
  ids: string[];
  titles: string[];
  quotes?: string;
  raw: any;
}> = [];
/** The provider answers a button message with this status instead of sending it. */
let refuseButtons = 0;
const stub = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const j = b ? JSON.parse(b) : {};
    if (j.type === 'interactive' && refuseButtons) {
      res
        .writeHead(refuseButtons, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: { message: 'refused' } }));
      return;
    }
    const options = [
      ...(j.interactive?.action?.buttons ?? []).map((x: any) => x.reply),
      ...(j.interactive?.action?.sections ?? []).flatMap((x: any) => x.rows),
    ];
    if (j.type)
      sent.push({
        to: j.to,
        // What the person reads, header and footer included
        body:
          j.text?.body ??
          [j.interactive?.header?.text, j.interactive?.body.text].filter(Boolean).join('\n'),
        raw: j,
        type: j.type,
        via: req.url?.startsWith('/graph') ? 'WORKSPACE' : 'PLATFORM',
        ids: options.map((o) => o.id),
        titles: options.map((o) => o.title),
        quotes: j.context?.message_id,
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

(enabled ? describe : describe.skip)('WhatsApp conversational workspace (PostgreSQL)', () => {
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
  let reference = '';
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
      INTELLIX_PHONE_NUMBER_ID: PLATFORM_ID,
      INTELLIX_WEBHOOK_SIGNING_SECRET: SIGN,
      WHATSAPP_GRAPH_API_BASE: `${s}/graph`,
      INTEGRATIONS_ALLOW_PRIVATE_NETWORK: 'true',
      APP_WEB_URL: 'https://app.test',
      WHATSAPP_ASSISTANT_ENABLED: 'true',
      WHATSAPP_ASSISTANT_PLATFORM_TEXT_ENABLED: 'true',
      WHATSAPP_ASSISTANT_WORKSPACE_TEXT_ENABLED: 'true',
      WHATSAPP_ASSISTANT_DRAFTING_ENABLED: 'true',
      WHATSAPP_ASSISTANT_INTERACTIVE_ENABLED: 'true',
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
      if (o.schemaName === 'whatsapp_intent') return { data: { intent, reference }, meta };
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
    refuseButtons = 0;
    reference = '';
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
    // Session messages only, ever; and never a database id in a button
    expect(sent.every((s) => ['text', 'interactive'].includes(s.type))).toBe(true);
    expect(sent.flatMap((s) => s.ids).some((id) => /[0-9a-f]{8}-[0-9a-f]{4}/.test(id))).toBe(false);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
  });

  const tap = async (from: string, id: string, over: Parameters<typeof send>[2] = {}) => {
    const before = sent.length;
    await send(
      from,
      {
        type: 'interactive',
        interactive: { type: 'button_reply', button_reply: { id, title: 'x' } },
      },
      over,
    );
    return sent[before] ?? null;
  };
  const button = (title: RegExp, from = sent[sent.length - 1]) =>
    from.ids[from.titles.findIndex((t) => title.test(t))];
  const make = async (title: string, over: { who?: string; due?: Date; ws?: string } = {}) => {
    const { TaskUnifiedService } =
      await import('../../src/modules/tasks/services/task-unified.service');
    await (app.get(TaskUnifiedService, { strict: false }) as any).createUnifiedTasks(
      over.who ?? u.ana,
      over.ws ?? w.acme,
      {
        title,
        assigneeIds: [over.who ?? u.ana],
        ...(over.due ? { dueDate: over.due.toISOString() } : {}),
      },
    );
    return prisma.task.findFirstOrThrow({ where: { title }, include: { status: true } });
  };
  const category = async (id: string) =>
    (await prisma.task.findUniqueOrThrow({ where: { id }, include: { status: true } })).status
      .category;
  const hours = (n: number) => new Date(Date.now() + n * 3600_000);

  describe('greeting and menu', () => {
    it('greets by name with real numbers, once; a second hello is only the menu', async () => {
      await make('Late one', { due: hours(-30) });
      await make('Some day');
      await make('Not mine', { who: u.priya });
      const hi = await say(ANA, 'Hi');
      expect(hi).toMatch(
        /^Good (morning|afternoon|evening), Ana!\n\*Acme Corp\*\n2 open tasks · 0 due today · 1 overdue/,
      );
      expect(sent[0].titles).toEqual([
        'Create task',
        'My tasks',
        "Today's priorities",
        'Overdue tasks',
        'Capture idea',
        'My ideas',
        'Help and commands',
      ]);
      expect(await say(ANA, 'hello')).toMatch(/^Acme Corp\nWhat would you like/);
      // Grouped, with a header and a footer
      expect(
        sent[0].raw.interactive.action.sections.map((x: any) => [x.title, x.rows.length]),
      ).toEqual([
        ['Tasks', 4],
        ['Ideas', 2],
        ['More', 1],
      ]);
      expect(sent[0].raw.interactive.footer.text).toBe('Or just type what you need');
      expect(structured).not.toHaveBeenCalled();
    });

    it('offers only what the person may do', async () => {
      await say(TIM, 'menu');
      expect(sent[0].titles).not.toContain('Capture idea');
      await say(IVY, 'menu');
      expect(sent[1].titles).not.toContain('Create task');
    });

    it('menu, then "Create task", then the bare words: a task draft without asking what it is', async () => {
      await say(ANA, 'menu');
      expect((await tap(ANA, button(/Create task/)))!.body).toContain('What is the task?');
      expect(await say(ANA, 'fix the login bug')).toContain('Review task');
      expect([calls('whatsapp_intent'), calls('task_drafts')]).toEqual([0, 1]);
    });

    it('a number picks from the menu; "cancel" ends the question; reset withdraws drafts', async () => {
      await say(ANA, 'menu');
      expect(await say(ANA, '1')).toContain('What is the task?');
      expect(await say(ANA, 'cancel')).toContain('Cancelled');
      await say(ANA, 'task fix it');
      expect(await say(ANA, 'reset')).toContain('Open drafts were cancelled');
      expect((await action()).state).toBe('CANCELLED');
      expect(await count()).toEqual([0, 0]);
    });
  });

  describe('drafts with buttons', () => {
    it('confirms with a button; the old button and a second tap create nothing more', async () => {
      await say(ANA, 'task fix it');
      const first = sent[0];
      expect(first.titles).toEqual(['Confirm & create', 'Edit details', 'Cancel']);
      expect(first.body).not.toMatch(/Reply 1/);
      expect((await tap(ANA, button(/Edit/, first)))!.body).toContain('What should change');
      expect(await say(ANA, 'high priority and deadline tomorrow 5 pm')).toMatch(
        /Due: .*5:00 PM[\s\S]*Priority: High/,
      );
      const stale = await tap(ANA, button(/Confirm/, first));
      expect(stale!.body).toContain('is not a current draft');
      expect(await count()).toEqual([0, 0]);
      const ok = button(/Confirm/, sent[2]);
      await Promise.all([tap(ANA, ok, { drain: false }), tap(ANA, ok, { drain: false })]);
      await jobs.drain();
      expect(await count()).toEqual([1, 0]);
      // One AI call in all: the edit needed none
      expect([calls('whatsapp_intent'), calls('task_drafts')]).toEqual([0, 1]);
      expect(await tap(TIM, ok)).toMatchObject({
        body: expect.stringContaining('not a current draft'),
      });
    });

    it('corrections in plain words keep everything else, and a later AI change keeps them too', async () => {
      await say(ANA, 'task fix it');
      const p = await say(ANA, 'Make it low priority');
      expect(p).toMatch(
        /Title: Fix login bug[\s\S]*Details: Users cannot sign in[\s\S]*Priority: Low/,
      );
      expect(await say(ANA, 'assign it to Priya')).toContain('Assignee: Priya Nair');
      expect(calls('whatsapp_intent')).toBe(0);
      expect(await say(ANA, 'assign it to Rahul')).toContain('Who should do');
      expect(sent[3].titles).toEqual(['Rahul Khan', 'Rahul Sharma']);
      expect((await tap(ANA, sent[3].ids[1]))!.body).toContain('Assignee: Rahul Sharma');
      intent = 'CHANGE_DRAFT';
      await say(ANA, 'mention the new browser in the details');
      const { instruction } = await action();
      for (const words of ['Make it low priority', 'assign it to Rahul', 'new browser'])
        expect(instruction).toContain(words);
    });

    it('changes a draft by tapping only, without AI and without using up the daily limit', async () => {
      await say(ANA, 'task fix it');
      const used = async () => (await prisma.whatsAppAssistantUsage.findMany()).length;
      const before = await used();
      const list = await tap(ANA, button(/Edit/));
      expect(list!.raw.interactive.type).toBe('list');
      expect(list!.titles).toEqual([
        'Due today',
        'Due tomorrow',
        'No deadline',
        'Urgent',
        'High',
        'Medium',
        'Low',
        'Assign to me',
        'Back to draft',
      ]);
      expect((await tap(ANA, button(/Back to draft/)))!.body).toContain('Review task');
      expect((await tap(ANA, button(/Urgent/, list!)))!.body).toContain('Priority: Urgent');
      await tap(ANA, button(/Edit/));
      const p = await tap(ANA, button(/No deadline/));
      expect(p!.body).toMatch(/Due: No due date[\s\S]*Priority: Urgent/);
      expect(await used()).toBe(before);
      expect([calls('whatsapp_intent'), calls('task_drafts')]).toEqual([0, 1]);
      // The tap answered the question, so new words are new work and not a change of an old draft
      expect((await tap(ANA, button(/Confirm/)))!.titles).toEqual([
        'Create task',
        'My tasks',
        'Menu',
      ]);
      intent = 'OTHER';
      expect(await say(ANA, 'what can you do')).not.toContain('not a current draft');
    });

    it('a long draft is still answered by tapping, and shows every word', async () => {
      const long = 'Check every screen with care. '.repeat(45).trim();
      tasks = () => [
        task({
          description: long.slice(0, 690),
          checklist: Array(8)
            .fill('y'.repeat(90))
            .map((x, i) => `${i}${x}`),
        }),
      ];
      const body = await say(ANA, 'task fix it');
      expect([...body!].length).toBeGreaterThan(1024);
      expect(sent[0].raw.interactive.type).toBe('list');
      expect(sent[0].titles).toEqual(['Confirm & create', 'Edit details', 'Cancel']);
      expect((await tap(ANA, button(/Confirm/)))!.body).toContain('Task created');
      expect(await count()).toEqual([1, 0]);
    });

    it('several open drafts: tap one to see it again', async () => {
      await say(ANA, 'task fix it');
      tasks = () => [task({ title: 'Second' })];
      await say(ANA, 'task second');
      expect(await say(ANA, 'yes')).toContain('2 drafts waiting');
      expect(sent[2].titles).toEqual(['Fix login bug', 'Second']);
      const shown = await tap(ANA, sent[2].ids[1]);
      expect(shown!.body).toContain('Title: Second');
      await tap(ANA, button(/Confirm/, shown!));
      expect(await prisma.task.findMany({ select: { title: true } })).toEqual([
        { title: 'Second' },
      ]);
    });

    it('no answer is a dead end', async () => {
      await say(ANA, 'my tasks');
      expect(sent[0].titles).toEqual(['Create task', 'My tasks', 'Menu']);
      await tap(ANA, button(/Create task/));
      expect(sent[1].titles).toEqual(['Menu']);
      expect((await tap(ANA, button(/Menu/)))!.body).toContain('What would you like');
      expect((await tap(ANA, 'd:Z9Z9:ok'))!.titles).toEqual(['Create task', 'My tasks', 'Menu']);
      await say(IVY, 'help');
      expect(sent.at(-1)!.titles).not.toContain('Create task');
      await say(ANA, 'task fix it');
      await prisma.whatsAppAssistantAction.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000), state: 'EXPIRED' },
      });
      await say(ANA, 'yes');
      expect(sent.at(-1)!.titles).toEqual(['Open draft again', 'Menu']);
      expect((await tap(ANA, button(/Open draft/)))!.body).toContain('Title: Fix login bug');
    });

    it('an unknown number gets one hint with a button that opens the app', async () => {
      await say('14155559999', 'hi');
      expect(sent[0].raw.interactive).toMatchObject({
        type: 'cta_url',
        action: { parameters: { url: 'https://app.test/login' } },
      });
      expect(sent[0].raw.interactive.body.text).not.toContain('https://');
    });

    it('turns an idea into a task draft of its own; nothing is saved before its confirmation', async () => {
      await say(ANA, 'idea automated follow-ups');
      expect(sent[0].titles).toEqual(['Save idea', 'Create as task', 'Cancel']);
      expect((await tap(ANA, button(/Create as task/)))!.body).toContain('Review task');
      expect(await count()).toEqual([0, 0]);
      await tap(ANA, button(/Confirm/));
      expect(await count()).toEqual([1, 0]);
    });

    it('answering a quoted preview changes that draft, also when two are open', async () => {
      await say(ANA, 'task fix it');
      const shown = `wamid.out.${sent.length}`;
      const { code } = await action();
      tasks = () => [task({ title: 'Second' })];
      await say(ANA, 'task second');
      await send(ANA, {
        type: 'text',
        text: { body: 'high priority' },
        context: { id: shown },
      });
      expect(sent[2].body).toContain('Title: Fix login bug');
      expect(
        await prisma.whatsAppAssistantAction.count({
          where: { code, state: 'AWAITING_CONFIRMATION' },
        }),
      ).toBe(0);
    });

    it('when the provider refuses buttons, the same answer goes out once as text', async () => {
      refuseButtons = 400;
      await say(ANA, 'task fix it');
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        type: 'text',
        body: expect.stringContaining('Reply 1 to create'),
      });
      const replies: any = app.get(
        (
          await import('../../src/modules/integrations-hub/messaging/whatsapp-assistant-reply.service')
        ).WhatsAppAssistantReplyService,
        { strict: false },
      );
      // One refusal may be about that one message, so the next one is tried with buttons again
      refuseButtons = 0;
      await say(ANA, 'menu');
      expect(sent[1].type).toBe('interactive');
      refuseButtons = 400;
      for (let i = 0; i < 3; i++) await say(ANA, 'menu');
      refuseButtons = 0;
      await say(ANA, 'menu');
      expect(sent.slice(2).map((s) => s.type)).toEqual(['text', 'text', 'text', 'text']);
      replies.interactiveOffUntil.clear();
      sent.length = 1;
      // An unclear failure is never followed by a second message
      refuseButtons = 500;
      await send(ANA, { type: 'text', text: { body: 'menu' } });
      expect(sent).toHaveLength(1);
    });
  });

  describe('existing tasks', () => {
    it('lists in pages, opens one, starts it and completes it, each change after a confirmation', async () => {
      for (let i = 1; i <= 7; i++) await make(`Job ${i}`, { due: hours(24 * i) });
      await say(ANA, 'my tasks');
      expect(sent[0].titles).toEqual(['Job 1', 'Job 2', 'Job 3', 'Job 4', 'Job 5', 'Show more']);
      expect((await tap(ANA, button(/Show more/)))!.titles).toEqual(['Job 6', 'Job 7']);
      const row = await tap(ANA, sent[0].ids[1]);
      expect(row!.body).toContain('*Job 2*');
      expect(row!.titles).toEqual(['Start', 'Mark as done', 'My tasks']);
      const { id } = await prisma.task.findFirstOrThrow({ where: { title: 'Job 2' } });
      const ask = await tap(ANA, button(/Start/));
      expect(ask).toMatchObject({ titles: ['Confirm', 'Cancel'] });
      expect(await category(id)).toBe('NOT_STARTED');
      expect((await tap(ANA, button(/Confirm/)))!.body).toContain('Task started\nJob 2');
      expect(await category(id)).toBe('ACTIVE');
      await say(ANA, 'mark job 2 as done');
      expect((await tap(ANA, button(/Confirm/)))!.body).toContain('Task completed\nJob 2');
      expect(await category(id)).toBe('DONE');
      expect(structured).not.toHaveBeenCalled();
    });

    it('"complete the first task" means the list shown last, and cancel changes nothing', async () => {
      const a = await make('Alpha job', { due: hours(24) });
      await make('Beta job', { due: hours(48) });
      expect(await say(ANA, 'complete the first task')).toContain('could not find that task');
      await say(ANA, 'my tasks');
      expect(await say(ANA, 'complete the first task')).toContain('Alpha job');
      expect(await say(ANA, '2')).toContain('The task was not changed');
      expect(await category(a.id)).toBe('NOT_STARTED');
    });

    it('by key, by words, and with a question when two tasks fit', async () => {
      const one = await make('Client proposal for Zen');
      await make('Client proposal for Orbit');
      expect(await say(ANA, `${one.taskKey} done`)).toContain('Client proposal for Zen');
      await say(ANA, 'cancel');
      intent = 'COMPLETE_TASK';
      reference = 'client proposal';
      const q = await say(ANA, 'the client proposal is finished now');
      expect(q).toContain('Which task do you mean?');
      expect(sent.at(-1)!.titles).toHaveLength(2);
      await say(ANA, '1');
      expect((await action()).type).toBe('TASK_COMPLETE');
      expect(await prisma.task.count({ where: { status: { category: 'DONE' } } })).toBe(0);
      await say(ANA, 'yes');
      expect(await prisma.task.count({ where: { status: { category: 'DONE' } } })).toBe(1);
      // New work that happens to start with "complete" is still new work
      intent = 'TASK';
      expect(await say(ANA, 'complete the homepage by Friday')).toContain('Review task');
    });

    it("somebody else's task and another workspace's task look like no task at all", async () => {
      const secret = await make('Beta secret', { ws: w.beta });
      expect(await say(ANA, `details ${secret.taskKey}`)).toContain('could not find that task');
      await make('Mine');
      await say(ANA, 'my tasks');
      const stolen = await tap(TIM, sent.at(-1)!.ids[0]);
      expect(stolen!.body).toContain('expired');
      // Access lost after the question: the confirmation is refused by the task rules
      const t = await make('Shared');
      await say(ANA, `complete ${t.taskKey}`);
      const real = authz.can.getMockImplementation();
      authz.can.mockImplementation(async (id: any, perm: any, ctx: any) =>
        perm === 'task.complete' ? false : real(id, perm, ctx),
      );
      const refused = await say(ANA, '1');
      authz.can.mockImplementation(real);
      expect(refused).toContain('The task was not changed');
      expect(await category(t.id)).not.toBe('DONE');
    });

    it('a completion that needs approval is reported as sent for approval, not as done', async () => {
      const t = await make('Needs sign-off');
      await prisma.task.update({ where: { id: t.id }, data: { requiresApproval: true } });
      await say(ANA, `complete ${t.taskKey}`);
      const { ConflictException } = await import('@nestjs/common');
      const { TasksService } = await import('../../src/modules/tasks/services/tasks.service');
      const spy = jest
        .spyOn(app.get(TasksService, { strict: false }), 'completeTask')
        .mockRejectedValueOnce(new ConflictException({ code: 'APPROVAL_SUBMITTED', message: 'x' }));
      expect(await say(ANA, '1')).toContain('Sent for approval. The task has not changed yet.');
      spy.mockRestore();
      expect((await action()).state).toBe('APPROVAL_PENDING');
      expect(await category(t.id)).toBe('NOT_STARTED');
    });

    it('missing proof stops a completion and says why', async () => {
      const t = await make('Needs proof');
      await prisma.task.update({
        where: { id: t.id },
        data: { requiresCompletionProof: true, completionProofType: 'PHOTO' },
      });
      await say(ANA, `complete ${t.taskKey}`);
      expect(await say(ANA, '1')).toMatch(/The task was not changed\. .*proof/i);
      expect(await category(t.id)).toBe('NOT_STARTED');
    });

    it('is off when the workspace switched it off', async () => {
      const t = await make('Locked');
      await prisma.whatsAppAssistantSettings.update({
        where: { workspaceId: w.acme },
        data: { manageTasks: false },
      });
      expect(await say(ANA, `complete ${t.taskKey}`)).toContain('cannot start or complete tasks');
      await say(ANA, `details ${t.taskKey}`);
      expect(sent.at(-1)!.titles).toEqual(['My tasks']);
      await prisma.whatsAppAssistantSettings.update({
        where: { workspaceId: w.acme },
        data: { manageTasks: true },
      });
    });
  });

  describe('interruptions and context', () => {
    it('a list in the middle of a draft: the number means the list, the draft stays and comes back', async () => {
      await make('Listed job', { due: hours(24) });
      await say(ANA, 'task fix it');
      await say(ANA, 'my tasks');
      expect(await say(ANA, '1')).toContain('*Listed job*');
      expect((await count())[0]).toBe(1);
      expect(await say(ANA, 'continue previous task')).toContain('Title: Fix login bug');
      await say(ANA, '1');
      expect((await count())[0]).toBe(2);
    });

    it('chooses a workspace from a list and answers the waiting request there', async () => {
      pilot = [w.acme, w.beta];
      await make('Beta job', { ws: w.beta });
      await say(ANA, 'my tasks');
      expect(sent[0].titles).toEqual(['Acme Corp', 'Beta']);
      expect((await tap(ANA, sent[0].ids[1]))!.body).toContain('Your open tasks');
      expect(sent[1].titles).toEqual(['Beta job']);
      // A list keeps its workspace after a switch
      await say(ANA, 'workspace');
      await tap(ANA, sent[2].ids[0]);
      expect((await tap(ANA, sent[1].ids[0]))!.body).toContain('*Beta job*');
    });

    it('a message replayed after a crash does not ask or change anything twice', async () => {
      const t = await make('Replay me');
      const ask = await send(ANA, { type: 'text', text: { body: `complete ${t.taskKey}` } });
      await replay(ask);
      expect(await prisma.whatsAppAssistantAction.count()).toBe(1);
      const yes = await send(ANA, { type: 'text', text: { body: '1' } });
      expect(await category(t.id)).toBe('DONE');
      await replay(yes);
      expect((await action()).state).toBe('CHANGED');
    });
  });

  describe('languages and voice', () => {
    it('answers in the language of the message and remembers it', async () => {
      expect(await say(ANA, 'mere task dikhao')).toContain('koi open task nahi hai');
      expect(await say(ANA, 'menu')).toContain('Kya karna chahenge?');
      expect(await say(ANA, 'मेरे टास्क')).toContain('खुला टास्क नहीं');
      expect(await say(ANA, 'task please send the report to the client')).toContain('Review task');
    });

    it('a fixed workspace language wins', async () => {
      await prisma.whatsAppAssistantSettings.update({
        where: { workspaceId: w.acme },
        data: { language: 'hi' },
      });
      expect(await say(ANA, 'menu')).toContain('क्या करना चाहेंगे?');
      await prisma.whatsAppAssistantSettings.update({
        where: { workspaceId: w.acme },
        data: { language: 'auto' },
      });
    });

    it('a voice note can ask for tasks, complete one after a tap, and correct a draft; the answer quotes it', async () => {
      const t = await make('Voice job', { due: hours(24) });
      const speak = async (text: string) => {
        transcribe.mockResolvedValueOnce({ text });
        const id = await send(ANA, { type: 'audio', audio: { id: `m${seq}` } });
        return { id, reply: sent.at(-1)! };
      };
      const list = await speak('My tasks.');
      expect(list.reply).toMatchObject({ titles: ['Voice job'], quotes: list.id });
      expect((await speak('Complete the first task.')).reply.body).toContain('Voice job');
      // Hearing "yes" is not a confirmation
      intent = 'OTHER';
      await speak('Yes.');
      expect(await category(t.id)).toBe('NOT_STARTED');
      await say(ANA, 'cancel');
      await say(ANA, 'task fix it');
      expect((await speak('Make it high priority.')).reply.body).toContain('Priority: High');
    });

    it('lists my ideas without AI', async () => {
      await say(ANA, 'idea automated follow-ups');
      await tap(ANA, button(/Save idea/));
      structured.mockClear();
      expect(await say(ANA, 'my ideas')).toContain('• Automated customer follow-ups');
      expect(structured).not.toHaveBeenCalled();
    });
  });
});
