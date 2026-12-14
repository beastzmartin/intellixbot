/**
 * WhatsApp assistant phase 2 on a REAL PostgreSQL test database, through the real app module and HTTP webhooks.
 *
 * Stand-ins (NOT live evidence): IntellixAPI and Meta Graph are a local HTTP server, Redis is an in-memory map for
 * the assistant's services, and speech-to-text is a stub. Run with TEST_DATABASE_URL pointing to a *_test database.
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
const URL_KEY = 'k'.repeat(40);
const PHONE = {
  ana: '919876543210',
  ben: '14155550101',
  eve: '447700900123',
  off: '919876543299',
  twin: '6591234567',
};

const sent: Array<{ via: 'PLATFORM' | 'WORKSPACE'; to: string; body: string; type: string }> = [];
const mediaCalls: Array<{ path: string; auth: string }> = [];
let failMedia = 0;

/** A minimal Ogg Opus file: header page plus one page whose granule position says how long it is. */
function ogg(seconds: number): Buffer {
  const page = (granule: bigint, body: Buffer) => {
    const h = Buffer.alloc(28);
    h.write('OggS', 0, 'latin1');
    h.writeBigInt64LE(granule, 6);
    return Buffer.concat([h, body]);
  };
  const head = Buffer.alloc(19);
  head.write('OpusHead', 0, 'latin1');
  head.writeUInt16LE(312, 10);
  return Buffer.concat([
    page(0n, head),
    page(BigInt(seconds * 48_000 + 312), Buffer.alloc(400, 7)),
  ]);
}

let stubUrl = '';
const stub = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const p = new URL(req.url || '/', 'http://stub').pathname;
    const auth = String(req.headers.authorization || '');
    const json = (code: number, body: unknown) =>
      res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (p.endsWith('/messages')) {
      const j = JSON.parse(b);
      const via = p.startsWith('/graph/') ? 'WORKSPACE' : 'PLATFORM';
      if (auth !== (via === 'WORKSPACE' ? 'Bearer ws-token' : 'Bearer platform-token'))
        return json(401, { error: { code: 190 } });
      sent.push({ via, to: j.to, body: j.text?.body, type: j.type });
      return json(200, { messages: [{ id: `wamid.out.${sent.length}` }] });
    }
    mediaCalls.push({ path: p, auth });
    if (failMedia > 0) {
      failMedia--;
      return json(503, {});
    }
    if (p.startsWith('/files/'))
      return res
        .writeHead(200, { 'content-type': 'audio/ogg' })
        .end(ogg(p.includes('long') ? 500 : 6));
    const id = p.split('/').pop() as string;
    if (id === 'gone') return json(404, {});
    return json(200, {
      id,
      mime_type: 'audio/ogg; codecs=opus',
      file_size: 500,
      url: `${stubUrl}/files/${id}`,
    });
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

