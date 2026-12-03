/**
 * Intellix AI Engine over HTTP on a REAL PostgreSQL test database (never the development one).
 *
 * OpenRouter is replaced by a local HTTP stand-in that speaks its documented protocol: /chat/completions,
 * /audio/transcriptions, /models, /audio/transcriptions/models, /generation and /key. Real OpenRouter keys,
 * models and prices are NOT exercised here.
 */
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as path from 'path';

function testUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const m = fs
    .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
    .match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_ai_test');
}
const URL_ = testUrl();
if (!/_test(\?|$)/.test(URL_)) throw new Error('Refusing to run against a non-test database.');

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as express from 'express';
import * as request from 'supertest';
import { pcmWav } from '../fixtures/audio';

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const REASON = 'Automated test reason';
const PLATFORM_KEY = 'sk-or-v1-platform-key-1234';
const BETA_KEY = 'sk-or-v1-beta-workspace-5678';

// ---- stand-in for OpenRouter and the platform WhatsApp provider ---------------------------------------------
const platformSent: Array<{ to: string; template: string; text: string }> = [];
type OrCall = { path: string; auth: string; body: any };
const or = {
  calls: [] as OrCall[],
  fail: new Map<string, number[]>(),
  replies: [] as Array<(body: any) => string>,
  omitCost: false,
  delayMs: 0,
  dropModel: null as string | null,
  gen: 0,
};
const chatCalls = () => or.calls.filter((c) => c.path === '/chat/completions');
const TEXT_MODELS = [
  {
    id: 'openai/gpt-oss-20b',
    name: 'OpenAI: gpt-oss-20b',
    context_length: 131072,
    pricing: { prompt: '0.00000017', completion: '0.00000036' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'response_format', 'structured_outputs', 'temperature'],
    top_provider: { max_completion_tokens: 32768 },
  },
  {
    id: 'google/gemini-2.5-flash-lite',
    name: 'Google: Gemini 2.5 Flash Lite',
    context_length: 1048576,
    pricing: { prompt: '0.0000001', completion: '0.0000004', audio: '0.0000003' },
    architecture: { input_modalities: ['text', 'image', 'audio'], output_modalities: ['text'] },
    supported_parameters: ['response_format', 'structured_outputs'],
  },
  {
    id: 'openai/gpt-4.1-nano',
    name: 'OpenAI: GPT-4.1 Nano',
    context_length: 1047576,
    pricing: { prompt: '0.0000001', completion: '0.0000004' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['max_completion_tokens', 'response_format', 'structured_outputs'],
  },
  {
    id: 'meta-llama/llama-3.1-8b-instruct',
    name: 'Llama 3.1 8B',
    context_length: 131072,
    pricing: { prompt: '0.00000002', completion: '0.00000003' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['temperature'],
  },
  {
    id: 'openai/gpt-image-1',
    name: 'Image model',
    pricing: { prompt: '0.00001' },
    architecture: { input_modalities: ['text'], output_modalities: ['image'] },
    supported_parameters: [],
  },
];
const STT_MODELS = [
  {
    id: 'openai/whisper-large-v3-turbo',
    name: 'Whisper Large V3 Turbo',
    pricing: { prompt: '0.00000333', completion: '0' },
    architecture: { input_modalities: ['audio'], output_modalities: ['text'] },
  },
  {
    id: 'openai/whisper-large-v3',
    name: 'Whisper Large V3',
    pricing: { prompt: '0.0000075', completion: '0' },
    architecture: { input_modalities: ['audio'], output_modalities: ['text'] },
  },
];
const VALID_KEYS = new Set([PLATFORM_KEY, BETA_KEY]);

function defaultReply(body: any): string {
  const name = body.response_format?.json_schema?.name;
  if (name === 'summary')
    return JSON.stringify({
      summary: 'The team agreed to ship on Friday.',
      keyPoints: ['Ship Friday', 'Ana owns QA'],
    });
  if (name === 'translation')
    return JSON.stringify({
      translation: 'Friday tak report bhej dena',
      sourceLanguage: 'English',
    });
  if (body.response_format)
    return JSON.stringify({ title: 'Call the client', dueDate: '2026-12-05', priority: 'HIGH' });
  return `Answer from ${body.model}`;
}

const stub = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const u = new URL(req.url || '/', 'http://stub');
    const send = (code: number, body: unknown, headers: Record<string, string> = {}) =>
      res
        .writeHead(code, { 'content-type': 'application/json', ...headers })
        .end(JSON.stringify(body));
    if (u.pathname.startsWith('/or/')) {
      const p = u.pathname.slice(3);
      const auth = String(req.headers.authorization || '').replace(/^Bearer /, '');
      const body = b ? JSON.parse(b) : null;
      or.calls.push({ path: p, auth, body });
      if (p === '/models')
        return send(200, { data: TEXT_MODELS.filter((m) => m.id !== or.dropModel) });
      if (p === '/audio/transcriptions/models') return send(200, { data: STT_MODELS });
      if (!VALID_KEYS.has(auth))
        return send(401, { error: { code: 401, message: 'No auth credentials found' } });
      if (p === '/key')
        return send(200, {
          data: {
            label: 'sk-or-v1-pla...234',
            limit: 25,
            usage: 1.25,
            limit_remaining: 23.75,
            is_free_tier: false,
          },
        });
      if (p === '/generation')
        return send(200, {
          data: {
            id: u.searchParams.get('id'),
            total_cost: 0.000555,
            provider_name: 'Groq',
            latency: 210,
          },
        });
      const failing = or.fail.get(body?.model);
      if (failing?.length) {
        const status = failing.shift()!;
        return send(status, { error: { code: status, message: `stub failure ${status}` } });
      }
      const respond = () => {
        if (p === '/chat/completions') {
          const content = (or.replies.shift() || defaultReply)(body);
          const usage: any = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
          if (!or.omitCost) usage.cost = 0.00002;
          return send(200, {
            id: `gen-${++or.gen}`,
            model: body.model,
            provider: 'StubProvider',
            choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }],
            usage,
          });
        }
        if (p === '/audio/transcriptions') {
          return send(
            200,
            {
              text: ' kal client ko call karna hai ',
              language: 'hindi',
              duration: 2,
              usage: { seconds: 2, cost: 0.0000067, input_tokens: 0, output_tokens: 9 },
            },
            { 'x-generation-id': `gen-a${++or.gen}` },
          );
        }
        return send(404, { error: { code: 404, message: 'unknown' } });
      };
      if (or.delayMs) return void setTimeout(respond, or.delayMs);
      return respond();
    }
    // Platform WhatsApp provider (OTP) and the legacy email API
    const j = b ? JSON.parse(b) : {};
    if (j.messaging_product) {
      platformSent.push({
        to: `+${j.to}`,
        template: j.template?.name,
        text: (j.template?.components || [])
          .flatMap((c: any) => (c.parameters || []).map((x: any) => x.text))
          .join(' | '),
      });
    }
    return send(200, { id: 'm', messages: [{ id: 'platform-msg' }] });
  });
});

