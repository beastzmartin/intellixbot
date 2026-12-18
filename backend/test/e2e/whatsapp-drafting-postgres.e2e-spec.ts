/**
 * WhatsApp assistant phase 3 on a REAL PostgreSQL test database: message -> draft -> confirmation -> task or idea.
 *
 * Real: the app module, the signed webhook, the worker, the workspace catalogue, entity resolution, validation,
 * permissions, TaskUnifiedService, IdeasService and every database constraint. Scripted: the model's raw answers.
 * Stand-ins (NOT live evidence): the WhatsApp provider, Redis and speech-to-text.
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

const sent: Array<{ to: string; body: string; type: string; via: string }> = [];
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

(enabled ? describe : describe.skip)('WhatsApp drafting (PostgreSQL)', () => {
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
      INTELLIX_PHONE_NUMBER_ID: PLATFORM_ID,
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

  describe('the happy path', () => {
    it('task: one preview, one confirmation, one task; two messages, one AI call, none on confirm', async () => {
      tasks = (v) => [
        task({ assignees: [key(v, 'Priya Nair')], dueDate: '2027-01-15', dueTime: '17:00' }),
      ];
      const preview = await say(ANA, 'task Priya should fix the login bug by 15 Jan 5 pm');
      expect(preview).toBe(
        [
          '*Review task*',
          'Workspace: Acme Corp',
          'Title: Fix login bug',
          'Details: Users cannot sign in.',
          'Assignee: Priya Nair',
          'Due: Fri, 15 Jan 2027, 5:00 PM (Asia/Kolkata)',
          'Priority: High',
          '',
          'Reply 1 to create, 2 to cancel.',
          `To change it: EDIT ${codeOf(preview)} and what to change.`,
          `Draft ${codeOf(preview)}, valid for 15 minutes.`,
        ].join('\n'),
      );
      expect(await count()).toEqual([0, 0]);
      const aiCalls = structured.mock.calls.length;
      const result = await say(ANA, '1');
      const t = await prisma.task.findFirstOrThrow({ include: { assignments: true } });
      expect(result).toBe(
        `*Task created*\nFix login bug (${t.taskKey})\nAssigned to: Priya Nair\nDue: Fri 15 Jan, 5:00 pm\nhttps://app.test/tasks/${t.id}`,
      );
      expect([
        t.workspaceId,
        t.createdBy,
        t.priority,
        t.dueDate?.toISOString(),
        t.assignments.map((x) => x.userId),
      ]).toEqual([w.acme, u.ana, 'HIGH', '2027-01-15T11:30:00.000Z', [u.priya]]);
      expect([
        sent.length,
        aiCalls,
        structured.mock.calls.length,
        calls('whatsapp_intent'),
      ]).toEqual([2, 1, 1, 0]);
      expect(await action()).toMatchObject({
        state: 'CREATED',
        resultType: 'TASK',
        resultId: t.id,
      });
      // The normal creation path ran: its audit records exist
      expect(
        await prisma.auditLog.count({
          where: { resourceId: t.id, action: { in: ['task.created', 'TASK_CREATED_WITH_AI'] } },
        }),
      ).toBe(2);
    });

    it('idea: saves only what was shown, private to its author', async () => {
      const preview = await say(ANA, 'idea automated customer follow-ups');
      expect(preview).toContain(
        '*Review idea*\nWorkspace: Acme Corp\nTitle: Automated customer follow-ups\nSummary: Send a scheduled follow-up',
      );
      expect(preview).toContain('Visible to: only you');
      expect(await count()).toEqual([0, 0]);
      const result = await say(ANA, 'confirm');
      const i = await prisma.workspaceIdea.findFirstOrThrow();
      expect(result).toBe(
        `*Idea saved*\nAutomated customer follow-ups\nhttps://app.test/ideas?idea=${i.id}`,
      );
      expect(i).toMatchObject({
        authorId: u.ana,
        workspaceId: w.acme,
        visibility: 'PRIVATE',
        description: 'Send a scheduled follow-up when a lead has not received a reply.',
        priority: 'MEDIUM',
        tags: null,
      });
      expect([sent.length, structured.mock.calls.length]).toEqual([2, 1]);
    });

    it('voice: one transcription, then the same path; a workspace number answers from itself', async () => {
      transcribe.mockResolvedValue({ text: 'Kal tak payment gateway test karna hai' });
      intent = 'TASK';
      tasks = () => [task({ title: 'Test payment gateway', description: '' })];
      await send(ANA, { type: 'audio', audio: { id: 'm1' } });
      expect(sent[0].body).toContain('Title: Test payment gateway');
      await say(ANA, '1');
      expect([
        transcribe.mock.calls.length,
        calls('whatsapp_intent'),
        calls('task_drafts'),
        (await count())[0],
      ]).toEqual([1, 1, 1, 1]);
      await say(ANA, 'idea second', { workspace: true });
      await say(ANA, '1', { workspace: true });
      expect([sent.map((s) => s.via), await count()]).toEqual([
        ['PLATFORM', 'PLATFORM', 'WORKSPACE', 'WORKSPACE'],
        [1, 1],
      ]);
    });

    it('with nobody named, the task goes to the sender and the preview says so', async () => {
      const p = await say(ANA, 'task call the client');
      expect(p).toContain('Assignee: You\nDue: No due date');
      await say(ANA, 'yes');
      expect((await prisma.taskAssignment.findMany()).map((a) => a.userId)).toEqual([u.ana]);
    });
  });

  describe('what the message is', () => {
    it.each([
      ['OTHER', 'what is the weather', /I can create tasks and ideas/],
      ['HELP', 'what can you do', /Intellix.Bot assistant/],
      ['LIST_TASKS', 'what is on my plate', /no open tasks/],
      ['NONSENSE', 'the website feels slow', /What is this\?/],
    ])('%s creates no draft from "%s"', async (i, text, reply) => {
      intent = i;
      expect(await say(ANA, text)).toMatch(reply);
      expect([calls('task_drafts'), calls('structured_idea')]).toEqual([0, 0]);
    });

    it('asks task or idea when unclear, then drafts; the number itself never confirms', async () => {
      intent = 'UNCLEAR';
      const q = await say(ANA, 'the website feels slow');
      expect(q).toContain('1. A task\n2. An idea');
      expect(structured).toHaveBeenCalledTimes(1);
      expect(await say(ANA, '2')).toContain('Review idea');
      expect(await count()).toEqual([0, 0]);
      await say(ANA, '1');
      expect([await count(), calls('whatsapp_intent')]).toEqual([[0, 1], 1]);
    });

    it('deterministic commands and polite noises use no AI', async () => {
      for (const t of ['hi', 'my tasks', 'cancel', 'resume', 'status', '1', 'confirm K7P4', 'help'])
        await say(ANA, t);
      expect(await say(ANA, 'thanks')).toBeNull();
      expect(structured).not.toHaveBeenCalled();
    });

    it('several tasks in one message are never created silently', async () => {
      tasks = () => [task(), task({ ref: 'T2', title: 'Write release notes' })];
      expect(await say(ANA, 'task fix login and write release notes')).toContain(
        '• Fix login bug\n• Write release notes\nPlease send them one at a time.',
      );
      expect(await prisma.whatsAppAssistantAction.count()).toBe(0);
    });

    it('people without task or idea permission are told before any AI call', async () => {
      expect(await say(IVY, 'task fix it')).toContain('You cannot create tasks in Acme Corp');
      expect(await say(TIM, 'idea demo day')).toContain('You cannot create ideas in Acme Corp');
      expect(structured).not.toHaveBeenCalled();
      await say(IVY, 'idea demo day');
      await say(IVY, '1');
      expect(await count()).toEqual([0, 1]);
    });
  });

  describe('who does it', () => {
    it('two people share the name: asks, keeps the choice, and the number is not a confirmation', async () => {
      tasks = (v) => [task({ assignees: [key(v, 'Rahul Sharma')] })];
      const q = await say(ANA, 'task ask Rahul to fix the login bug');
      expect(q).toMatch(
        /Who should do "Fix login bug"\?\n1\. Rahul (Sharma|Khan).*\n2\. Rahul (Sharma|Khan).*\n3\. Nobody/,
      );
      expect(q).not.toContain('Zed');
      const khan = (q as string).match(/1\. Rahul Khan/) ? '1' : '2';
      expect(await say(ANA, khan)).toContain('Assignee: Rahul Khan');
      expect(await count()).toEqual([0, 0]);
      await say(ANA, '1');
      expect((await prisma.taskAssignment.findMany()).map((a) => a.userId)).toEqual([u.rahulK]);
      expect(structured).toHaveBeenCalledTimes(1);
    });

    it('the full name, or a name inside the work, needs no question', async () => {
      tasks = (v) => [task({ assignees: [key(v, 'Rahul Sharma')] })];
      expect(await say(ANA, 'task Rahul Sharma should fix the login bug')).toContain(
        'Assignee: Rahul Sharma',
      );
      tasks = () => [task({ title: 'Call Rahul' })];
      expect(await say(ANA, 'task call Rahul')).toContain('Title: Call Rahul');
    });

    it('someone who may not assign others is asked, never silently given the task', async () => {
      const ctx = await creator.context({ userId: u.tim, workspaceId: w.acme });
      expect(ctx.capabilities.canAssign).toBe(false);
      tasks = (v) => [task({ assignees: [key(v, 'Priya Nair')] })];
      const q = await say(TIM, 'task Priya should fix the login bug');
      expect(q).toMatch(
        /cannot assign tasks to Priya Nair[\s\S]*1\. Assign to me\n2\. Nobody/,
      );
      expect(await count()).toEqual([0, 0]);
      expect(await say(TIM, '1')).toContain('Assignee: You');
      await say(TIM, '1');
      expect((await prisma.taskAssignment.findMany()).map((a) => a.userId)).toEqual([u.tim]);
    });

    it('invented ids from the model are dropped', async () => {
      tasks = () => [task({ assignees: ['M999', u.outsider], project: 'P42' })];
      const p = await say(ANA, 'task fix the login bug');
      expect(p).toContain('Assignee: You');
      expect(p).not.toContain('Project:');
    });
  });

  describe('confirmation', () => {
    it('cancel, then 1: nothing is created', async () => {
      await say(ANA, 'task fix it');
      expect(await say(ANA, '2')).toBe('Cancelled. Nothing was created.');
      expect(await say(ANA, '1')).toBe('Cancelled. Nothing was created.');
      expect(await count()).toEqual([0, 0]);
    });

    it('"ok" does not confirm', async () => {
      await say(ANA, 'task fix it');
      expect(await say(ANA, 'ok')).toMatch(/still waiting/);
      expect(await count()).toEqual([0, 0]);
    });

    it('an edit makes a new version: the old code and a late 1 no longer work', async () => {
      const v1 = codeOf(await say(ANA, 'task fix the login bug'));
      const p2 = await say(ANA, `edit ${v1} title Fix the login page`);
      expect(p2).toContain('Title: Fix the login page');
      const v2 = codeOf(p2);
      expect(v2).not.toBe(v1);
      expect(await say(ANA, `confirm ${v1}`)).toContain(`${v1} is not a current draft`);
      expect(await say(ANA, '1', { ago: 60 })).toContain(`reply CONFIRM ${v2}`);
      expect(await count()).toEqual([0, 0]);
      expect(structured).toHaveBeenCalledTimes(1); // title and priority changes need no AI
      await say(ANA, `confirm ${v2}`);
      expect((await prisma.task.findFirstOrThrow()).title).toBe('Fix the login page');
    });

    it('a free-form change is drafted again from the original words plus the change', async () => {
      await say(ANA, 'task fix the login bug');
      tasks = (v) => {
        expect(v.instruction).toContain('fix the login bug');
        expect(v.instruction).toContain('make it Friday');
        return [task({ dueDate: '2027-01-15' })];
      };
      intent = 'CHANGE_DRAFT';
      expect(await say(ANA, 'make it Friday')).toContain('Due: Fri, 15 Jan 2027');
      expect(await prisma.whatsAppAssistantAction.count()).toBe(1);
      await say(ANA, '1');
      expect((await count())[0]).toBe(1);
    });

    it('with two drafts open a bare 1 is not guessed', async () => {
      const a = codeOf(await say(ANA, 'task fix it'));
      const b = codeOf(await say(ANA, 'idea follow-ups'));
      const q = await say(ANA, '1');
      expect(q).toContain(`${a}: Fix login bug`);
      expect(q).toContain(`${b}: Automated customer follow-ups`);
      expect(await count()).toEqual([0, 0]);
      await say(ANA, `1 ${b}`);
      expect(await count()).toEqual([0, 1]);
      await say(ANA, '1');
      expect(await count()).toEqual([1, 1]);
    });

    it('an expired draft is not created; resume shows it again with a new code and creates nothing', async () => {
      const old = codeOf(await say(ANA, 'task fix it'));
      await prisma.whatsAppAssistantAction.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect(await say(ANA, '1')).toContain('has expired and nothing was created');
      await worker.sweep();
      expect((await action()).state).toBe('EXPIRED');
      const again = await say(ANA, 'resume');
      expect(again).toContain('Review task');
      expect(codeOf(again)).not.toBe(old);
      expect([await count(), structured.mock.calls.length]).toEqual([[0, 0], 1]);
      await say(ANA, '1');
      expect((await count())[0]).toBe(1);
    });

    it('an answer on another number, or by another person, does not count', async () => {
      const c = codeOf(await say(ANA, 'task fix it'));
      expect(await say(ANA, `confirm ${c}`, { workspace: true })).toContain(
        'is not a current draft',
      );
      expect(await say(TIM, `confirm ${c}`)).toContain('is not a current draft');
      expect(await count()).toEqual([0, 0]);
    });

    it('permission or membership lost before the answer: nothing is created', async () => {
      await say(ANA, 'task fix it');
      pilot = [w.beta];
      await say(ANA, '1');
      expect(await count()).toEqual([0, 0]);
      pilot = [w.acme];
      await say(TIM, 'task fix it');
      await prisma.workspaceMembership.updateMany({
        where: { userId: u.tim },
        data: { status: 'REMOVED' },
      });
      authz.invalidatePermissionCache(w.acme, u.tim, false);
      await say(TIM, '1');
      expect(await count()).toEqual([0, 0]);
      await prisma.workspaceMembership.updateMany({
        where: { userId: u.tim },
        data: { status: 'ACTIVE' },
      });
      authz.invalidatePermissionCache(w.acme, u.tim, false);
    });

    it('the draft stays in its workspace when the person switches to another', async () => {
      pilot = [w.acme, w.beta];
      await say(ANA, 'task fix it');
      await say(ANA, '1'); // Acme Corp
      expect((await action()).workspaceId).toBe(w.acme);
      const c = codeOf((await action()).prompt);
      await say(ANA, 'workspace');
      await say(ANA, '2');
      await say(ANA, `confirm ${c}`);
      expect((await prisma.task.findFirstOrThrow()).workspaceId).toBe(w.acme);
    });
  });

  describe('exactly once', () => {
    it('repeated and simultaneous confirmations create one task', async () => {
      await say(ANA, 'task fix it');
      const first = await say(ANA, '1');
      expect(await say(ANA, '1')).toBe(first);
      expect((await count())[0]).toBe(1);

      await say(ANA, 'idea follow-ups');
      const a = await action();
      const drafting = app.get(
        (
          await import('../../src/modules/integrations-hub/messaging/whatsapp-assistant-drafting.service')
        ).WhatsAppAssistantDraftingService,
        { strict: false },
      );
      const input = (id: string): any => ({
        eventId: id,
        channel: { kind: 'PLATFORM', receiverPhoneId: PLATFORM_ID },
        actorUserId: u.ana,
        workspaceId: w.acme,
        workspaceName: 'Acme Corp',
        capabilities: { createTask: true, createIdea: true },
        kind: 'TEXT',
        intentHint: null,
        command: 'CONFIRM',
        code: a.code,
        number: null,
        text: '',
        occurredAt: new Date().toISOString(),
      });
      await Promise.all(['e1', 'e2', 'e3', 'e4'].map((id) => drafting.handle(input(id))));
      expect((await count())[1]).toBe(1);
    });

    it('a message handled twice after a crash does not move the draft on', async () => {
      tasks = (v) => [task({ assignees: [key(v, 'Rahul Sharma')] })];
      const first = await send(ANA, {
        type: 'text',
        text: { body: 'task ask Rahul to fix the login bug' },
      });
      await replay(first);
      expect([calls('task_drafts'), await prisma.whatsAppAssistantAction.count()]).toEqual([1, 1]);
      const chosen = await send(ANA, { type: 'text', text: { body: '1' } });
      expect((await action()).state).toBe('AWAITING_CONFIRMATION');
      await replay(chosen); // the same "1" again must not be read as "create"
      expect([(await action()).state, await count()]).toEqual(['AWAITING_CONFIRMATION', [0, 0]]);
    });

    it.each(['task', 'idea'])(
      'a crash right after the %s was committed finds it instead of creating another',
      async (kind) => {
        await say(ANA, `${kind} something useful`);
        const svc = kind === 'task' ? creator : ideas;
        const real = svc.create.bind(svc);
        const spy = jest.spyOn(svc, 'create').mockImplementationOnce(async (...a: any[]) => {
          await real(...a);
          throw new Error('connection lost');
        });
        const reply = await say(ANA, '1');
        expect(reply).toContain(kind === 'task' ? 'Task created' : 'Idea saved');
        expect(spy).toHaveBeenCalledTimes(1);
        expect((await count()).reduce((x, y) => x + y)).toBe(1);
        spy.mockRestore();
      },
    );

    it('a failure before anything was written is tried again and created once', async () => {
      await say(ANA, 'task fix it');
      const spy = jest
        .spyOn(creator, 'create')
        .mockRejectedValueOnce(new Error('database unavailable'));
      const id = await send(ANA, { type: 'text', text: { body: '1' } });
      expect([(await action()).state, (await event(id)).processStatus, sent.length]).toEqual([
        'EXECUTING',
        'RECEIVED',
        1,
      ]);
      expect(await say(ANA, '1')).toContain('still being processed');
      await prisma.whatsAppInboundEvent.updateMany({
        where: { processStatus: 'RECEIVED' },
        data: { nextAttemptAt: null },
      });
      await prisma.integrationJob.updateMany({
        where: { status: 'PENDING' },
        data: { runAfter: new Date(0) },
      });
      await jobs.drain();
      expect([(await action()).state, (await count())[0]]).toEqual(['CREATED', 1]);
      spy.mockRestore();
    });

    it('an execution nobody finished is settled by looking, not by creating', async () => {
      await say(ANA, 'task fix it');
      await prisma.whatsAppAssistantAction.updateMany({ data: { state: 'EXECUTING' } });
      await prisma.$executeRaw`UPDATE whatsapp_assistant_actions SET updated_at = (now() at time zone 'utc') - interval '1 hour'`;
      await worker.sweep();
      expect([(await action()).state, await count(), sent.length]).toEqual(['FAILED', [0, 0], 1]);
    });

    it('a reply that could not be sent creates nothing twice; status gives the result', async () => {
      await say(ANA, 'task fix it');
      const off = jest.spyOn(policy, 'evaluateDispatchPolicy');
      const id = await send(ANA, { type: 'text', text: { body: '1' } }, { drain: false });
      let n = 0;
      const original = Object.getPrototypeOf(policy).evaluateDispatchPolicy.bind(policy);
      off.mockImplementation((i: any) =>
        n++ === 0
          ? original(i)
          : {
              decision: 'SUPPRESS_WINDOW',
              reasonCode: 'WINDOW_EXPIRED',
              reason: '',
              windowExpiresAt: null,
              remainingWindowMs: 0,
            },
      );
      await jobs.drain();
      expect([(await event(id)).replyStatus, (await count())[0], sent.length]).toEqual([
        'SUPPRESSED:WINDOW_EXPIRED',
        1,
        1,
      ]);
      off.mockRestore();
      expect(await say(ANA, 'status')).toContain('*Task created*\nFix login bug');
      expect((await count())[0]).toBe(1);
    });
  });

  it('reports a pending approval as pending', async () => {
    const spy = jest.spyOn(gate, 'created').mockImplementation(async (_u: any, taskId: any, tx: any) => {
      await (tx || prisma).task.update({ where: { id: taskId }, data: { approvalHold: 'CREATION' } });
      return {
        held: { id: 'r', checkpoint: 'CREATION' },
        announced: true,
        requestIds: ['r'],
      };
    });
    await say(ANA, 'task fix it');
    expect(await say(ANA, '1')).toContain('*Created, waiting for approval*\nFix login bug');
    expect((await action()).state).toBe('APPROVAL_PENDING');
    spy.mockRestore();
  });

  it('a refusal by the task rules is passed on, and nothing is created', async () => {
    await say(ANA, 'task fix it');
    const { ForbiddenException } = await import('@nestjs/common');
    const spy = jest
      .spyOn(creator, 'create')
      .mockRejectedValueOnce(
        new ForbiddenException({ code: 'PLAN_LIMIT', message: 'Your plan allows no more tasks.' }),
      );
    expect(await say(ANA, '1')).toBe('Nothing was created. Your plan allows no more tasks.');
    expect([(await action()).state, await count()]).toEqual(['FAILED', [0, 0]]);
    spy.mockRestore();
  });

  it('a task too detailed for one message is refused rather than shown in part', async () => {
    tasks = () => [
      task({
        description: 'd'.repeat(3000),
        checklist: Array.from({ length: 15 }, (_, i) => `${i} ${'step '.repeat(30)}`),
        objectives: Array.from({ length: 8 }, (_, i) => `${i} ${'goal '.repeat(30)}`),
        deliverables: Array.from({ length: 8 }, (_, i) => `${i} ${'thing '.repeat(30)}`),
      }),
    ];
    expect(await say(ANA, 'task everything')).toContain('too many details');
  });

  it('when AI is off in the workspace, says so and creates nothing', async () => {
    const { AiException } = await import('../../src/modules/ai/core/ai-errors');
    structured.mockRejectedValueOnce(new AiException('AI_DISABLED', 'off'));
    expect(await say(ANA, 'task fix it')).toContain('AI drafting is not available');
    expect(await prisma.whatsAppAssistantAction.count()).toBe(0);
  });
});