(enabled ? describe : describe.skip)('WhatsApp inbound worker (PostgreSQL)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
  const redis = new FakeRedis();
  let app: INestApplication;
  let worker: any;
  let jobs: any;
  let policy: any;
  let sessions: any;
  let conversation: any;
  let authz: any;
  let transcribe: jest.SpyInstance;
  let ideaTranscribe: jest.SpyInstance;
  let available = true;
  let pilot: string[] = [];
  let seq = 0;
  const u: Record<string, string> = {};
  const w: Record<string, string> = {};
  let connectionId = '';

  const message = (from: string, over: Record<string, unknown> = {}) => ({
    id: `wamid.${++seq}`,
    from,
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: 'text',
    ...over,
  });
  const text = (from: string, body: string, over: Record<string, unknown> = {}) =>
    message(from, { text: { body }, ...over });
  const voice = (from: string, id: string) =>
    message(from, { type: 'audio', audio: { id, voice: true } });
  const payload = (phoneId: string, messages: object[], extra: object = {}) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: WABA,
        changes: [
          {
            field: 'messages',
            value: { metadata: { phone_number_id: phoneId }, messages, ...extra },
          },
        ],
      },
    ],
  });
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .post(`/api/v1/integrations/webhooks/whatsapp${path}`)
      .set('content-type', 'application/json')
      .set(headers)
      .send(JSON.stringify(body));
  const signed = (secret: string, body: object) => ({
    'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex')}`,
  });
  const platform = async (...messages: object[]) => {
    const body = payload(PLATFORM_ID, messages);
    const r = await post('', body, signed(SIGN, body));
    expect(r.status).toBe(200);
    await jobs.drain();
  };
  const workspace = async (...messages: object[]) => {
    const body = payload(WS_PHONE_ID, messages);
    const r = await post(`/${connectionId}`, body, signed(APP_SECRET, body));
    expect(r.status).toBe(200);
    await jobs.drain();
  };
  const last = () =>
    prisma.whatsAppInboundEvent.findFirstOrThrow({
      where: { kind: 'MESSAGE' },
      orderBy: { createdAt: 'desc' },
    });
  const byId = (wamid: string, prefix = '') =>
    prisma.whatsAppInboundEvent.findUniqueOrThrow({
      where: { providerEventId: `${prefix}msg:${wamid}` },
    });

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<
      Array<{ t: string }>
    >`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
    stubUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: URL_,
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: '1',
      DEFAULT_TEST_OTP: '',
      ADMIN_PHONE_NUMBER: '',
      INTELLIX_API_URL: stubUrl,
      INTELLIX_ACCESS_TOKEN: 'platform-token',
      INTELLIX_PHONE_NUMBER_ID: PLATFORM_ID,
      INTELLIX_WEBHOOK_SIGNING_SECRET: SIGN,
      INTELLIX_WEBHOOK_ALLOW_UNSIGNED: 'true',
      INTELLIX_WEBHOOK_URL_KEY: URL_KEY,
      WHATSAPP_GRAPH_API_BASE: `${stubUrl}/graph`,
      INTEGRATIONS_ALLOW_PRIVATE_NETWORK: 'true',
      WHATSAPP_ASSISTANT_ENABLED: 'true',
      WHATSAPP_ASSISTANT_DRAFTING_ENABLED: 'true',
      WHATSAPP_ASSISTANT_MESSAGES_PER_MINUTE: '20',
      WHATSAPP_ASSISTANT_PLATFORM_TEXT_ENABLED: 'true',
      WHATSAPP_ASSISTANT_WORKSPACE_TEXT_ENABLED: 'true',
      WHATSAPP_ASSISTANT_PLATFORM_VOICE_ENABLED: 'true',
      WHATSAPP_ASSISTANT_WORKSPACE_VOICE_ENABLED: 'true',
    });
    const load = async (p: string, n: string) =>
      app.get((await import(`../../src/modules/${p}`))[n], { strict: false });
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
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
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    const m = 'integrations-hub/messaging';
    worker = await load(`${m}/whatsapp-inbound-worker.service`, 'WhatsAppInboundWorkerService');
    policy = await load(`${m}/whatsapp-assistant-policy.service`, 'WhatsAppAssistantPolicyService');
    sessions = await load(`${m}/whatsapp-session.service`, 'WhatsAppSessionService');
    conversation = await load(
      `${m}/whatsapp-assistant-conversation.service`,
      'WhatsAppAssistantConversationService',
    );
    const replies: any = await load(
      `${m}/whatsapp-assistant-reply.service`,
      'WhatsAppAssistantReplyService',
    );
    const queue = await load('integrations-hub/core/hub-jobs.service', 'HubJobsService');
    // Conversations run in the worker's own pool; "drained" means the queue and the pool are both empty
    jobs = {
      drain: async () => {
        while ((await queue.drain()) > 0) await worker.idle();
      },
    };
    authz = await load('rbac/services/authorization.service', 'AuthorizationService');
    const core: any = await load('integrations-hub/core/hub-core.service', 'HubCoreService');
    const ai: any = await load('ai/services/ai-engine.service', 'AiEngineService');
    sessions.redis = redis;
    replies.redis = redis;
    jest.spyOn(policy, 'pilotWorkspaceIds').mockImplementation(() => pilot);
    jest.spyOn(ai, 'availability').mockImplementation(async (_a: any, f: any) => ({
      [f[0]]: { available, reason: null, code: available ? null : 'AI_NOT_IN_PLAN' },
    }));
    transcribe = jest
      .spyOn(
        (await load('tasks/ai/ai-task-creator.service', 'AiTaskCreatorService')) as any,
        'transcribe',
      )
      .mockResolvedValue({ text: 'task Call the client tomorrow at 4 pm.' } as never);
    ideaTranscribe = jest
      .spyOn((await load('ideas/ai/idea-ai.service', 'IdeaAiService')) as any, 'transcribe')
      .mockResolvedValue({ text: 'idea weekly demo day' } as never);

    const user = async (key: string, phone: string | null, over: object = {}) => {
      const row = await prisma.user.create({
        data: {
          phoneNumber: phone,
          displayName: key,
          phoneVerifiedAt: new Date(),
          status: 'ACTIVE',
          ...over,
        } as any,
      });
      u[key] = row.id;
    };
    await user('ana', `+${PHONE.ana}`);
    await user('ben', `+${PHONE.ben}`);
    await user('unverified', `+${PHONE.eve}`, { phoneVerifiedAt: null });
    await user('suspended', `+${PHONE.off}`, { status: 'SUSPENDED' });
    // Same last ten digits as Ana in another country, and a legacy duplicate spelling of one number
    await user('collision', '+19876543210');
    await user('twinA', `+${PHONE.twin}`);
    await user('twinB', PHONE.twin);
    const role = await prisma.role.findFirstOrThrow({
      where: { key: 'MEMBER', scope: 'WORKSPACE', workspaceId: null },
    });
    const space = async (key: string, name: string, members: string[]) => {
      const row = await prisma.workspace.create({
        data: {
          name,
          slug: `wa-${key}`,
          ownerId: u.collision,
          createdBy: u.collision,
          type: 'TEAM',
        },
      });
      w[key] = row.id;
      for (const x of members)
        await prisma.workspaceMembership.create({
          data: { workspaceId: row.id, userId: u[x], roleId: role.id, status: 'ACTIVE' },
        });
    };
    await space('alpha', 'Alpha', ['ana', 'ben', 'twinA', 'twinB']);
    await space('beta', 'Beta *Labs*', ['ana']);
    await space('secret', 'Not in pilot', ['ana']);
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
        workspaceId: w.alpha,
        name: 'Alpha WA',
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
    mediaCalls.length = 0;
    failMedia = 0;
    available = true;
    pilot = [w.alpha, w.beta];
    redis.store.clear();
    transcribe.mockClear();
    ideaTranscribe.mockClear();
    conversation.handler = undefined;
    await prisma.whatsAppInboundEvent.deleteMany();
    await prisma.integrationJob.deleteMany();
    await prisma.whatsAppAssistantSend.deleteMany();
    await prisma.whatsAppAssistantUsage.deleteMany();
    await prisma.notificationConsent.deleteMany();
  });

  afterEach(async () => {
    // Exit criterion of phase 2: nothing is ever created from a message
    expect([await prisma.task.count(), await prisma.workspaceIdea.count()]).toEqual([0, 0]);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
  });

  describe('who may speak for an account', () => {
    it('stores but never acts on an unsigned request, and refuses bad signatures and keys', async () => {
      const body = payload(PLATFORM_ID, [text(PHONE.ana, 'help')]);
      expect((await post('', body)).status).toBe(200);
      expect(
        (await post('', body, { 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` })).status,
      ).toBe(403);
      expect((await post('/platform/wrong', body)).status).toBe(403);
      await jobs.drain();
      await worker.processConversation({
        connectionId: null,
        phoneNumberId: PLATFORM_ID,
        fromPhone: PHONE.ana,
      });
      expect(await last()).toMatchObject({
        authenticity: 'UNSIGNED',
        processStatus: 'IGNORED',
        processNote: 'UNVERIFIED_SOURCE',
        userId: null,
      });
      expect(sent).toEqual([]);
    });

    it('two webhooks for one message: answered once, with the proven words, whichever copy is first', async () => {
      for (const handledFirst of [false, true]) {
        await prisma.whatsAppInboundEvent.deleteMany();
        sent.length = 0;
        const m = text(PHONE.ben, 'help');
        const forged = payload(PLATFORM_ID, [{ ...m, text: { body: 'STOP' } }]);
        const real = payload(PLATFORM_ID, [m]);
        expect((await post('', forged)).status).toBe(200);
        // The sweep may already have put the unproven copy aside
        if (handledFirst)
          await worker.processConversation({
            connectionId: null,
            phoneNumberId: PLATFORM_ID,
            fromPhone: PHONE.ben,
          });
        expect(sent).toEqual([]);
        for (let i = 0; i < 2; i++) await post(`/platform/${URL_KEY}`, real);
        await post('', forged);
        await jobs.drain();
        expect(sent).toHaveLength(1);
        expect(await prisma.whatsAppInboundEvent.findMany()).toMatchObject([
          {
            authenticity: 'URL_KEY',
            processStatus: 'PROCESSED',
            processNote: 'HELP',
            text: 'help',
          },
        ]);
      }
    });

    it('accepts the keyed URL, echoes the provider check there, and answers the exact sender number', async () => {
      const r = await request(app.getHttpServer()).get(
        `/api/v1/integrations/webhooks/whatsapp/platform/${URL_KEY}?echo=true&challange=HUSC5B`,
      );
      expect([r.status, r.text]).toEqual([200, 'HUSC5B']);
      expect(
        (await post(`/platform/${URL_KEY}`, payload(PLATFORM_ID, [text(PHONE.ben, 'Hello!')])))
          .status,
      ).toBe(200);
      await jobs.drain();
      expect(await last()).toMatchObject({
        authenticity: 'URL_KEY',
        processStatus: 'PROCESSED',
        userId: u.ben,
        workspaceId: w.alpha,
        replyStatus: 'ACCEPTED',
      });
      expect(sent).toEqual([
        { via: 'PLATFORM', to: PHONE.ben, type: 'text', body: expect.stringContaining('Alpha') },
      ]);
    });

    it.each([
      ['unknown', '33612345678', 'UNKNOWN_SENDER'],
      ['unverified', PHONE.eve, 'PHONE_NOT_VERIFIED'],
      ['suspended', PHONE.off, 'ACCOUNT_INACTIVE'],
      ['ambiguous', PHONE.twin, 'AMBIGUOUS_SENDER'],
      // Ends in Ana's ten digits, but is a different person's number
      ['same last ten digits', '449876543210', 'UNKNOWN_SENDER'],
    ])(
      'ignores a sender that is %s, with one general hint and no media or AI',
      async (_n, phone, note) => {
        await platform(voice(phone, 'm1'), text(phone, 'help'));
        const rows = await prisma.whatsAppInboundEvent.findMany();
        expect(rows.map((r) => [r.processStatus, r.processNote, r.userId])).toEqual([
          ['IGNORED', note, null],
          ['IGNORED', note, null],
        ]);
        // One general hint a day, the same for every reason, so nobody learns whether an account exists
        expect(sent.map((s) => s.body)).toEqual([
          expect.stringMatching(/^I cannot link this WhatsApp number[\s\S]*\/login$/),
        ]);
        expect([mediaCalls.length, transcribe.mock.calls.length]).toEqual([0, 0]);
      },
    );

    it('ignores another receiving number, old messages and messages from the future', async () => {
      const other = payload('999', [text(PHONE.ana, 'help')]);
      await post('', other, signed(SIGN, other));
      await jobs.drain();
      expect((await last()).processNote).toBe('UNKNOWN_RECEIVER');
      const at = (s: number) => ({ timestamp: String(Math.floor(Date.now() / 1000) + s) });
      await platform(text(PHONE.ana, 'help', at(-7200)));
      expect((await last()).processNote).toBe('STALE');
      await platform(text(PHONE.ana, 'help', at(3600)));
      expect((await last()).processNote).toBe('INVALID_TIMESTAMP');
      expect(sent).toEqual([]);
    });

    it('limits how fast one person can send', async () => {
      await platform(...Array.from({ length: 23 }, () => text(PHONE.ben, 'task a')));
      const limited = await prisma.whatsAppInboundEvent.count({
        where: { processNote: 'RATE_LIMITED' },
      });
      expect([limited, sent.length]).toEqual([3, 20]);
    });
  });

  describe('workspace choice on the platform number', () => {
    it('asks once, keeps every waiting message, and processes them in the chosen workspace', async () => {
      const first = text(PHONE.ana, 'task Pay rent');
      const second = text(PHONE.ana, 'idea Demo day');
      const seen: any[] = [];
      conversation.handler = {
        handle: async (i: any) => {
          seen.push(i);
          return { purpose: 'DRAFT_PREVIEW', text: `Draft: ${i.text}` };
        },
      };
      await platform(first, second);
      expect(sent.map((s) => s.body)).toEqual([
        'Which workspace is this for?\n1. Alpha\n2. Beta Labs\nReply with the number within 10 minutes.',
      ]);
      expect(sent[0].body).not.toContain('Not in pilot');
      await platform(text(PHONE.ana, '2'));
      expect(
        seen.map((i) => [i.eventId, i.workspaceId, i.intentHint, i.text, i.kind, i.actorUserId]),
      ).toEqual([
        [(await byId(first.id)).id, w.beta, 'TASK', 'Pay rent', 'TEXT', u.ana],
        [(await byId(second.id)).id, w.beta, 'IDEA', 'Demo day', 'TEXT', u.ana],
      ]);
      expect(sent.slice(1).map((s) => s.body)).toEqual(['Draft: Pay rent', 'Draft: Demo day']);
      // Remembered for the next message
      await platform(text(PHONE.ana, 'task Third'));
      expect(seen[2]).toMatchObject({ workspaceId: w.beta, text: 'Third' });
      expect([...redis.store.keys()].some((k) => k.includes(PHONE.ana))).toBe(false);
    });

    it('rejects numbers out of range, late numbers, expired choices and a workspace lost since the question', async () => {
      await platform(text(PHONE.ana, 'task Pay rent'));
      await platform(text(PHONE.ana, '7'));
      expect(sent[1].body).toBe('Please reply with a number from 1 to 2.');
      await platform(
        text(PHONE.ana, '2', { timestamp: String(Math.floor(Date.now() / 1000) - 60) }),
      );
      expect((await last()).processNote).toBe('STALE_SELECTION');
      pilot = [w.alpha];
      await platform(text(PHONE.ana, '2'));
      expect(await last()).toMatchObject({ processNote: 'SELECTION_NOT_ELIGIBLE' });
      pilot = [w.alpha, w.beta];
      redis.store.clear();
      await platform(text(PHONE.ana, '1'));
      expect((await last()).processNote).toBe('NOTHING_WAITING');
    });

    it('a tapped option must belong to the open question', async () => {
      await platform(text(PHONE.ana, 'task Pay rent'));
      const s = await sessions.selection({ kind: 'PLATFORM', receiverPhoneId: PLATFORM_ID }, u.ana);
      const tap = (id: string) =>
        message(PHONE.ana, {
          type: 'interactive',
          interactive: { type: 'list_reply', list_reply: { id, title: 'Alpha' } },
        });
      await platform(tap('ws:forged:1'));
      expect((await last()).processNote).toBe('SELECTION_EXPIRED');
      await platform(tap(`ws:${s.selectionId}:1`));
      expect(await last()).toMatchObject({
        workspaceId: w.alpha,
        processNote: 'DRAFTING_NOT_ENABLED',
      });
    });

    it('re-checks membership on every message and names no workspace to someone without one', async () => {
      await prisma.workspaceMembership.updateMany({
        where: { userId: u.ben },
        data: { status: 'REMOVED' },
      });
      authz.invalidatePermissionCache(w.alpha, u.ben, false);
      await platform(text(PHONE.ben, 'thanks'));
      expect(sent).toEqual([]);
      await platform(text(PHONE.ben, 'help'));
      expect(sent[0].body).toMatch(/not available for your account/);
      expect(sent[0].body).not.toMatch(/Alpha|Beta/);
      await prisma.workspaceMembership.updateMany({
        where: { userId: u.ben },
        data: { status: 'ACTIVE' },
      });
      authz.invalidatePermissionCache(w.alpha, u.ben, false);
    });
  });

  describe('workspace-owned number', () => {
    it('is pinned to its workspace, uses its own token, and keeps a separate session', async () => {
      await platform(text(PHONE.ana, 'task A'));
      await workspace(text(PHONE.ana, 'workspace'));
      expect(await last()).toMatchObject({
        connectionId,
        workspaceId: w.alpha,
        processNote: 'WORKSPACE_PINNED',
      });
      await workspace(text(PHONE.ana, '2'));
      expect((await last()).workspaceId).toBe(w.alpha);
      expect(sent.map((s) => s.via)).toEqual(['PLATFORM', 'WORKSPACE', 'WORKSPACE']);
      expect(
        (await sessions.selection({ kind: 'PLATFORM', receiverPhoneId: PLATFORM_ID }, u.ana))
          .pendingEventIds,
      ).toHaveLength(1);
    });

    it("stores nothing when the assistant is off for it, and forgets customers' words when it is on", async () => {
      pilot = [w.beta];
      await workspace(text('33612345678', 'my order number is 42'));
      expect(await prisma.whatsAppInboundEvent.count()).toBe(0);
      pilot = [w.alpha];
      await workspace(text('33612345678', 'my order number is 42'));
      expect(await last()).toMatchObject({ processNote: 'UNKNOWN_SENDER', text: null });
      expect(sent).toEqual([]);
    });

    it('ignores another number or business account in its webhook, and refuses a wrong signature', async () => {
      const other = payload('555', [text(PHONE.ana, 'help')]);
      await post(`/${connectionId}`, other, signed(APP_SECRET, other));
      const waba = payload(WS_PHONE_ID, [text(PHONE.ana, 'help')]);
      (waba.entry[0] as any).id = '1';
      await post(`/${connectionId}`, waba, signed(APP_SECRET, waba));
      const good = payload(WS_PHONE_ID, [text(PHONE.ana, 'help')]);
      expect((await post(`/${connectionId}`, good, signed(SIGN, good))).status).toBe(403);
      expect(await prisma.whatsAppInboundEvent.count()).toBe(0);
    });

    it('still applies STOP exactly as before and then stays silent', async () => {
      await workspace(text(PHONE.ana, 'STOP'));
      expect(
        await prisma.notificationConsent.findFirst({ where: { userId: u.ana } }),
      ).toMatchObject({ scopeKey: w.alpha, status: 'OPTED_OUT' });
      await workspace(text(PHONE.ana, 'help'));
      expect((await last()).processNote).toBe('OPTED_OUT');
      expect(sent).toEqual([]);
    });
  });

  it('STOP and START work on the platform number', async () => {
    await platform(text(PHONE.ana, 'Stop'));
    await platform(text(PHONE.ana, 'task A'));
    expect([sent.length, (await last()).processNote]).toEqual([0, 'OPTED_OUT']);
    await platform(text(PHONE.ana, 'START'));
    expect(await prisma.notificationConsent.findFirst({ where: { userId: u.ana } })).toMatchObject({
      scopeKey: 'GLOBAL',
      status: 'OPTED_IN',
    });
    expect(sent.map((s) => s.body)).toEqual([expect.stringContaining('on again')]);
  });

  describe('voice notes', () => {
    it('gives the same input as text, from the platform and from a workspace number, each with its own token', async () => {
      const seen: any[] = [];
      conversation.handler = {
        handle: async (i: any) => {
          seen.push(i);
          return null;
        },
      };
      await platform(
        voice(PHONE.ben, 'mp'),
        text(PHONE.ben, 'task Call the client tomorrow at 4 pm.'),
      );
      await workspace(voice(PHONE.ben, 'mw'));
      expect(seen.map((i) => [i.kind, i.intentHint, i.text, i.workspaceId])).toEqual([
        ['VOICE', 'TASK', 'Call the client tomorrow at 4 pm.', w.alpha],
        ['TEXT', 'TASK', 'Call the client tomorrow at 4 pm.', w.alpha],
        ['VOICE', 'TASK', 'Call the client tomorrow at 4 pm.', w.alpha],
      ]);
      expect(mediaCalls.map((c) => [c.path, c.auth])).toEqual([
        ['/v19.0/mp', 'Bearer platform-token'],
        ['/files/mp', 'Bearer platform-token'],
        ['/graph/v21.0/mw', 'Bearer ws-token'],
        ['/files/mw', 'Bearer ws-token'],
      ]);
    });

    it('waits for the workspace before downloading anything', async () => {
      await platform(voice(PHONE.ana, 'm1'));
      expect(mediaCalls).toEqual([]);
      await platform(text(PHONE.ana, '1'));
      expect(transcribe.mock.calls[0][0]).toEqual({ userId: u.ana, workspaceId: w.alpha });
    });

    it('downloads nothing when the plan or role has no voice AI, or the note is expired or too long', async () => {
      available = false;
      await platform(voice(PHONE.ben, 'm1'));
      expect([mediaCalls.length, (await last()).processNote]).toEqual([0, 'VOICE_AI_NOT_IN_PLAN']);
      available = true;
      await platform(voice(PHONE.ben, 'gone'));
      expect((await last()).processNote).toBe('VOICE_EXPIRED:LOOKUP_404');
      await platform(voice(PHONE.ben, 'long'));
      expect((await last()).processNote).toBe('VOICE_TOO_LONG:SECONDS_500');
      expect(transcribe).not.toHaveBeenCalled();
      transcribe.mockResolvedValueOnce({ text: ' … ' } as never);
      await platform(voice(PHONE.ben, 'quiet'));
      expect((await last()).processNote).toBe('VOICE_EMPTY');
    });

    it('a misheard "stop" or "yes" is content, not a command', async () => {
      transcribe.mockResolvedValueOnce({ text: 'Stop.' } as never);
      await platform(voice(PHONE.ben, 'm1'));
      expect((await last()).processNote).toBe('DRAFTING_NOT_ENABLED');
      expect(await prisma.notificationConsent.count()).toBe(0);
    });

    it('retries a temporary failure, and pays for one transcription even if a later step fails or the event repeats', async () => {
      failMedia = 1;
      const note = voice(PHONE.ben, 'm1');
      await platform(note);
      expect(await byId(note.id)).toMatchObject({
        processStatus: 'RECEIVED',
        processNote: 'RETRY:MEDIA_LOOKUP_503',
        attempts: 1,
      });
      const due = async () => {
        await prisma.whatsAppInboundEvent.updateMany({
          where: { processStatus: 'RECEIVED' },
          data: { nextAttemptAt: new Date(0) },
        });
        await prisma.integrationJob.updateMany({
          where: { status: 'PENDING' },
          data: { runAfter: new Date(0) },
        });
        await jobs.drain();
      };
      let calls = 0;
      conversation.handler = {
        handle: async () => {
          if (++calls === 1) throw new Error('database hiccup');
          return { purpose: 'STATUS', text: 'ok' };
        },
      };
      await due();
      await due();
      await platform(note);
      expect(await byId(note.id)).toMatchObject({ processStatus: 'PROCESSED', attempts: 3 });
      expect([calls, transcribe.mock.calls.length, sent.length]).toEqual([2, 1, 1]);
    });
  });

  describe('durability', () => {
    it('handles a duplicated batch once and keeps receipts away from the assistant', async () => {
      const body = payload(PLATFORM_ID, [text(PHONE.ben, 'help')], {
        statuses: [
          { id: 'wamid.out', status: 'read', recipient_id: PHONE.ben, timestamp: '1700000000' },
        ],
      });
      await Promise.all([post('', body, signed(SIGN, body)), post('', body, signed(SIGN, body))]);
      await jobs.drain();
      expect(sent).toHaveLength(1);
      expect(
        await prisma.whatsAppInboundEvent.findFirst({ where: { kind: 'STATUS' } }),
      ).toMatchObject({ processStatus: 'PROCESSED', processNote: 'STATUS_RECEIPT' });
    });

    it('lets only one worker into a conversation and keeps its order', async () => {
      const order: string[] = [];
      let open = 0;
      let overlap = 0;
      conversation.handler = {
        handle: async (i: any) => {
          if (i.actorUserId === u.ben) {
            open++;
            overlap = Math.max(overlap, open);
            await new Promise((r) => setTimeout(r, 60));
            open--;
          }
          order.push(i.text);
          return null;
        },
      };
      const body = payload(
        PLATFORM_ID,
        [text(PHONE.ben, 'one'), text(PHONE.ben, 'two'), text(PHONE.ben, 'three')]
          .map((x, i) => ({ ...x, timestamp: String(Math.floor(Date.now() / 1000) - 10 + i) }))
          .reverse(),
      );
      await post('', body, signed(SIGN, body));
      const key = { connectionId: null, phoneNumberId: PLATFORM_ID, fromPhone: PHONE.ben };
      const runs = await Promise.all([
        worker.processConversation(key),
        worker.processConversation(key),
        worker.processConversation(key),
      ]);
      expect([overlap, order]).toEqual([1, ['one', 'two', 'three']]);
      expect(runs.filter((r: any) => r.busy).length).toBe(2);
    });

    it('the sweep recovers lost jobs, abandoned claims and unsent replies, and closes old messages', async () => {
      const body = payload(PLATFORM_ID, [text(PHONE.ben, 'help')]);
      await post('', body, signed(SIGN, body));
      await prisma.integrationJob.deleteMany();
      const old = new Date(Date.now() - 10 * 60_000);
      await prisma.whatsAppInboundEvent.updateMany({
        data: {
          processStatus: 'PROCESSING',
          lockedBy: 'dead',
          lockedAt: old,
          attempts: 1,
          createdAt: old,
        },
      });
      expect(await worker.sweep()).toMatchObject({ queued: 1 });
      await jobs.drain();
      expect(sent).toHaveLength(1);
      // Same saved reply again: the provider is not called a second time
      await prisma.whatsAppInboundEvent.updateMany({
        data: { replyStatus: 'PENDING', processedAt: old },
      });
      expect(await worker.sweep()).toMatchObject({ replies: 1 });
      expect([sent.length, (await last()).replyStatus]).toEqual([
        1,
        'DUPLICATE_SUPPRESSED:DUPLICATE_LOGICAL_REPLY',
      ]);
      await prisma.whatsAppInboundEvent.updateMany({
        data: { processStatus: 'RECEIVED', createdAt: new Date(Date.now() - 2 * 3600_000) },
      });
      expect(await worker.sweep()).toMatchObject({ expired: 1, queued: 0 });
    });

    it('does nothing at all while the assistant is off', async () => {
      const flags = jest.spyOn(policy, 'getFlags').mockReturnValue({ enabled: false } as never);
      await platform(text(PHONE.ben, 'help'));
      expect([
        (await last()).processStatus,
        await prisma.integrationJob.count(),
        sent.length,
      ]).toEqual(['RECEIVED', 0, 0]);
      await worker.sweep();
      expect((await last()).processStatus).toBe('RECEIVED');
      flags.mockRestore();
    });
  });

  it('lists my open tasks through the task service', async () => {
    await platform(text(PHONE.ben, 'my tasks'));
    expect(sent.map((s) => s.body)).toEqual(['You have no open tasks in Alpha.']);

    const { TaskUnifiedService } =
      await import('../../src/modules/tasks/services/task-unified.service');
    const unified: any = app.get(TaskUnifiedService, { strict: false });
    for (const [title, dueDate] of [
      ['Later', '2027-03-02T10:00:00.000Z'],
      ['Sooner *now*', '2027-03-01T10:00:00.000Z'],
    ]) {
      await unified.createUnifiedTasks(u.ben, w.alpha, { title, dueDate, assigneeIds: [u.ben] });
    }
    await platform(text(PHONE.ben, 'my tasks'));
    expect(sent[1].body).toBe(
      '*Your open tasks*\nAlpha\n1. Sooner now (due 1 Mar)\n2. Later (due 2 Mar)\nReply with a number for details.',
    );
    await prisma.task.deleteMany();
  });
});