jest.setTimeout(120_000);

describe('Intellix AI Engine (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let authz: any;
  let totpAt: (s: string, step: number) => string;

  const raw = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    p: string,
    token?: string,
    body?: object,
  ) => {
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    p: string,
    token?: string,
    body?: object,
  ) => {
    limiter.memoryStore.clear();
    return raw(method, p, token, body);
  };
  const ok = async (r: any) => {
    const res = await r;
    if (![200, 201].includes(res.status))
      throw new Error(
        `${res.req.method} ${res.req.path} -> ${res.status} ${JSON.stringify(res.body)}`,
      );
    return res.body.data;
  };
  const err = async (r: any) => {
    const res = await r;
    return [res.status, res.body.error?.code];
  };
  const code = (to: string) => {
    const m = [...platformSent]
      .reverse()
      .find(
        (s) => s.to === to && /\b\d{6}\b/.test(s.text) && s.template === 'authentication_template',
      );
    if (!m) throw new Error(`no code for ${to}`);
    return (m.text.match(/\b\d{6}\b/) as RegExpMatchArray)[0];
  };
  const login = async (phone: string) => {
    const c = await ok(call('post', '/auth/send-otp', undefined, { phoneNumber: phone }));
    const s = await ok(
      call('post', '/auth/verify-otp', undefined, { challengeId: c.challengeId, otp: code(phone) }),
    );
    return { token: s.tokens.accessToken as string, userId: s.user.id as string };
  };
  const customer = async (phone: string, name: string, workspaceName?: string) => {
    const s = await login(phone);
    await ok(
      call('post', '/users/me/onboarding', s.token, {
        displayName: name,
        ...(workspaceName
          ? { workspaceName, workspaceType: 'BUSINESS' }
          : { skipWorkspaceCreation: true }),
      }),
    );
    const ctx = await ok(call('get', '/me/context', s.token));
    return { ...s, ws: ctx.workspaces.find((w: any) => w.type !== 'PERSONAL')?.id as string };
  };
  const addMember = async (workspaceId: string, userId: string, roleKey = 'MEMBER') => {
    const role = await prisma.role.findFirstOrThrow({
      where: { key: roleKey, scope: 'WORKSPACE', workspaceId: null },
    });
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId, roleId: role.id, status: 'ACTIVE', memberType: 'EMPLOYEE' },
    });
    authz.invalidatePermissionCache(workspaceId, userId, false);
  };
  const ai = (ws: string) => `/workspaces/${ws}/ai`;
  /** Workspace AI configuration is set by platform administrators. */
  const WS = (ws: string) => `/platform/ai/control/workspaces/${ws}`;
  const lastRequest = (where: object = {}) =>
    prisma.aiRequest.findFirstOrThrow({ where, orderBy: { createdAt: 'desc' } });
  const platformSettings = (patch: object) =>
    ok(call('put', '/platform/ai/settings', owner.token, { ...patch, reason: REASON }));

  let owner: any; // platform owner
  let a: any; // owner of Alpha
  let b: any; // owner of Beta
  let member: any; // member of Alpha
  let viewer: any; // viewer of Alpha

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
      INTELLIX_API_URL: s,
      INTELLIX_ACCESS_TOKEN: 'x',
      EMAIL_API_URL: s,
      EMAIL_API_KEY: 'x',
      DEFAULT_TEST_OTP: '',
      ADMIN_PHONE_NUMBER: '',
      OTP_RESEND_SECONDS: '10',
      PLATFORM_ADMIN_ALLOWED_IPS: '',
      PLATFORM_ADMIN_MFA_OPTIONAL: 'false',
      OPENROUTER_API_BASE: `${s}/or`,
      OPENROUTER_API_KEY: '',
      AI_BACKGROUND_JOBS: 'false',
      APP_WEB_URL: 'http://web.test',
      CORS_ALLOWED_ORIGINS: 'http://web.test',
    });
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } =
      await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } =
      await import('../../src/modules/auth/services/rate-limiter.service');
    const { AuthorizationService } =
      await import('../../src/modules/rbac/services/authorization.service');
    ({ totpAt } = await import('../../src/modules/auth/services/mfa.service'));
    const q = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({
        log: q,
        error: process.env.E2E_LOG ? console.error : q,
        warn: process.env.E2E_LOG ? console.warn : q,
      })
      .compile();
    app = mod.createNestApplication({ bodyParser: false });
    app.use(express.json({ limit: '50mb' }));
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    limiter = app.get(RateLimiterService);
    authz = app.get(AuthorizationService);

    const admin = async (phone: string, name: string) => {
      const c = await customer(phone, name);
      const setup = await ok(call('post', '/account/mfa/totp', c.token));
      await ok(
        call('post', '/account/mfa/totp/confirm', c.token, {
          code: totpAt(setup.secret, Math.floor(Date.now() / 30000)),
        }),
      );
      const r = await prisma.platformRole.findUniqueOrThrow({ where: { key: 'PLATFORM_OWNER' } });
      await prisma.platformAdmin.create({
        data: { userId: c.userId, roleId: r.id, isPrimaryOwner: true },
      });
      await prisma.session.updateMany({
        where: { userId: c.userId },
        data: { lastAuthenticatedAt: new Date(Date.now() + 3600e3) },
      });
      return c;
    };
    owner = await admin('+14155591001', 'Pat Platform');
    a = await customer('+14155591010', 'Ana Alpha', 'Alpha Co');
    b = await customer('+14155591020', 'Ben Beta', 'Beta Co');
    member = await customer('+14155591011', 'Mo Member');
    viewer = await customer('+14155591012', 'Vi Viewer');
    await addMember(a.ws, member.userId);
    await addMember(a.ws, viewer.userId, 'VIEWER');
    await prisma.session.updateMany({
      where: { userId: b.userId },
      data: { lastAuthenticatedAt: new Date(Date.now() + 3600e3) },
    });
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
  });

  describe('setup and credentials', () => {
    it('refuses AI before an OpenRouter key exists, and records the refusal', async () => {
      expect(
        await err(
          call('post', `${ai(a.ws)}/generate`, a.token, { instruction: 'Write a welcome note' }),
        ),
      ).toEqual([503, 'AI_NOT_CONFIGURED']);
      const row = await lastRequest({ workspaceId: a.ws });
      expect(row).toMatchObject({
        status: 'REJECTED',
        errorCode: 'AI_NOT_CONFIGURED',
        userId: a.userId,
      });
    });

    it('keeps platform AI administration away from workspace users', async () => {
      expect(await err(call('get', '/platform/ai/overview', a.token))).toEqual([
        403,
        'PLATFORM_ACCESS_DENIED',
      ]);
      expect(
        await err(
          call('put', '/platform/ai/key', a.token, { apiKey: PLATFORM_KEY, reason: REASON }),
        ),
      ).toEqual([403, 'PLATFORM_ACCESS_DENIED']);
    });

    it('verifies the platform key with OpenRouter, seals it and never returns it', async () => {
      expect(
        await err(
          call('put', '/platform/ai/key', owner.token, {
            apiKey: 'sk-or-v1-wrong',
            reason: REASON,
          }),
        ),
      ).toEqual([502, 'AI_KEY_INVALID']);
      const saved = await ok(
        call('put', '/platform/ai/key', owner.token, { apiKey: PLATFORM_KEY, reason: REASON }),
      );
      expect(saved.key).toMatchObject({ limitUsd: 25, limitRemainingUsd: 23.75 });
      expect(saved.status.platform).toMatchObject({
        configured: true,
        origin: 'DATABASE',
        hint: '••••••••1234',
      });
      const row = await prisma.aiPlatformSettings.findUniqueOrThrow({ where: { id: 'platform' } });
      expect(row.apiKeyEncrypted).toMatch(/^v1\./);
      expect(row.apiKeyEncrypted).not.toContain('platform-key');
      const settings = await call('get', '/platform/ai/settings', owner.token);
      expect(JSON.stringify(settings.body)).not.toContain(PLATFORM_KEY);
      const audit = await prisma.platformAuditLog.findFirstOrThrow({
        where: { action: 'AI_PLATFORM_KEY_UPDATED' },
      });
      expect(JSON.stringify(audit)).not.toContain(PLATFORM_KEY);
      expect((await ok(call('post', '/platform/ai/key/test', owner.token))).ok).toBe(true);
    });

    it('loads the live model catalog with current prices and skips non-text models', async () => {
      const counts = await ok(call('post', '/platform/ai/models/refresh', owner.token));
      expect(counts).toEqual({ text: 4, transcription: 2 });
      const models = await ok(call('get', '/platform/ai/models?kind=TEXT', owner.token));
      const oss = models.find((m: any) => m.id === 'openai/gpt-oss-20b');
      expect(oss.pricing).toMatchObject({
        promptPerMillionUsd: 0.17,
        completionPerMillionUsd: 0.36,
      });
      expect(oss.supportsStructuredOutput).toBe(true);
      expect(models.some((m: any) => m.id === 'openai/gpt-image-1')).toBe(false);
      const stt = await ok(call('get', `${ai(a.ws)}/models?kind=TRANSCRIPTION`, member.token));
      // Prices are internal to the platform: workspaces see the models, platform administrators the prices
      expect(
        stt.find((m: any) => m.id === 'openai/whisper-large-v3-turbo').pricing,
      ).toBeUndefined();
      const pstt = await ok(call('get', '/platform/ai/models?kind=TRANSCRIPTION', owner.token));
      expect(
        pstt.find((m: any) => m.id === 'openai/whisper-large-v3-turbo').pricing.audioPerSecondUsd,
      ).toBe(0.00000333);
      await platformSettings({ maxRetries: 1, retryBaseDelayMs: 0 });
    });

    it('rejects platform settings that name models missing from the catalog', async () => {
      const r = await call('put', '/platform/ai/settings', owner.token, {
        defaultTextModel: 'acme/not-real',
        reason: REASON,
      });
      expect([r.status, r.body.error.code]).toEqual([400, 'AI_SETTINGS_INVALID']);
      expect(r.body.error.fieldIssues[0].field).toBe('defaultTextModel');
    });
  });

  describe('text operations', () => {
    it('generates with the default economical model and records tokens, actual cost and latency', async () => {
      const before = chatCalls().length;
      const r = await ok(
        call('post', `${ai(a.ws)}/generate`, member.token, {
          instruction: 'Write a two-line welcome note for new joiners',
        }),
      );
      expect(r.text).toBe('Answer from openai/gpt-oss-20b');
      expect(r.meta).toMatchObject({
        model: 'openai/gpt-oss-20b',
        fallbackUsed: false,
        cached: false,
        promptTokens: 100,
        completionTokens: 20,
        keySource: 'PLATFORM',
        templateKey: 'text.generate',
        templateVersion: 1,
      });
      expect(r.meta.costUsd).toBeUndefined();
      expect(
        Number(
          (await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } })).costNanos,
        ) / 1e9,
      ).toBeCloseTo(0.00002, 10);
      const sent = chatCalls()[before];
      expect(sent.auth).toBe(PLATFORM_KEY);
      expect(sent.body.model).toBe('openai/gpt-oss-20b');
      expect(sent.body.provider).toMatchObject({ allow_fallbacks: true, data_collection: 'allow' });
      expect(sent.body.user).toMatch(/^[a-f0-9]{32}$/);
      expect(JSON.stringify(sent.body)).not.toContain(member.userId);
      const row = await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } });
      expect(row).toMatchObject({
        status: 'SUCCESS',
        workspaceId: a.ws,
        userId: member.userId,
        feature: 'text.generate',
        operation: 'GENERATE',
        costNanos: 20_000n,
        costSource: 'PROVIDER',
        provider: 'StubProvider',
        generationId: expect.stringMatching(/^gen-/),
        language: 'en',
      });
      expect(row.latencyMs).toBeGreaterThanOrEqual(0);
      expect(row.inputHash).toMatch(/^[a-f0-9]{64}$/);
    });

    it('serves identical deterministic requests from the workspace cache', async () => {
      const body = { text: 'pls fix this sentense', mode: 'fix_grammar' };
      const first = await ok(call('post', `${ai(a.ws)}/rewrite`, a.token, body));
      const calls = chatCalls().length;
      const second = await ok(call('post', `${ai(a.ws)}/rewrite`, a.token, body));
      expect(chatCalls().length).toBe(calls);
      expect(second.text).toBe(first.text);
      expect(second.meta).toMatchObject({ cached: true });
      expect(second.meta.costUsd).toBeUndefined();
      expect(
        (await prisma.aiRequest.findUniqueOrThrow({ where: { id: second.meta.requestId } })).status,
      ).toBe('CACHED');
      // Another workspace never sees Alpha's cache
      await ok(
        call('put', `${WS(b.ws)}/settings`, owner.token, {
          reason: REASON,
          monthlyBudgetUsd: 1,
        }),
      );
      const other = await ok(call('post', `${ai(b.ws)}/rewrite`, b.token, body));
      expect(other.meta.cached).toBe(false);
    });

    it('summarises and translates into Hinglish with validated structured output', async () => {
      const s = await ok(
        call('post', `${ai(a.ws)}/summarize`, a.token, {
          text: 'We met today. We agreed to ship on Friday. Ana owns QA.',
          length: 'short',
        }),
      );
      expect(s).toMatchObject({
        summary: 'The team agreed to ship on Friday.',
        keyPoints: ['Ship Friday', 'Ana owns QA'],
      });
      const sumCall = chatCalls()[chatCalls().length - 1];
      expect(sumCall.body.response_format).toMatchObject({
        type: 'json_schema',
        json_schema: { name: 'summary', strict: true },
      });
      expect(sumCall.body.provider.require_parameters).toBe(true);
      const t = await ok(
        call('post', `${ai(a.ws)}/translate`, a.token, {
          text: 'Send the report by Friday',
          targetLanguage: 'hinglish',
        }),
      );
      expect(t).toMatchObject({
        translation: 'Friday tak report bhej dena',
        sourceLanguage: 'English',
      });
      expect(t.targetLanguage).toMatch(/Hinglish/);
      expect(chatCalls()[chatCalls().length - 1].body.messages[1].content).toMatch(
        /Hinglish \(Hindi written in Latin script/,
      );
    });

    it('detects Hindi and Hinglish input and asks for an answer in the same language', async () => {
      const h = await ok(
        call('post', `${ai(a.ws)}/generate`, a.token, {
          instruction: 'kal tak client ko proposal bhejna hai, ek short message likho',
        }),
      );
      expect(h.meta.inputLanguage).toBe('hinglish');
      expect(chatCalls()[chatCalls().length - 1].body.messages[0].content).toMatch(
        /natural Hinglish written in Latin script/,
      );
      const d = await ok(
        call('post', `${ai(a.ws)}/generate`, a.token, {
          instruction: 'टीम के लिए एक छोटा धन्यवाद संदेश लिखो',
        }),
      );
      expect(d.meta.inputLanguage).toBe('hi');
      expect(chatCalls()[chatCalls().length - 1].body.messages[0].content).toMatch(
        /Hindi \(Devanagari script\)/,
      );
    });

    it('repairs an invalid structured answer once on the same model', async () => {
      or.replies.push(
        () => 'Sure! The task is to call the client.',
        () => JSON.stringify({ title: 'Call the client', dueDate: null, priority: 'HIGH' }),
      );
      const before = chatCalls().length;
      const schema = {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1 },
          dueDate: { type: 'string', format: 'date' },
          priority: { enum: ['LOW', 'MEDIUM', 'HIGH'] },
        },
        required: ['title', 'priority'],
      };
      const r = await ok(
        call('post', `${ai(a.ws)}/extract`, a.token, {
          text: 'Call the client tomorrow, urgent',
          schema,
          schemaName: 'task',
        }),
      );
      expect(r.data).toEqual({ title: 'Call the client', priority: 'HIGH' });
      expect(chatCalls().length - before).toBe(2);
      expect(r.meta).toMatchObject({
        model: 'openai/gpt-oss-20b',
        promptTokens: 200,
        completionTokens: 40,
      });
      expect(r.meta.costUsd).toBeUndefined();
      expect(
        Number(
          (await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } })).costNanos,
        ) / 1e9,
      ).toBeCloseTo(0.00004, 10);
      const repair = chatCalls()[chatCalls().length - 1].body.messages;
      expect(repair[repair.length - 1].content).toMatch(/not valid/);
    });

    it('falls back to the next model when the first keeps producing invalid output, and bills every attempt', async () => {
      or.replies.push(
        () => 'nope',
        () => '{"title": 5}',
        () => JSON.stringify({ title: 'Book venue', priority: 'LOW' }),
      );
      const schema = {
        type: 'object',
        properties: { title: { type: 'string' }, priority: { enum: ['LOW', 'HIGH'] } },
        required: ['title', 'priority'],
      };
      const r = await ok(
        call('post', `${ai(a.ws)}/extract`, a.token, { text: 'Book the venue sometime', schema }),
      );
      expect(r.data).toEqual({ title: 'Book venue', priority: 'LOW' });
      expect(r.meta).toMatchObject({
        model: 'google/gemini-2.5-flash-lite',
        fallbackUsed: true,
      });
      expect(r.meta.costUsd).toBeUndefined();
      expect(
        Number(
          (await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } })).costNanos,
        ) / 1e9,
      ).toBeCloseTo(0.00006, 10);
      const row = await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } });
      expect(row).toMatchObject({
        fallbackUsed: true,
        model: 'google/gemini-2.5-flash-lite',
        costNanos: 60_000n,
        promptTokens: 300,
      });
    });

    it('rejects extraction schemas outside the supported subset', async () => {
      expect(
        await err(
          call('post', `${ai(a.ws)}/extract`, a.token, {
            text: 'x',
            schema: { type: 'object', $ref: '#/a' },
          }),
        ),
      ).toEqual([400, 'AI_INVALID_INPUT']);
    });

    it('asks models without structured-output support for JSON in the prompt', async () => {
      or.replies.push(
        () => 'Here it is:\n```json\n{"title": "Call the client", "priority": "high"}\n```',
      );
      const r = await ok(
        call('post', `${ai(a.ws)}/extract`, a.token, {
          model: 'meta-llama/llama-3.1-8b-instruct',
          text: 'Call the client',
          schema: {
            type: 'object',
            properties: { title: { type: 'string' }, priority: { type: 'string' } },
            required: ['title'],
          },
        }),
      );
      expect(r.meta.model).toBe('meta-llama/llama-3.1-8b-instruct');
      expect(r.data).toEqual({ title: 'Call the client', priority: 'high' });
      const sent = chatCalls()[chatCalls().length - 1].body;
      expect(sent.response_format).toBeUndefined();
      expect(sent.messages[1].content).toMatch(/Reply with JSON only/);
    });
  });

  describe('model selection, retries and fallback', () => {
    it('uses a requested model and refuses one that is not available', async () => {
      const r = await ok(
        call('post', `${ai(a.ws)}/generate`, a.token, {
          instruction: 'Hello there',
          model: 'openai/gpt-4.1-nano',
        }),
      );
      expect(r.meta.model).toBe('openai/gpt-4.1-nano');
      expect(
        await err(
          call('post', `${ai(a.ws)}/generate`, a.token, {
            instruction: 'Hello',
            model: 'acme/unknown-model',
          }),
        ),
      ).toEqual([400, 'AI_INVALID_INPUT']);
    });

    it('retries a busy provider, then falls back to the next model', async () => {
      or.fail.set('openai/gpt-oss-20b', [503, 503]);
      const before = chatCalls().length;
      const r = await ok(
        call('post', `${ai(a.ws)}/generate`, a.token, { instruction: 'Draft a status update' }),
      );
      expect(r.meta).toMatchObject({
        model: 'google/gemini-2.5-flash-lite',
        fallbackUsed: true,
        attempts: 3,
      });
      expect(r.meta.costUsd).toBeUndefined();
      expect(chatCalls().length - before).toBe(3);
    });

    it('stops at once when the account has no credits', async () => {
      or.fail.set('openai/gpt-oss-20b', [402]);
      const before = chatCalls().length;
      expect(
        await err(
          call('post', `${ai(a.ws)}/generate`, a.token, {
            instruction: 'Draft a status update please',
          }),
        ),
      ).toEqual([402, 'AI_PROVIDER_CREDITS']);
      expect(chatCalls().length - before).toBe(1);
      expect(await lastRequest({ workspaceId: a.ws })).toMatchObject({
        status: 'FAILED',
        errorCode: 'AI_PROVIDER_CREDITS',
        attempts: 1,
      });
    });

    it('honours per-feature models chosen by the workspace, within the platform allow-list', async () => {
      await ok(
        call('put', `${WS(a.ws)}/settings`, owner.token, {
          reason: REASON,
          featureModels: { 'text.summarize': { model: 'openai/gpt-4.1-nano' } },
        }),
      );
      const s = await ok(
        call('post', `${ai(a.ws)}/summarize`, a.token, {
          text: 'Long meeting notes about the launch plan and owners.',
        }),
      );
      expect(s.meta.model).toBe('openai/gpt-4.1-nano');
      const bad = await call('put', `${WS(a.ws)}/settings`, owner.token, {
        reason: REASON,
        textModel: 'openai/gpt-image-1',
      });
      expect([bad.status, bad.body.error.code]).toEqual([400, 'AI_SETTINGS_INVALID']);
      await platformSettings({
        allowedTextModels: ['openai/gpt-oss-20b', 'google/gemini-2.5-flash-lite'],
      });
      const s2 = await ok(
        call('post', `${ai(a.ws)}/summarize`, a.token, {
          text: 'Other meeting notes about hiring.',
        }),
      );
      expect(s2.meta.model).toBe('openai/gpt-oss-20b');
      await platformSettings({ allowedTextModels: [] });
      await ok(
        call('put', `${WS(a.ws)}/settings`, owner.token, {
          reason: REASON,
          featureModels: {},
        }),
      );
    });

    it('marks models that disappear from OpenRouter as unavailable and stops using them', async () => {
      or.dropModel = 'openai/gpt-4.1-nano';
      await ok(call('post', '/platform/ai/models/refresh', owner.token));
      expect(
        (await prisma.aiModel.findUniqueOrThrow({ where: { id: 'openai/gpt-4.1-nano' } }))
          .isAvailable,
      ).toBe(false);
      expect(
        await err(
          call('post', `${ai(a.ws)}/generate`, a.token, {
            instruction: 'Hi',
            model: 'openai/gpt-4.1-nano',
          }),
        ),
      ).toEqual([400, 'AI_INVALID_INPUT']);
      or.dropModel = null;
      await ok(call('post', '/platform/ai/models/refresh', owner.token));
    });
  });

  describe('speech to text', () => {
    it('transcribes an uploaded recording with Whisper Large V3 Turbo and records audio seconds', async () => {
      const wav = pcmWav(2);
      limiter.memoryStore.clear();
      const res = await request(app.getHttpServer())
        .post(`/api/v1${ai(a.ws)}/transcribe/upload`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('language', 'hinglish')
        .field('vocabulary', 'Alpha Co, Ana')
        .attach('file', wav, { filename: 'note.mp3', contentType: 'audio/mpeg' });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        text: 'kal client ko call karna hai',
        durationSeconds: 2,
      });
      expect(res.body.data.meta).toMatchObject({
        model: 'openai/whisper-large-v3-turbo',
        audioSeconds: 2,
        inputLanguage: 'hinglish',
      });
      expect(res.body.data.meta.costUsd).toBeUndefined();
      expect(
        Number(
          (
            await prisma.aiRequest.findUniqueOrThrow({
              where: { id: res.body.data.meta.requestId },
            })
          ).costNanos,
        ) / 1e9,
      ).toBeCloseTo(0.0000067, 10);
      const sent = or.calls.filter((c) => c.path === '/audio/transcriptions').pop()!;
      // The format comes from the bytes, not the file name or MIME type
      expect(sent.body).toMatchObject({
        model: 'openai/whisper-large-v3-turbo',
        input_audio: { format: 'wav' },
        response_format: 'verbose_json',
      });
      expect(sent.body.language).toBeUndefined();
      expect(sent.body.prompt).toMatch(/Alpha Co, Ana/);
      const row = await prisma.aiRequest.findUniqueOrThrow({
        where: { id: res.body.data.meta.requestId },
      });
      expect(row).toMatchObject({
        operation: 'TRANSCRIBE',
        status: 'SUCCESS',
        audioSeconds: 2,
        costNanos: 6_700n,
        inputBytes: wav.length,
      });
    });

    it('accepts base64 audio, passes an explicit language and refuses non-audio content', async () => {
      const r = await ok(
        call('post', `${ai(a.ws)}/transcribe`, a.token, {
          audioBase64: pcmWav(1).toString('base64'),
          language: 'hi',
        }),
      );
      expect(r.text).toBe('kal client ko call karna hai');
      expect(or.calls.filter((c) => c.path === '/audio/transcriptions').pop()!.body.language).toBe(
        'hi',
      );
      const fake = Buffer.from('<html>not audio at all, just a web page</html>').toString('base64');
      expect(
        await err(call('post', `${ai(a.ws)}/transcribe`, a.token, { audioBase64: fake })),
      ).toEqual([415, 'AI_UNSUPPORTED_AUDIO']);
    });

    it('refuses recordings longer than the platform limit before calling OpenRouter', async () => {
      await platformSettings({ maxAudioSeconds: 5 });
      const before = or.calls.length;
      expect(
        await err(
          call('post', `${ai(a.ws)}/transcribe`, a.token, {
            audioBase64: pcmWav(6).toString('base64'),
          }),
        ),
      ).toEqual([413, 'AI_INPUT_TOO_LARGE']);
      expect(or.calls.length).toBe(before);
      await platformSettings({ maxAudioSeconds: 900 });
    });
  });

  describe('limits and budgets', () => {
    it('rate limits per member per minute', async () => {
      await platformSettings({ perUserPerMinute: 2 });
      limiter.memoryStore.clear();
      expect(
        (await raw('post', `${ai(a.ws)}/generate`, member.token, { instruction: 'one' })).status,
      ).toBe(201);
      expect(
        (await raw('post', `${ai(a.ws)}/generate`, member.token, { instruction: 'two' })).status,
      ).toBe(201);
      const third = await raw('post', `${ai(a.ws)}/generate`, member.token, {
        instruction: 'three',
      });
      expect([third.status, third.body.error.code]).toEqual([429, 'AI_RATE_LIMITED']);
      expect(third.body.error.retryAfterSeconds).toBeGreaterThan(0);
      await platformSettings({ perUserPerMinute: 20 });
    });

    it('enforces a daily request cap per member', async () => {
      const used = await prisma.aiRequest.count({
        where: { workspaceId: a.ws, userId: member.userId, status: { not: 'REJECTED' } },
      });
      await ok(
        call('put', `${WS(a.ws)}/settings`, owner.token, {
          reason: REASON,
          perUserDailyRequests: used + 1,
        }),
      );
      await ok(
        call('post', `${ai(a.ws)}/generate`, member.token, { instruction: 'last one today' }),
      );
      expect(
        await err(call('post', `${ai(a.ws)}/generate`, member.token, { instruction: 'one more' })),
      ).toEqual([429, 'AI_DAILY_LIMIT_REACHED']);
      await ok(
        call('put', `${WS(a.ws)}/settings`, owner.token, {
          reason: REASON,
          perUserDailyRequests: null,
        }),
      );
    });

    it('blocks requests once the workspace monthly budget is spent', async () => {
      await ok(
        call('put', `${WS(a.ws)}/settings`, owner.token, {
          reason: REASON,
          monthlyBudgetUsd: 0.0001,
        }),
      );
      const r = await call('post', `${ai(a.ws)}/generate`, a.token, { instruction: 'Anything' });
      expect([r.status, r.body.error.code]).toEqual([402, 'AI_BUDGET_EXCEEDED']);
      expect(r.body.error).toMatchObject({ limit: 0.0001 });
      expect(await lastRequest({ workspaceId: a.ws })).toMatchObject({
        status: 'REJECTED',
        errorCode: 'AI_BUDGET_EXCEEDED',
      });
    });

    it('does not let concurrent requests overspend the budget', async () => {
      const spentUsd =
        Number(
          (
            await prisma.aiRequest.aggregate({
              where: {
                workspaceId: a.ws,
                createdAt: { gte: new Date(new Date().toISOString().slice(0, 8) + '01') },
              },
              _sum: { costNanos: true },
            })
          )._sum.costNanos ?? 0n,
        ) / 1e9;
      // Room for one reservation (about 0.00085 USD at 2048 output tokens) but not two
      await ok(
        call('put', `${WS(a.ws)}/settings`, owner.token, {
          reason: REASON,
          monthlyBudgetUsd: Number((spentUsd + 0.0012).toFixed(6)),
        }),
      );
      or.delayMs = 400;
      limiter.memoryStore.clear();
      const results = await Promise.all(
        [1, 2, 3].map((i) =>
          raw('post', `${ai(a.ws)}/generate`, a.token, { instruction: `parallel ${i}` }),
        ),
      );
      or.delayMs = 0;
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.body.error?.code === 'AI_BUDGET_EXCEEDED')).toHaveLength(2);
      await ok(
        call('put', `${WS(a.ws)}/settings`, owner.token, {
          reason: REASON,
          monthlyBudgetUsd: null,
        }),
      );
    });

    it('enforces the platform-wide monthly budget on the platform key only', async () => {
      await platformSettings({ platformMonthlyBudgetUsd: 0.00001 });
      expect(
        await err(
          call('post', `${ai(a.ws)}/generate`, a.token, {
            instruction: 'Over the platform budget',
          }),
        ),
      ).toEqual([402, 'AI_BUDGET_EXCEEDED']);
      await platformSettings({ platformMonthlyBudgetUsd: null });
    });

    it('can be switched off per workspace', async () => {
      await ok(
        call('put', `${WS(a.ws)}/settings`, owner.token, {
          reason: REASON,
          enabled: false,
        }),
      );
      expect(
        await err(call('post', `${ai(a.ws)}/generate`, member.token, { instruction: 'x' })),
      ).toEqual([403, 'AI_DISABLED']);
      await ok(
        call('put', `${WS(a.ws)}/settings`, owner.token, {
          reason: REASON,
          enabled: true,
        }),
      );
    });
  });

  describe('permissions and workspace isolation', () => {
    it('applies ai.use, ai.read and ai.manage', async () => {
      expect(
        await err(call('post', `${ai(a.ws)}/generate`, viewer.token, { instruction: 'x' })),
      ).toEqual([403, 'PERMISSION_DENIED']);
      // Settings and keys belong to the platform: refused for members and owners alike
      for (const t of [member.token, a.token]) {
        expect(await err(call('put', `${ai(a.ws)}/settings`, t, { enabled: false }))).toEqual([
          403,
          'AI_MANAGED_BY_PLATFORM',
        ]);
        expect(await err(call('put', `${ai(a.ws)}/key`, t, { apiKey: BETA_KEY }))).toEqual([
          403,
          'AI_MANAGED_BY_PLATFORM',
        ]);
      }
      expect(
        (
          await err(
            call('put', `${WS(a.ws)}/settings`, a.token, { enabled: false, reason: REASON }),
          )
        )[0],
      ).toBe(403);
      const mine = await ok(call('get', `${ai(a.ws)}/usage`, member.token));
      expect(mine.scope).toBe('MINE');
      expect(mine.budget).toBeUndefined();
      const own = await ok(call('get', `${ai(a.ws)}/requests?pageSize=100`, member.token));
      expect(own.items.length).toBeGreaterThan(0);
      expect(own.items.every((i: any) => i.userId === member.userId)).toBe(true);
      const overview = await ok(call('get', ai(a.ws), member.token));
      expect(overview.rights).toEqual({ canUse: true, canRead: false, canManage: false });
      expect(overview.keys.platform).toEqual({ configured: true });
    });

    it('shows workspace owners usage by day, feature and model without provider costs or budgets', async () => {
      const u = await ok(call('get', `${ai(a.ws)}/usage?days=7`, a.token));
      expect(u.scope).toBe('WORKSPACE');
      expect(u.totals.requests).toBeGreaterThan(10);
      expect(u.totals.costUsd).toBeUndefined();
      expect(JSON.stringify(u)).not.toMatch(/costUsd|estimatedUsd|PerMillionUsd/);
      expect(u.totals.audioSeconds).toBeGreaterThanOrEqual(3);
      expect(u.byFeature.map((f: any) => f.feature)).toEqual(
        expect.arrayContaining(['text.generate', 'text.extract', 'audio.transcribe']),
      );
      expect(u.byModel.map((m: any) => m.model)).toEqual(
        expect.arrayContaining([
          'openai/gpt-oss-20b',
          'google/gemini-2.5-flash-lite',
          'openai/whisper-large-v3-turbo',
        ]),
      );
      expect(u.budget).toBeUndefined();
    });

    it('never shows one workspace the AI data of another', async () => {
      expect(await err(call('get', `${ai(a.ws)}/usage`, b.token))).toEqual([
        403,
        'PERMISSION_DENIED',
      ]);
      expect(await err(call('get', `${ai(a.ws)}/requests`, b.token))).toEqual([
        403,
        'PERMISSION_DENIED',
      ]);
      expect(
        await err(call('post', `${ai(a.ws)}/generate`, b.token, { instruction: 'x' })),
      ).toEqual([403, 'PERMISSION_DENIED']);
      const list = await ok(call('get', `${ai(a.ws)}/requests?pageSize=100`, a.token));
      expect(list.items.every((i: any) => i.workspaceId === a.ws)).toBe(true);
    });

    it("uses a workspace's own key, sealed to that workspace", async () => {
      expect(
        await err(
          call('put', `${WS(b.ws)}/key`, owner.token, {
            apiKey: 'sk-or-v1-not-valid',
            reason: REASON,
          }),
        ),
      ).toEqual([502, 'AI_KEY_INVALID']);
      const saved = await ok(
        call('put', `${WS(b.ws)}/key`, owner.token, { apiKey: BETA_KEY, reason: REASON }),
      );
      expect(saved.status.workspace).toMatchObject({ configured: true, hint: '••••••••5678' });
      const r = await ok(
        call('post', `${ai(b.ws)}/generate`, b.token, { instruction: 'Beta update' }),
      );
      expect(r.meta.keySource).toBe('WORKSPACE');
      expect(chatCalls()[chatCalls().length - 1].auth).toBe(BETA_KEY);
      // A sealed key copied into another workspace does not open there
      const beta = await prisma.aiWorkspaceSettings.findUniqueOrThrow({
        where: { workspaceId: b.ws },
      });
      expect(beta.apiKeyEncrypted).not.toContain('beta-workspace');
      await prisma.aiWorkspaceSettings.update({
        where: { workspaceId: a.ws },
        data: { apiKeyEncrypted: beta.apiKeyEncrypted },
      });
      const ra = await ok(
        call('post', `${ai(a.ws)}/generate`, a.token, { instruction: 'Alpha update' }),
      );
      expect(ra.meta.keySource).toBe('PLATFORM');
      expect(chatCalls()[chatCalls().length - 1].auth).toBe(PLATFORM_KEY);
      await prisma.aiWorkspaceSettings.update({
        where: { workspaceId: a.ws },
        data: { apiKeyEncrypted: null },
      });
      expect(
        await prisma.auditLog.count({ where: { workspaceId: b.ws, action: 'AI_KEY_UPDATED' } }),
      ).toBe(1);
      await ok(call('delete', `${WS(b.ws)}/key?reason=Automated%20test%20reason`, owner.token));
      expect(
        (await ok(call('post', `${ai(b.ws)}/generate`, b.token, { instruction: 'Beta again' })))
          .meta.keySource,
      ).toBe('PLATFORM');
    });

    it('can require a workspace key and then refuses to fall back to the platform key', async () => {
      await ok(
        call('put', `${WS(b.ws)}/settings`, owner.token, {
          reason: REASON,
          requireOwnKey: true,
        }),
      );
      expect(
        await err(call('post', `${ai(b.ws)}/generate`, b.token, { instruction: 'x' })),
      ).toEqual([503, 'AI_NOT_CONFIGURED']);
      await ok(
        call('put', `${WS(b.ws)}/settings`, owner.token, {
          reason: REASON,
          requireOwnKey: false,
        }),
      );
    });
  });

  describe('prompt versions and cost reconciliation', () => {
    it('publishes, activates and rolls back prompt versions, and records the version used', async () => {
      const bad = await call('post', '/platform/ai/prompts/text.generate/versions', owner.token, {
        system: 'x {{secret}}',
        user: '{{instruction}} {{languageInstruction}}',
        reason: REASON,
      });
      expect([bad.status, bad.body.error.code]).toEqual([400, 'AI_TEMPLATE_INVALID']);
      const v = await ok(
        call('post', '/platform/ai/prompts/text.generate/versions', owner.token, {
          system: 'MARKER-V2 You are Intellix. {{languageInstruction}}',
          user: 'Do this: <input>{{instruction}}</input> {{context}}',
          notes: 'shorter',
          reason: REASON,
        }),
      );
      expect(v).toMatchObject({ version: 2, status: 'DRAFT' });
      await ok(
        call('post', '/platform/ai/prompts/text.generate/versions/2/activate', owner.token, {
          reason: REASON,
        }),
      );
      const r = await ok(
        call('post', `${ai(a.ws)}/generate`, a.token, { instruction: 'Write a thank-you note' }),
      );
      expect(r.meta.templateVersion).toBe(2);
      expect(chatCalls()[chatCalls().length - 1].body.messages[0].content).toMatch(/^MARKER-V2/);
      await ok(
        call('post', '/platform/ai/prompts/text.generate/versions/1/activate', owner.token, {
          reason: REASON,
        }),
      );
      const back = await ok(
        call('post', `${ai(a.ws)}/generate`, a.token, {
          instruction: 'Write another thank-you note',
        }),
      );
      expect(back.meta.templateVersion).toBe(1);
      const list = await ok(call('get', '/platform/ai/prompts', owner.token));
      expect(list.find((t: any) => t.key === 'text.generate')).toMatchObject({
        activeVersion: 1,
        activeSource: 'BUILTIN',
      });
    });

    it('replaces an estimated cost with the cost OpenRouter recorded', async () => {
      or.omitCost = true;
      const r = await ok(
        call('post', `${ai(a.ws)}/generate`, a.token, { instruction: 'Cost check please' }),
      );
      or.omitCost = false;
      expect(
        (await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } })).costSource,
      ).toBe('ESTIMATED');
      const est = await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } });
      expect(est.costNanos).toBe(24_200n); // 100 × 170 + 20 × 360 nano-USD from catalog prices
      const res = await ok(call('post', '/platform/ai/reconcile', owner.token));
      expect(res.reconciled).toBeGreaterThanOrEqual(1);
      expect(
        await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } }),
      ).toMatchObject({ costSource: 'GENERATION', costNanos: 555_000n });
      expect(or.calls.some((c) => c.path === '/generation')).toBe(true);
    });

    it('releases reservations of requests that never finished', async () => {
      const stale = await prisma.aiRequest.create({
        data: {
          workspaceId: a.ws,
          userId: a.userId,
          feature: 'text.generate',
          operation: 'GENERATE',
          status: 'PENDING',
          estimatedCostNanos: 999_999n,
          createdAt: new Date(Date.now() - 3600e3),
        },
      });
      await ok(call('post', '/platform/ai/reconcile', owner.token));
      expect(await prisma.aiRequest.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({
        status: 'FAILED',
        errorCode: 'ABANDONED',
      });
    });

    it('gives platform administrators an overview across workspaces', async () => {
      const o = await ok(call('get', '/platform/ai/overview?days=7', owner.token));
      expect(o.catalog).toMatchObject({ text: 4, transcription: 2, error: null });
      expect(o.keys.platform).toMatchObject({ configured: true, origin: 'DATABASE' });
      expect(o.usage.totals.requests).toBeGreaterThan(10);
      expect(o.topWorkspaces.map((w: any) => w.workspaceName)).toEqual(
        expect.arrayContaining(['Alpha Co', 'Beta Co']),
      );
      expect(o.budget.platformKeySpentThisMonthUsd).toBeGreaterThan(0);
      const reqs = await ok(call('get', `/platform/ai/requests?workspaceId=${b.ws}`, owner.token));
      expect(reqs.items.every((i: any) => i.workspaceId === b.ws)).toBe(true);
      expect(
        await prisma.platformAuditLog.count({ where: { action: { startsWith: 'AI_' } } }),
      ).toBeGreaterThan(5);
    });
  });
});
