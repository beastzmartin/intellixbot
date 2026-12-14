/**
 * AI Management & Control Center over HTTP on a REAL PostgreSQL test database (never the development one).
 *
 * OpenRouter is replaced by a local HTTP stand-in that speaks its documented protocol. Real OpenRouter keys,
 * models and prices are NOT exercised here; the live smoke test runs only when an operator configures a key.
 *
 * Covers: platform-admin access, key rotation/disable, kill switch, catalog sync and price history, feature
 * policies (plan, module, role, user; platform vs workspace), routes with fallback, price ceilings and provider
 * rules, switched-off models, quotas (requests, cost, audio minutes; hard and soft), budgets, credits with markup,
 * duplicate-charge protection, concurrency, add-ons with manual approval, cost corrections, analytics in USD and
 * INR with historical rates, request-log privacy, workspace isolation, smoke tests and the prompt playground.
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
  return (m?.[1] || '').replace('task_management_dev', 'task_management_ai_control_test');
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
const KEY_1 = 'sk-or-v1-control-key-one-1234';
const KEY_2 = 'sk-or-v1-control-key-two-5678';

// ---- OpenRouter stand-in ---------------------------------------------------------------------------------------
const platformSent: Array<{ to: string; template: string; text: string }> = [];
const emailsSent: Array<{ to: string; subject: string }> = [];
type OrCall = { path: string; auth: string; body: any };
const or = {
  calls: [] as OrCall[],
  fail: new Map<string, number[]>(),
  omitCost: false,
  dropModel: null as string | null,
  gptPrompt: '0.00000017',
  delayMs: 0,
  gen: 0,
};
const chatCalls = () => or.calls.filter((c) => c.path === '/chat/completions');
const textModels = () => [
  {
    id: 'openai/gpt-oss-20b',
    name: 'gpt-oss-20b',
    context_length: 131072,
    pricing: { prompt: or.gptPrompt, completion: '0.00000036' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'response_format', 'structured_outputs', 'temperature'],
    top_provider: { max_completion_tokens: 32768 },
  },
  {
    id: 'google/gemini-2.5-flash-lite',
    name: 'Gemini 2.5 Flash Lite',
    context_length: 1048576,
    pricing: { prompt: '0.0000001', completion: '0.0000004' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['response_format', 'structured_outputs'],
  },
  {
    id: 'openai/gpt-4.1-nano',
    name: 'GPT-4.1 Nano',
    context_length: 1047576,
    pricing: { prompt: '0.0000001', completion: '0.0000004' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['response_format', 'structured_outputs'],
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
    id: 'anthropic/premium-model',
    name: 'Premium',
    context_length: 200000,
    pricing: { prompt: '0.000003', completion: '0.000015' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['response_format', 'structured_outputs'],
  },
];
const STT_MODELS = [
  {
    id: 'openai/whisper-large-v3-turbo',
    name: 'Whisper Turbo',
    pricing: { prompt: '0.00000333' },
    architecture: { input_modalities: ['audio'], output_modalities: ['text'] },
  },
  {
    id: 'openai/whisper-large-v3',
    name: 'Whisper',
    pricing: { prompt: '0.0000075' },
    architecture: { input_modalities: ['audio'], output_modalities: ['text'] },
  },
];
const VALID = new Set([KEY_1, KEY_2]);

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
        return send(200, { data: textModels().filter((m) => m.id !== or.dropModel) });
      if (p === '/audio/transcriptions/models') return send(200, { data: STT_MODELS });
      if (!VALID.has(auth))
        return send(401, { error: { code: 401, message: 'No auth credentials found' } });
      if (p === '/key')
        return send(200, {
          data: { label: 'k', limit: 10, usage: 7.5, limit_remaining: 2.5, is_free_tier: false },
        });
      if (p === '/credits') return send(200, { data: { total_credits: 20, total_usage: 12.25 } });
      if (p === '/generation')
        return send(200, {
          data: { id: u.searchParams.get('id'), total_cost: 0.00005, provider_name: 'Groq' },
        });
      const failing = or.fail.get(body?.model);
      if (failing?.length) {
        const status = failing.shift()!;
        return send(status, { error: { code: status, message: `stub failure ${status}` } });
      }
      const respond = () => {
        if (p === '/chat/completions') {
          const name = body.response_format?.json_schema?.name;
          const content =
            name === 'smoke_task'
              ? JSON.stringify({ title: 'Call the bank', priority: 'HIGH' })
              : name === 'playground'
                ? JSON.stringify(
                    body.model.includes('llama')
                      ? { wrong: true }
                      : { title: 'Plan', priority: 'LOW' },
                  )
                : body.model.includes('llama')
                  ? '{"title":"x"}'
                  : `Answer from ${body.model} mail ana@example.com`;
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
        if (p === '/audio/transcriptions')
          return send(
            200,
            {
              text: 'kal client ko call karna',
              language: 'hindi',
              duration: 2,
              usage: { seconds: 2, cost: 0.0000067 },
            },
            { 'x-generation-id': `gen-a${++or.gen}` },
          );
        return send(404, { error: { code: 404, message: 'unknown' } });
      };
      if (or.delayMs) return void setTimeout(respond, or.delayMs);
      return respond();
    }
    const j = b ? JSON.parse(b) : {};
    if (j.subject && j.to) emailsSent.push({ to: String(j.to), subject: String(j.subject) });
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

describe('AI Management & Control Center (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let authz: any;
  let credits: any;
  let totpAt: (s: string, step: number) => string;
  let seq = 0;

  const raw = (
    method: 'get' | 'post' | 'put' | 'delete',
    p: string,
    token?: string,
    body?: object,
  ) => {
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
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
  const C = '/platform/ai/control';
  const W = (ws: string) => `/workspaces/${ws}/ai/control`;
  const gen = (ws: string, token: string, extra: object = {}) =>
    call('post', `/workspaces/${ws}/ai/generate`, token, {
      instruction: `Write note number ${++seq}`,
      ...extra,
    });
  const last = (where: object = {}) =>
    prisma.aiRequest.findFirstOrThrow({ where, orderBy: { createdAt: 'desc' } });
  const platformSettings = (patch: object) =>
    ok(call('put', '/platform/ai/settings', owner.token, { ...patch, reason: REASON }));
  const clearControl = async () => {
    await prisma.aiFeaturePolicy.deleteMany();
    await prisma.aiLimitPolicy.deleteMany();
    await prisma.aiFeatureRoute.deleteMany();
    await prisma.aiModelOverride.deleteMany();
    await prisma.aiCreditAccount.updateMany({ data: { modeOverride: null } });
    await ok(call('put', `${C}/settings`, owner.token, { defaultMarkupBps: 0, reason: REASON }));
  };

  let owner: any; // platform owner
  let a: any; // owner of Alpha
  let b: any; // owner of Beta
  let member: any; // member of Alpha
  let manager: any; // manager of Alpha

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
    const { AiCreditsService } = await import('../../src/modules/ai/management/ai-credits.service');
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
    credits = app.get(AiCreditsService);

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
    owner = await admin('+14155592001', 'Pat Platform');
    a = await customer('+14155592010', 'Ana Alpha', 'Alpha Co');
    b = await customer('+14155592020', 'Ben Beta', 'Beta Co');
    member = await customer('+14155592011', 'Mo Member');
    manager = await customer('+14155592012', 'Max Manager');
    await addMember(a.ws, member.userId);
    await addMember(a.ws, manager.userId, 'MANAGER');
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
  });

  // ==============================================================================================================
  describe('API connection', () => {
    it('keeps the control center away from workspace users', async () => {
      expect(await err(call('get', `${C}/overview`, a.token))).toEqual([403, expect.any(String)]);
      expect(
        (
          await err(call('put', `${C}/kill-switch`, a.token, { enabled: false, reason: REASON }))
        )[0],
      ).toBe(403);
    });

    it('reports NOT_CONFIGURED before any key, and refuses a key OpenRouter rejects', async () => {
      expect((await ok(call('get', `${C}/connection`, owner.token))).connection.state).toBe(
        'NOT_CONFIGURED',
      );
      expect(
        await err(
          call('put', `${C}/connection/key`, owner.token, {
            apiKey: 'sk-or-v1-not-a-valid-key',
            reason: REASON,
          }),
        ),
      ).toEqual([502, 'AI_KEY_INVALID']);
      expect((await ok(call('get', `${C}/connection`, owner.token))).key.configured).toBe(false);
    });

    it('saves, health-checks and rotates the key, recording only masked hints', async () => {
      await ok(call('put', `${C}/connection/key`, owner.token, { apiKey: KEY_1, reason: REASON }));
      const h = await ok(call('get', `${C}/connection`, owner.token));
      expect(h.connection).toMatchObject({
        state: 'CONNECTED',
        limitRemainingUsd: 2.5,
        creditsRemainingUsd: 7.75,
      });
      // A bad replacement keeps the working key
      await err(
        call('put', `${C}/connection/key`, owner.token, {
          apiKey: 'sk-or-v1-bad-replacement',
          reason: REASON,
        }),
      );
      await ok(gen(a.ws, a.token));
      expect(chatCalls().at(-1)!.auth).toBe(KEY_1);
      await ok(call('put', `${C}/connection/key`, owner.token, { apiKey: KEY_2, reason: REASON }));
      await ok(gen(a.ws, a.token));
      expect(chatCalls().at(-1)!.auth).toBe(KEY_2);
      const history = await ok(call('get', `${C}/connection/history`, owner.token));
      expect(history.map((e: any) => e.action)).toEqual(
        expect.arrayContaining(['SAVED', 'ROTATE_REJECTED', 'ROTATED']),
      );
      expect(JSON.stringify(history)).not.toContain(KEY_2);
    });

    it('disables and re-enables the key', async () => {
      await ok(
        call('put', `${C}/connection/key/state`, owner.token, { disabled: true, reason: REASON }),
      );
      expect(await err(gen(a.ws, a.token))).toEqual([503, 'AI_NOT_CONFIGURED']);
      await ok(
        call('put', `${C}/connection/key/state`, owner.token, { disabled: false, reason: REASON }),
      );
      await ok(gen(a.ws, a.token));
    });

    it('switches all AI off and on with the kill switch', async () => {
      await ok(call('put', `${C}/kill-switch`, owner.token, { enabled: false, reason: REASON }));
      expect(await err(gen(a.ws, a.token))).toEqual([403, 'AI_DISABLED']);
      await ok(call('put', `${C}/kill-switch`, owner.token, { enabled: true, reason: REASON }));
      await ok(gen(a.ws, a.token));
      const audit = await prisma.platformAuditLog.findMany({
        where: { action: { startsWith: 'ai.' } },
      });
      expect(audit.map((x: any) => x.action)).toEqual(
        expect.arrayContaining([
          'ai.kill_switch',
          'ai.enabled',
          'ai.key.rotated',
          'ai.key.disabled',
        ]),
      );
    });
  });

  // ==============================================================================================================
  describe('models and routing', () => {
    it('syncs the catalog and records a price snapshot only when a price changes', async () => {
      const first = await ok(call('post', `${C}/models/sync`, owner.token));
      expect(first.text).toBe(5);
      expect(first.priceChanges).toBeGreaterThanOrEqual(5);
      expect((await ok(call('post', `${C}/models/sync`, owner.token))).priceChanges).toBe(0);
      or.gptPrompt = '0.00000019';
      expect((await ok(call('post', `${C}/models/sync`, owner.token))).priceChanges).toBe(1);
      const hist = await ok(
        call('get', `${C}/models/prices?model=openai/gpt-oss-20b`, owner.token),
      );
      expect(hist.map((h: any) => h.promptPrice)).toEqual(['0.00000019', '0.00000017']);
    });

    it('lists models with switches and usage, and refuses to switch off a default', async () => {
      const list = await ok(call('get', `${C}/models?kind=TEXT`, owner.token));
      const gpt = list.find((m: any) => m.id === 'openai/gpt-oss-20b');
      expect(gpt).toMatchObject({ enabled: true, usedAs: ['Default'] });
      expect(gpt.usage30d.requests).toBeGreaterThan(0);
      expect(
        await err(
          call('put', `${C}/models/openai/gpt-oss-20b`, owner.token, {
            enabled: false,
            reason: REASON,
          }),
        ),
      ).toEqual([400, 'AI_CONTROL_INVALID']);
    });

    it('routes a feature to its own primary model, falls back when it fails, and passes provider rules', async () => {
      await ok(
        call('put', `${C}/routes/text.generate`, owner.token, {
          primaryModel: 'openai/gpt-4.1-nano',
          fallbackModels: ['google/gemini-2.5-flash-lite'],
          profile: 'ECONOMY',
          providerOnly: ['groq'],
          maxPromptPerMillion: 1,
          maxOutputTokens: 300,
          reason: REASON,
        }),
      );
      await ok(gen(a.ws, a.token));
      const body = chatCalls().at(-1)!.body;
      expect(body.model).toBe('openai/gpt-4.1-nano');
      expect(body.provider).toMatchObject({
        only: ['groq'],
        sort: 'price',
        max_price: { prompt: 1 },
      });
      expect(body.max_completion_tokens).toBe(300);
      or.fail.set('openai/gpt-4.1-nano', [503, 503, 503]);
      const r = await ok(gen(a.ws, a.token));
      expect(r.meta).toMatchObject({ model: 'google/gemini-2.5-flash-lite', fallbackUsed: true });
      or.fail.clear();
    });

    it('drops models above a price ceiling and models an administrator switched off', async () => {
      await ok(
        call('put', `${C}/routes/text.generate`, owner.token, {
          primaryModel: 'anthropic/premium-model',
          fallbackModels: ['openai/gpt-4.1-nano'],
          maxPromptPerMillion: 0.5,
          reason: REASON,
        }),
      );
      expect((await ok(gen(a.ws, a.token))).meta.model).toBe('openai/gpt-4.1-nano');
      await ok(
        call('put', `${C}/models/openai/gpt-4.1-nano`, owner.token, {
          enabled: false,
          reason: REASON,
        }),
      );
      expect((await ok(gen(a.ws, a.token))).meta.model).toBe('openai/gpt-oss-20b');
      await ok(
        call('put', `${C}/models/openai/gpt-4.1-nano`, owner.token, {
          enabled: true,
          tier: 'ECONOMY',
          reason: REASON,
        }),
      );
      await ok(call('delete', `${C}/routes/text.generate`, owner.token, { reason: REASON }));
      expect((await ok(gen(a.ws, a.token))).meta.model).toBe('openai/gpt-oss-20b');
    });

    it('refuses routes to models that are not available', async () => {
      expect(
        await err(
          call('put', `${C}/routes/text.generate`, owner.token, {
            primaryModel: 'openai/whisper-large-v3',
            reason: REASON,
          }),
        ),
      ).toEqual([400, 'AI_CONTROL_INVALID']);
    });

    it('raises an unavailable-model alert and closes it when the model is back', async () => {
      await ok(
        call('put', `${C}/routes/text.summarize`, owner.token, {
          primaryModel: 'meta-llama/llama-3.1-8b-instruct',
          reason: REASON,
        }),
      );
      or.dropModel = 'meta-llama/llama-3.1-8b-instruct';
      await ok(call('post', `${C}/models/sync`, owner.token));
      let alerts = await ok(
        call('get', `${C}/alerts?kind=MODEL_UNAVAILABLE&status=OPEN`, owner.token),
      );
      expect(alerts.map((x: any) => x.data.model)).toContain('meta-llama/llama-3.1-8b-instruct');
      or.dropModel = null;
      await ok(call('post', `${C}/models/sync`, owner.token));
      alerts = await ok(call('get', `${C}/alerts?kind=MODEL_UNAVAILABLE&status=OPEN`, owner.token));
      expect(alerts).toHaveLength(0);
      await ok(call('delete', `${C}/routes/text.summarize`, owner.token, { reason: REASON }));
    });
  });

  // ==============================================================================================================
  describe('feature controls', () => {
    afterAll(clearControl);

    it('denies a feature group by plan, and the module screens (AI Ideas) show it as unavailable', async () => {
      const ex = await ok(
        call('get', `${C}/explain?workspaceId=${a.ws}&userId=${a.userId}`, owner.token),
      );
      const plan = ex.subject.planCode;
      expect(plan).toBeTruthy();
      await ok(
        call('put', `${C}/policies`, owner.token, {
          featureRule: 'ideas',
          scopeType: 'PLAN',
          scopeId: plan,
          effect: 'DENY',
          reason: REASON,
        }),
      );
      const ctx = await ok(call('get', `/workspaces/${a.ws}/ai/ideas/context`, a.token));
      expect(Object.values(ctx.features).every((f: any) => !f.available)).toBe(true);
      expect(String((Object.values(ctx.features)[0] as any).reason)).toMatch(/not available/);
      // Text features are unaffected
      await ok(gen(a.ws, a.token));
    });

    it('lets a USER rule make an exception to a platform-wide deny', async () => {
      await ok(
        call('put', `${C}/policies`, owner.token, {
          featureRule: 'text',
          scopeType: 'GLOBAL',
          effect: 'DENY',
          reason: REASON,
        }),
      );
      expect(await err(gen(a.ws, a.token))).toEqual([403, 'AI_DISABLED']);
      await ok(
        call('put', `${C}/policies`, owner.token, {
          featureRule: 'text.generate',
          scopeType: 'USER',
          scopeId: a.userId,
          effect: 'ALLOW',
          reason: REASON,
        }),
      );
      await ok(gen(a.ws, a.token));
      expect(await err(gen(a.ws, member.token))).toEqual([403, 'AI_DISABLED']);
      const row = await last({ workspaceId: a.ws, userId: member.userId });
      expect(row).toMatchObject({ status: 'REJECTED', errorCode: 'AI_DISABLED' });
      await prisma.aiFeaturePolicy.deleteMany({ where: { ownerType: 'PLATFORM' } });
    });

    it('lets a platform administrator narrow features by role and member inside one workspace only', async () => {
      await ok(
        call('put', `${C}/workspaces/${a.ws}/rules`, owner.token, {
          reason: REASON,
          featureRule: 'text',
          scopeType: 'ROLE',
          scopeId: 'MEMBER',
          effect: 'DENY',
        }),
      );
      expect(await err(gen(a.ws, member.token))).toEqual([403, 'AI_DISABLED']);
      await ok(gen(a.ws, manager.token));
      await ok(gen(b.ws, b.token)); // Beta untouched
      // a member exception inside the workspace
      await ok(
        call('put', `${C}/workspaces/${a.ws}/rules`, owner.token, {
          reason: REASON,
          featureRule: 'text.generate',
          scopeType: 'USER',
          scopeId: member.userId,
          effect: 'ALLOW',
        }),
      );
      await ok(gen(a.ws, member.token));
      // cannot target someone outside the workspace, nor a plan or global scope
      expect(
        await err(
          call('put', `${C}/workspaces/${a.ws}/rules`, owner.token, {
            reason: REASON,
            featureRule: 'text',
            scopeType: 'USER',
            scopeId: b.userId,
            effect: 'DENY',
          }),
        ),
      ).toEqual([400, 'AI_CONTROL_INVALID']);
      expect(
        await err(
          call('put', `${C}/workspaces/${a.ws}/rules`, owner.token, {
            reason: REASON,
            featureRule: 'text',
            scopeType: 'GLOBAL',
            effect: 'DENY',
          }),
        ),
      ).toEqual([400, 'AI_CONTROL_INVALID']);
    });

    it('keeps workspace rules from re-allowing what the platform denies', async () => {
      await ok(
        call('put', `${C}/policies`, owner.token, {
          featureRule: 'text.generate',
          scopeType: 'WORKSPACE',
          scopeId: a.ws,
          effect: 'DENY',
          reason: REASON,
        }),
      );
      expect(await err(gen(a.ws, member.token))).toEqual([403, 'AI_DISABLED']);
      const control = await ok(call('get', W(a.ws), a.token));
      expect(control.canManage).toBe(true);
      await prisma.aiFeaturePolicy.deleteMany({ where: { ownerType: 'PLATFORM' } });
    });

    it('keeps workspace AI configuration read-only and isolated', async () => {
      const rule = { featureRule: 'text', scopeType: 'ROLE', scopeId: 'MEMBER', effect: 'DENY' };
      // Owners and members alike: configuration belongs to the platform
      for (const t of [a.token, member.token])
        expect(await err(call('put', `${W(a.ws)}/rules`, t, rule))).toEqual([
          403,
          'AI_MANAGED_BY_PLATFORM',
        ]);
      expect(
        await err(
          call('post', `${W(a.ws)}/limits`, a.token, {
            name: 'Mine',
            scopeType: 'WORKSPACE',
            metric: 'REQUESTS',
            period: 'DAY',
            limitValue: 1000,
          }),
        ),
      ).toEqual([403, 'AI_MANAGED_BY_PLATFORM']);
      expect(
        await err(call('put', `/workspaces/${a.ws}/ai/settings`, a.token, { enabled: false })),
      ).toEqual([403, 'AI_MANAGED_BY_PLATFORM']);
      expect(
        await err(call('put', `/workspaces/${a.ws}/ai/key`, a.token, { apiKey: KEY_1 })),
      ).toEqual([403, 'AI_MANAGED_BY_PLATFORM']);
      expect((await err(call('get', W(a.ws), b.token)))[0]).toBe(403);
      // A rule of one workspace cannot be removed through another workspace's path
      const id = (await prisma.aiFeaturePolicy.findFirstOrThrow({ where: { workspaceId: a.ws } }))
        .id;
      expect(
        (
          await err(
            call('delete', `${C}/workspaces/${b.ws}/rules/${id}?reason=wrong%20one`, owner.token),
          )
        )[0],
      ).toBe(404);
      expect(await prisma.aiFeaturePolicy.count({ where: { id } })).toBe(1);
      // Workspace users never reach the platform endpoints
      expect(
        (
          await err(
            call('put', `${C}/workspaces/${a.ws}/rules`, a.token, { ...rule, reason: REASON }),
          )
        )[0],
      ).toBe(403);
    });
  });

  // ==============================================================================================================
  describe('limits and budgets', () => {
    afterAll(clearControl);

    it('stops a member at a hard per-day request limit with a clear message, and only that member', async () => {
      await ok(
        call('post', `${C}/limits`, owner.token, {
          name: 'Daily cap',
          scopeType: 'USER',
          scopeId: member.userId,
          metric: 'REQUESTS',
          period: 'DAY',
          limitValue: 0,
          reason: REASON,
        }),
      );
      const res = await gen(a.ws, member.token);
      expect([res.status, res.body.error?.code]).toEqual([429, 'AI_QUOTA_EXCEEDED']);
      expect(res.body.error.message || res.body.error.detail).toMatch(/Daily cap/);
      await ok(gen(a.ws, a.token));
      const alerts = await ok(call('get', `${C}/alerts?kind=QUOTA_REACHED`, owner.token));
      expect(alerts.length).toBeGreaterThan(0);
      await prisma.aiLimitPolicy.deleteMany();
    });

    it('counts a workspace-owned limit across members of that workspace only', async () => {
      const used = await prisma.aiRequest.count({
        where: {
          workspaceId: a.ws,
          status: { notIn: ['REJECTED', 'CACHED'] },
          createdAt: { gte: new Date(new Date().toISOString().slice(0, 10)) },
        },
      });
      await ok(
        call('post', `${C}/workspaces/${a.ws}/limits`, owner.token, {
          reason: REASON,
          name: 'Team day',
          scopeType: 'WORKSPACE',
          metric: 'REQUESTS',
          period: 'DAY',
          limitValue: used + 2,
        }),
      );
      await ok(gen(a.ws, a.token));
      await ok(gen(a.ws, manager.token));
      expect(await err(gen(a.ws, member.token))).toEqual([429, 'AI_QUOTA_EXCEEDED']);
      await ok(gen(b.ws, b.token));
      const mine = await ok(call('get', `${W(a.ws)}/my-limits`, member.token));
      expect(mine[0]).toMatchObject({ name: 'Team day', remaining: 0, percent: 100 });
      await prisma.aiLimitPolicy.deleteMany();
    });

    it('limits audio minutes for speech-to-text', async () => {
      await ok(
        call('post', `${C}/limits`, owner.token, {
          name: 'Voice',
          scopeType: 'GLOBAL',
          perMember: true,
          metric: 'AUDIO_MINUTES',
          period: 'DAY',
          limitValue: 0.05,
          reason: REASON,
        }),
      );
      const audio = pcmWav(2).toString('base64');
      await ok(
        call('post', `/workspaces/${a.ws}/ai/transcribe`, a.token, {
          audioBase64: audio,
          vocabulary: `v${++seq}`,
        }),
      );
      expect(
        await err(
          call('post', `/workspaces/${a.ws}/ai/transcribe`, a.token, {
            audioBase64: pcmWav(2.5).toString('base64'),
          }),
        ),
      ).toEqual([429, 'AI_QUOTA_EXCEEDED']);
      await prisma.aiLimitPolicy.deleteMany();
    });

    it('raises a soft-limit alert without refusing', async () => {
      await ok(
        call('post', `${C}/limits`, owner.token, {
          name: 'Soft cost',
          scopeType: 'WORKSPACE',
          scopeId: a.ws,
          metric: 'COST_USD',
          period: 'MONTH',
          limitValue: 0.00001,
          enforcement: 'SOFT',
          reason: REASON,
        }),
      );
      await ok(gen(a.ws, a.token));
      const alerts = await ok(
        call('get', `${C}/alerts?kind=QUOTA_REACHED&workspaceId=${a.ws}`, owner.token),
      );
      expect(
        alerts.some((x: any) => /Soft cost/.test(x.message) && /soft limit/.test(x.message)),
      ).toBe(true);
      await prisma.aiLimitPolicy.deleteMany();
    });

    it('refuses at budget exhaustion and raises threshold and exhausted alerts', async () => {
      const spent = async () =>
        Number(
          (
            await prisma.aiRequest.aggregate({
              where: { workspaceId: b.ws },
              _sum: { costNanos: true },
            })
          )._sum.costNanos || 0n,
        ) / 1e9;
      // A small output cap keeps the reservation close to the real cost
      await ok(
        call('put', `${C}/routes/text.generate`, owner.token, {
          maxOutputTokens: 16,
          reason: REASON,
        }),
      );
      await ok(
        call('put', `${C}/settings`, owner.token, {
          budgetAlertPercents: [20, 100],
          reason: REASON,
        }),
      );
      const s0 = await spent();
      await ok(
        call('put', `${C}/workspaces/${b.ws}/settings`, owner.token, {
          reason: REASON,
          monthlyBudgetUsd: Math.ceil((s0 + 0.0001) * 1e6) / 1e6,
        }),
      );
      await ok(gen(b.ws, b.token));
      expect(
        await prisma.aiAlert.count({ where: { workspaceId: b.ws, kind: 'BUDGET_THRESHOLD' } }),
      ).toBe(1);
      // Budget now equal to what is spent: the next request cannot reserve anything
      await ok(
        call('put', `${C}/workspaces/${b.ws}/settings`, owner.token, {
          reason: REASON,
          monthlyBudgetUsd: Math.ceil((await spent()) * 1e6) / 1e6,
        }),
      );
      expect(await err(gen(b.ws, b.token))).toEqual([402, 'AI_BUDGET_EXCEEDED']);
      expect((await last({ workspaceId: b.ws })).errorCode).toBe('AI_BUDGET_EXCEEDED');
      const exhausted = await ok(
        call('get', `${C}/alerts?kind=BUDGET_EXHAUSTED&workspaceId=${b.ws}`, owner.token),
      );
      expect(exhausted).toHaveLength(1);
      await err(gen(b.ws, b.token));
      expect(
        await prisma.aiAlert.count({ where: { workspaceId: b.ws, kind: 'BUDGET_EXHAUSTED' } }),
      ).toBe(1);
      const wsAlerts = (await ok(call('get', W(b.ws), b.token))).alerts;
      expect(wsAlerts.map((x: any) => x.kind)).toEqual(
        expect.arrayContaining(['BUDGET_THRESHOLD', 'BUDGET_EXHAUSTED']),
      );
      await ok(
        call('put', `${C}/workspaces/${b.ws}/settings`, owner.token, {
          monthlyBudgetUsd: 5,
          reason: REASON,
        }),
      );
      await ok(
        call('put', `${C}/settings`, owner.token, {
          budgetAlertPercents: [80, 100],
          reason: REASON,
        }),
      );
      await ok(call('delete', `${C}/routes/text.generate`, owner.token, { reason: REASON }));
      await ok(gen(b.ws, b.token));
    });
  });

  // ==============================================================================================================
  describe('credits, billing accuracy and add-ons', () => {
    let usage: (ws: string) => Promise<any[]>;
    beforeAll(() => {
      usage = (ws) =>
        prisma.aiCreditEntry.findMany({
          where: { workspaceId: ws },
          orderBy: { createdAt: 'asc' },
        });
    });
    afterAll(clearControl);

    it('refuses AI in CREDITS mode without credit, and charges nothing in BUDGET mode', async () => {
      await ok(gen(a.ws, a.token));
      expect(
        await prisma.aiCreditEntry.count({ where: { workspaceId: a.ws, entryType: 'USAGE' } }),
      ).toBe(0);
      await ok(
        call('put', `${C}/credits/${a.ws}/options`, owner.token, {
          modeOverride: 'CREDITS',
          reason: REASON,
        }),
      );
      expect(await err(gen(a.ws, a.token))).toEqual([402, 'AI_CREDITS_EXHAUSTED']);
    });

    it('adjusts credits once per idempotency key and debits each request exactly once with markup', async () => {
      const body = { amountUsd: 1, idempotencyKey: 'grant-alpha-0001', reason: REASON };
      await ok(call('post', `${C}/credits/${a.ws}/adjust`, owner.token, body));
      const again = await ok(call('post', `${C}/credits/${a.ws}/adjust`, owner.token, body));
      expect(again.duplicate).toBe(true);
      expect(again.balanceUsd).toBe(1);
      await ok(
        call('put', `${C}/settings`, owner.token, { defaultMarkupBps: 1500, reason: REASON }),
      );
      const r = await ok(gen(a.ws, a.token));
      const entry = await prisma.aiCreditEntry.findUniqueOrThrow({
        where: { requestId: r.meta.requestId },
      });
      expect(entry).toMatchObject({
        entryType: 'USAGE',
        amountNanos: -23000n,
        costNanos: 20000n,
        markupBps: 1500,
      });
      // Settling the same request again (retries, double hooks) never charges twice
      const results = await Promise.all(
        [1, 2, 3, 4].map(() => credits.debitRequest(r.meta.requestId)),
      );
      expect(results.every((x: string) => x === 'DUPLICATE')).toBe(true);
      expect(await prisma.aiCreditEntry.count({ where: { requestId: r.meta.requestId } })).toBe(1);
      const sum = await ok(call('get', `${W(a.ws)}/credits`, a.token));
      expect(sum.summary.balanceUsd).toBeCloseTo(1 - 0.000023, 9);
    });

    it('stays consistent under concurrent requests: never negative, one debit per finished request', async () => {
      await ok(call('put', `${C}/settings`, owner.token, { defaultMarkupBps: 0, reason: REASON }));
      const acc = await prisma.aiCreditAccount.findUniqueOrThrow({ where: { workspaceId: a.ws } });
      // Leave about three reservations' worth (~0.00083 USD each) of credit
      await ok(
        call('post', `${C}/credits/${a.ws}/adjust`, owner.token, {
          amountUsd: -(Number(acc.purchasedNanos) / 1e9 - 0.0026),
          idempotencyKey: 'trim-alpha-0001',
          reason: REASON,
        }),
      );
      or.delayMs = 150;
      const res = await Promise.all(Array.from({ length: 10 }, () => gen(a.ws, a.token)));
      or.delayMs = 0;
      const okCount = res.filter((x: any) => x.status === 201 || x.status === 200).length;
      const refused = res.filter((x: any) => x.body?.error?.code === 'AI_CREDITS_EXHAUSTED').length;
      expect(okCount + refused).toBe(10);
      expect(okCount).toBeGreaterThan(0);
      expect(refused).toBeGreaterThan(0);
      const after = await prisma.aiCreditAccount.findUniqueOrThrow({
        where: { workspaceId: a.ws },
      });
      expect(
        after.purchasedNanos >= 0n && after.includedNanos >= 0n && after.trialNanos >= 0n,
      ).toBe(true);
      const entries = await usage(a.ws);
      const total = entries.reduce((s, e) => s + e.amountNanos, 0n);
      expect(total).toBe(after.includedNanos + after.trialNanos + after.purchasedNanos);
      expect(entries.at(-1)!.balanceAfterNanos).toBe(total);
      const succeeded = await prisma.aiRequest.findMany({
        where: { workspaceId: a.ws, status: 'SUCCESS', keySource: 'PLATFORM' },
        select: { id: true },
      });
      const debited = new Set(
        entries.filter((e) => e.entryType === 'USAGE').map((e) => e.requestId),
      );
      const since = entries.find((e) => e.entryType === 'ADJUSTMENT')!.createdAt;
      const recent = await prisma.aiRequest.count({
        where: { workspaceId: a.ws, status: 'SUCCESS', createdAt: { gte: since } },
      });
      expect(debited.size).toBe(recent);
      expect(succeeded.length).toBeGreaterThanOrEqual(recent);
    });

    it('grants included monthly and trial credits per plan, once', async () => {
      const ex = await ok(
        call('get', `${C}/explain?workspaceId=${b.ws}&userId=${b.userId}`, owner.token),
      );
      await ok(
        call('put', `${C}/plans/${ex.subject.planCode}`, owner.token, {
          monthlyIncludedUsd: 0.5,
          trialUsd: 0.25,
          trialDays: 7,
          enforceCredits: true,
          reason: REASON,
        }),
      );
      const s1 = await ok(call('get', `${W(b.ws)}/credits`, b.token));
      expect(s1.summary).toMatchObject({
        mode: 'CREDITS',
        balanceUsd: 0.75,
        buckets: { includedUsd: 0.5, trialUsd: 0.25, purchasedUsd: 0 },
      });
      const s2 = await ok(call('get', `${W(b.ws)}/credits`, b.token));
      expect(s2.entries.items.filter((e: any) => /GRANT/.test(e.entryType))).toHaveLength(2);
      await ok(gen(b.ws, b.token));
      const s3 = await ok(call('get', `${W(b.ws)}/credits`, b.token));
      expect(s3.summary.buckets.includedUsd).toBeCloseTo(0.5 - 0.00002, 9);
      expect(s3.summary.buckets.trialUsd).toBe(0.25);
      // Trial expiry
      await prisma.aiCreditAccount.update({
        where: { workspaceId: b.ws },
        data: { trialExpiresAt: new Date(Date.now() - 1000) },
      });
      const s4 = await ok(call('get', `${W(b.ws)}/credits`, b.token));
      expect(s4.summary.buckets.trialUsd).toBe(0);
      expect(s4.entries.items[0].entryType).toBe('TRIAL_EXPIRY');
      await ok(
        call('put', `${C}/plans/${ex.subject.planCode}`, owner.token, {
          monthlyIncludedUsd: 0,
          trialUsd: 0,
          trialDays: 7,
          enforceCredits: false,
          reason: REASON,
        }),
      );
    });

    it('sells add-ons by request with manual approval that grants exactly once', async () => {
      const plan = await ok(
        call('post', `${C}/addons`, owner.token, {
          code: 'starter-pack',
          name: 'Starter pack',
          creditsUsd: 2,
          price: 199,
          status: 'PUBLISHED',
          reason: REASON,
        }),
      );
      const listing = await ok(call('get', `${W(a.ws)}/addons`, a.token));
      expect(listing.plans.map((p: any) => p.code)).toContain('starter-pack');
      expect(
        (
          await err(
            call('post', `${W(a.ws)}/addons/request`, member.token, { addonPlanId: plan.id }),
          )
        )[0],
      ).toBe(403);
      const order = await ok(
        call('post', `${W(a.ws)}/addons/request`, a.token, {
          addonPlanId: plan.id,
          note: 'For the sales team',
        }),
      );
      const before = (await ok(call('get', `${W(a.ws)}/credits`, a.token))).summary.balanceUsd;
      const decisions = await Promise.all([
        call('post', `${C}/addon-orders/${order.id}/decision`, owner.token, {
          decision: 'APPROVED',
          reason: REASON,
        }),
        call('post', `${C}/addon-orders/${order.id}/decision`, owner.token, {
          decision: 'APPROVED',
          reason: REASON,
        }),
      ]);
      expect(decisions.map((d: any) => d.status).sort()).toEqual([201, 409]);
      const afterBal = (await ok(call('get', `${W(a.ws)}/credits`, a.token))).summary.balanceUsd;
      expect(afterBal - before).toBeCloseTo(2, 9);
      expect(
        await prisma.aiCreditEntry.count({ where: { idempotencyKey: `addon:${order.id}` } }),
      ).toBe(1);
    });

    it('corrects a debit made on an estimate once OpenRouter reports the real cost, once', async () => {
      or.omitCost = true;
      const r = await ok(gen(a.ws, a.token));
      or.omitCost = false;
      const row = await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } });
      expect(row.costSource).toBe('ESTIMATED');
      const debit = await prisma.aiCreditEntry.findUniqueOrThrow({ where: { requestId: row.id } });
      expect(debit.costNanos).toBe(row.costNanos);
      await ok(call('post', '/platform/ai/reconcile', owner.token));
      expect((await prisma.aiRequest.findUniqueOrThrow({ where: { id: row.id } })).costNanos).toBe(
        50000n,
      );
      expect((await ok(call('post', `${C}/upkeep`, owner.token))).creditCorrections).toBe(1);
      expect((await ok(call('post', `${C}/upkeep`, owner.token))).creditCorrections).toBe(0);
      const adj = await prisma.aiCreditEntry.findMany({
        where: { idempotencyKey: { startsWith: `adj:${row.id}:` } },
      });
      expect(adj).toHaveLength(1);
      expect(-debit.amountNanos - adj[0].amountNanos).toBe(50000n);
    });

    it('does not charge credits for requests on a workspace’s own key', async () => {
      await ok(
        call('put', `${C}/workspaces/${b.ws}/key`, owner.token, { apiKey: KEY_1, reason: REASON }),
      );
      await ok(
        call('put', `${C}/credits/${b.ws}/options`, owner.token, {
          modeOverride: 'CREDITS',
          reason: REASON,
        }),
      );
      const r = await ok(gen(b.ws, b.token));
      expect(r.meta.keySource).toBe('WORKSPACE');
      expect(await prisma.aiCreditEntry.count({ where: { requestId: r.meta.requestId } })).toBe(0);
      await ok(call('delete', `${C}/workspaces/${b.ws}/key?reason=done%20testing`, owner.token));
    });
  });

  // ==============================================================================================================
  describe('pricing, billing engine and the workspace billing view', () => {
    const B = (ws: string) => `/workspaces/${ws}/ai/billing`;
    const options = (ws: string, body: object) =>
      ok(call('put', `${C}/credits/${ws}/options`, owner.token, { ...body, reason: REASON }));
    const grant = (ws: string, usd: number, key: string) =>
      ok(
        call('post', `${C}/credits/${ws}/adjust`, owner.token, {
          amountUsd: usd,
          idempotencyKey: key,
          reason: REASON,
        }),
      );
    const INTERNAL =
      /"(costUsd|costInr|markupBps|fixedFeeUsd|rateBps|platformCostUsd|estimatedUsd|grossMarginUsd|promptPrice|apiKey)"/;
    let charged: any;
    afterAll(async () => {
      await clearControl();
      await prisma.aiCreditAccount.updateMany({
        data: {
          unlimited: false,
          markupBpsOverride: null,
          fixedFeeNanosOverride: null,
          featureRatesJson: '{}',
        },
      });
      await ok(
        call('put', `${C}/settings`, owner.token, {
          fixedFeeUsd: 0,
          featureRates: {},
          reason: REASON,
        }),
      );
    });

    it('charges cost plus markup, a fee and the feature rate once, and keeps provider cost from the workspace', async () => {
      await ok(
        call('put', `${C}/settings`, owner.token, {
          defaultMarkupBps: 1000,
          fixedFeeUsd: 0.000001,
          featureRates: { text: 20000 },
          reason: REASON,
        }),
      );
      await options(a.ws, { modeOverride: 'CREDITS' });
      await grant(a.ws, 1, 'pricing-grant-0001');
      const r = await ok(gen(a.ws, a.token));
      // (20 000 × 1.10 + 1 000) × 2 = 46 000 nanos
      const entry = await prisma.aiCreditEntry.findUniqueOrThrow({
        where: { requestId: r.meta.requestId },
      });
      expect(entry).toMatchObject({
        entryType: 'USAGE',
        amountNanos: -46_000n,
        costNanos: 20_000n,
        markupBps: 1000,
        fixedFeeNanos: 1_000n,
        rateBps: 20000,
      });
      const row = await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } });
      expect(row).toMatchObject({
        chargedNanos: 46_000n,
        billingMode: 'CREDITS',
        costNanos: 20_000n,
      });
      expect(r.meta.costUsd).toBeUndefined();
      charged = entry;
      // The workspace sees charges, never costs, prices or markups
      const view = await ok(call('get', B(a.ws), a.token));
      expect(view.billing).toMatchObject({ mode: 'CREDITS', unlimited: false });
      expect(view.thisMonth.chargedUsd).toBeGreaterThanOrEqual(0.000046);
      expect(view.credits.balanceUsd).toBeGreaterThan(0);
      const usage = await ok(call('get', `${B(a.ws)}/usage`, a.token));
      const activity = await ok(call('get', `${B(a.ws)}/activity`, a.token));
      const credits = await ok(call('get', `${B(a.ws)}/credits`, a.token));
      const control = await ok(call('get', `${W(a.ws)}/credits`, a.token));
      for (const body of [view, usage, activity, credits, control])
        expect(JSON.stringify(body)).not.toMatch(INTERNAL);
      expect(activity.items.find((i: any) => i.id === r.meta.requestId).chargedUsd).toBe(0.000046);
      // Platform administrators see both sides
      const admin = await ok(call('get', `${C}/credits/${a.ws}`, owner.token));
      expect(admin.entries.items.find((e: any) => e.requestId === r.meta.requestId)).toMatchObject({
        costUsd: 0.00002,
        markupBps: 1000,
        amountUsd: -0.000046,
      });
    });

    it('lets one workspace have its own pricing, field by field', async () => {
      await options(a.ws, { markupBps: 0, featureRates: { '*': 10000 } });
      const r = await ok(gen(a.ws, a.token));
      const e = await prisma.aiCreditEntry.findUniqueOrThrow({
        where: { requestId: r.meta.requestId },
      });
      // No markup, the platform fee still applies, rate 1×: 20 000 + 1 000
      expect(e.amountNanos).toBe(-21_000n);
      const detail = await ok(call('get', `${C}/workspaces/${a.ws}`, owner.token));
      expect(detail.account.overrides).toMatchObject({ markupBps: 0, fixedFeeUsd: null });
    });

    it('refunds a charge once, back to where it came from', async () => {
      const before = (await ok(call('get', `${C}/credits/${a.ws}`, owner.token))).summary
        .balanceUsd;
      await ok(
        call('post', `${C}/credits/refund`, owner.token, { entryId: charged.id, reason: REASON }),
      );
      const after = (await ok(call('get', `${C}/credits/${a.ws}`, owner.token))).summary.balanceUsd;
      expect(Math.round((after - before) * 1e9)).toBe(46_000);
      expect(
        await err(
          call('post', `${C}/credits/refund`, owner.token, { entryId: charged.id, reason: REASON }),
        ),
      ).toEqual([409, 'AI_REFUND_DUPLICATE']);
      const refund = await prisma.aiCreditEntry.findFirstOrThrow({
        where: { refundOf: charged.id },
      });
      expect(refund).toMatchObject({ entryType: 'REFUND', amountNanos: 46_000n });
      // The ledger is append-only
      await expect(
        prisma.aiCreditEntry.update({ where: { id: refund.id }, data: { reason: 'edited' } }),
      ).rejects.toThrow(/append-only/);
      const fin = await ok(call('get', `${C}/analytics/financials`, owner.token));
      const db = await prisma.aiRequest.aggregate({ _sum: { chargedNanos: true } });
      expect(Math.round(fin.chargedUsd * 1e9)).toBe(Number(db._sum.chargedNanos));
      expect(Math.round(fin.refundsUsd * 1e9)).toBe(46_000);
      expect(fin.revenueUsd).toBeCloseTo(fin.chargedUsd - fin.refundsUsd, 9);
    });

    it('bills a postpaid workspace on the ledger without touching its balance, invoiced once per month', async () => {
      await options(b.ws, { modeOverride: 'USAGE' });
      const r1 = await ok(gen(b.ws, b.token));
      await ok(gen(b.ws, b.token));
      const e1 = await prisma.aiCreditEntry.findUniqueOrThrow({
        where: { requestId: r1.meta.requestId },
      });
      expect(e1).toMatchObject({ bucket: 'POSTPAID', entryType: 'USAGE' });
      // The prepaid balance is untouched: every postpaid entry records the same balance
      const acc = await prisma.aiCreditAccount.findUniqueOrThrow({ where: { workspaceId: b.ws } });
      const balance = acc.purchasedNanos + acc.includedNanos + acc.trialNanos;
      const post = await prisma.aiCreditEntry.findMany({
        where: { workspaceId: b.ws, bucket: 'POSTPAID' },
      });
      expect(post.length).toBe(2);
      expect(post.every((e) => e.balanceAfterNanos === balance)).toBe(true);
      const month = new Date().toISOString().slice(0, 7);
      const inv = await ok(
        call('post', `${C}/billing/usage-invoice`, owner.token, {
          workspaceId: b.ws,
          month,
          currency: 'USD',
          reason: REASON,
        }),
      );
      expect(inv.invoiceNumber).toBeTruthy();
      expect(
        await err(
          call('post', `${C}/billing/usage-invoice`, owner.token, {
            workspaceId: b.ws,
            month,
            currency: 'USD',
            reason: REASON,
          }),
        ),
      ).toEqual([409, 'AI_INVOICE_EXISTS']);
      const list = await ok(call('get', `${B(b.ws)}/invoices`, b.token));
      expect(list.items.map((i: any) => i.id)).toContain(inv.id);
      const pdf = await raw('get', `/workspaces/${b.ws}/billing/invoices/${inv.id}/pdf`, b.token);
      expect([pdf.status, pdf.headers['content-type']]).toEqual([200, 'application/pdf']);
      // Alpha cannot see Beta's invoices or billing
      expect((await err(call('get', `${B(b.ws)}/invoices`, a.token)))[0]).toBe(403);
    });

    it('lets an unlimited workspace past platform and plan limits and credits, but not its own exceptions', async () => {
      await options(a.ws, { modeOverride: 'CREDITS', unlimited: true });
      const acc = await prisma.aiCreditAccount.findUniqueOrThrow({ where: { workspaceId: a.ws } });
      if (acc.purchasedNanos > 0n)
        await grant(a.ws, -Number(acc.purchasedNanos) / 1e9, 'unl-drain-0001');
      await ok(
        call('post', `${C}/limits`, owner.token, {
          name: 'Nobody',
          scopeType: 'GLOBAL',
          metric: 'REQUESTS',
          period: 'DAY',
          limitValue: 0,
          reason: REASON,
        }),
      );
      await ok(gen(a.ws, a.token));
      expect(await err(gen(b.ws, b.token))).toEqual([429, 'AI_QUOTA_EXCEEDED']);
      await ok(
        call('post', `${C}/workspaces/${a.ws}/limits`, owner.token, {
          name: 'Alpha own cap',
          scopeType: 'WORKSPACE',
          metric: 'REQUESTS',
          period: 'DAY',
          limitValue: 0,
          reason: REASON,
        }),
      );
      expect(await err(gen(a.ws, a.token))).toEqual([429, 'AI_QUOTA_EXCEEDED']);
      await prisma.aiLimitPolicy.deleteMany();
      await options(a.ws, { unlimited: false });
    });

    it('takes credit requests from owners only, and approval grants once with a paid invoice and a notification', async () => {
      expect(
        await err(
          call('post', `${B(a.ws)}/requests`, member.token, {
            kind: 'CREDITS',
            message: 'Need more',
            creditsUsd: 2,
          }),
        ),
      ).toEqual([403, 'AI_FORBIDDEN']);
      expect((await err(call('get', B(a.ws), member.token)))[0]).toBe(403);
      const req = await ok(
        call('post', `${B(a.ws)}/requests`, a.token, {
          kind: 'CREDITS',
          message: 'Launch week',
          creditsUsd: 2,
          paymentReference: 'UTR123',
        }),
      );
      expect(req).toMatchObject({ status: 'PENDING', creditsUsd: 2 });
      expect((await err(call('get', `${B(a.ws)}/requests`, b.token)))[0]).toBe(403);
      const decided = await ok(
        call('post', `${C}/billing-requests/${req.id}/decision`, owner.token, {
          decision: 'APPROVED',
          invoiceAmount: 200,
          invoiceCurrency: 'INR',
          reason: REASON,
        }),
      );
      expect(decided).toMatchObject({ status: 'APPROVED', grantedCreditsUsd: 2 });
      expect(
        await err(
          call('post', `${C}/billing-requests/${req.id}/decision`, owner.token, {
            decision: 'APPROVED',
            reason: REASON,
          }),
        ),
      ).toEqual([409, 'AI_REQUEST_DECIDED']);
      expect(
        await prisma.aiCreditEntry.count({ where: { idempotencyKey: `request:${req.id}` } }),
      ).toBe(1);
      const inv = await prisma.workspaceInvoice.findUniqueOrThrow({
        where: { id: decided.invoiceId },
      });
      expect(inv).toMatchObject({ status: 'PAID', amountCents: 20000, currency: 'INR' });
      const notes = await prisma.notification.findMany({
        where: { recipientUserId: a.userId, workspaceId: a.ws },
        select: { type: true, title: true },
      });
      expect(JSON.stringify(notes)).toMatch(
        /ai\.(credits_added|billing_request_decided)|AI (credits added|request approved)/,
      );
    });

    it('raises a limit for one workspace through an approved request, replacing the wider limit there only', async () => {
      const wide = await ok(
        call('post', `${C}/limits`, owner.token, {
          name: 'Weekly requests',
          scopeType: 'GLOBAL',
          metric: 'REQUESTS',
          period: 'WEEK',
          limitValue: 0,
          reason: REASON,
        }),
      );
      const refused = await gen(a.ws, a.token);
      expect([refused.status, refused.body.error.code]).toEqual([429, 'AI_QUOTA_EXCEEDED']);
      expect(refused.body.error.message).toMatch(/per week/);
      const req = await ok(
        call('post', `${B(a.ws)}/requests`, a.token, {
          kind: 'LIMIT_INCREASE',
          message: 'Busy week',
          limitId: wide.id,
          requestedLimitValue: 10_000,
        }),
      );
      await ok(
        call('post', `${C}/billing-requests/${req.id}/decision`, owner.token, {
          decision: 'APPROVED',
          reason: REASON,
        }),
      );
      await ok(gen(a.ws, a.token));
      expect(await err(gen(b.ws, b.token))).toEqual([429, 'AI_QUOTA_EXCEEDED']);
      const view = await ok(call('get', B(a.ws), a.token));
      expect(view.limits.map((l: any) => l.name)).toEqual([
        'Weekly requests (raised for this workspace)',
      ]);
      await prisma.aiLimitPolicy.deleteMany();
    });

    it('counts input tokens per week for a member and says when the quota resets', async () => {
      await ok(
        call('post', `${C}/limits`, owner.token, {
          name: 'Prompt size',
          scopeType: 'USER',
          scopeId: member.userId,
          metric: 'INPUT_TOKENS',
          period: 'WEEK',
          limitValue: 1,
          reason: REASON,
        }),
      );
      const res = await gen(a.ws, member.token);
      expect([res.status, res.body.error.code]).toEqual([429, 'AI_QUOTA_EXCEEDED']);
      const monday = new Date(res.body.error.resetsAt);
      expect(monday.getUTCDay()).toBe(1);
      expect(monday.getTime()).toBeGreaterThan(Date.now());
      await ok(gen(a.ws, a.token));
      await prisma.aiLimitPolicy.deleteMany();
    });

    it('exports CSV: workspaces get charges only, platform administrators also get costs', async () => {
      const ws = await raw('get', `${B(a.ws)}/export?dataset=requests`, a.token);
      expect(ws.status).toBe(200);
      const header = ws.text.split('\r\n')[0];
      expect(header).toContain('chargedUsd');
      expect(header).not.toContain('costUsd');
      const pf = await raw('get', `${C}/analytics/export?dataset=workspaces`, owner.token);
      expect(pf.status).toBe(200);
      expect(pf.text.split('\r\n')[0]).toContain('costUsd');
      expect((await raw('get', `${C}/analytics/export?dataset=workspaces`, a.token)).status).toBe(
        403,
      );
    });

    it('shows a forecast, weekly trends and a workspace list for management', async () => {
      const f = await ok(call('get', `${C}/analytics/forecast`, owner.token));
      expect(f.projectedCostUsd).toBeGreaterThanOrEqual(f.costToDateUsd);
      const trend = await ok(call('get', `${C}/analytics/trend?granularity=week`, owner.token));
      expect(trend.length).toBeGreaterThan(0);
      expect(new Date(`${trend[0].key}T00:00:00Z`).getUTCDay()).toBe(1);
      const list = await ok(call('get', `${C}/workspaces?mode=USAGE`, owner.token));
      expect(list.items.map((w: any) => w.workspaceId)).toEqual([b.ws]);
      expect((await err(call('get', `${C}/workspaces`, a.token)))[0]).toBe(403);
    });
  });

  // ==============================================================================================================
  describe('usage, costs and request logs', () => {
    it('reports totals that match the ledger, by workspace, member, model and feature', async () => {
      const t = await ok(call('get', `${C}/usage`, owner.token));
      const db = await prisma.aiRequest.aggregate({ _sum: { costNanos: true }, _count: true });
      expect(t.requests).toBe(db._count);
      expect(t.costUsd).toBeCloseTo(Number(db._sum.costNanos) / 1e9, 12);
      expect(t.successRate).toBeGreaterThan(0);
      for (const by of ['workspace', 'member', 'model', 'feature', 'day', 'provider']) {
        const rows = await ok(call('get', `${C}/usage/breakdown?by=${by}`, owner.token));
        expect(rows.reduce((s: number, r: any) => s + r.requests, 0)).toBe(db._count);
      }
      const ws = await ok(call('get', `${C}/usage/breakdown?by=workspace`, owner.token));
      expect(ws.map((x: any) => x.label)).toEqual(expect.arrayContaining(['Alpha Co', 'Beta Co']));
    });

    it('shows INR only with a configured rate, using the rate in force at each request', async () => {
      expect((await ok(call('get', `${C}/usage`, owner.token))).costInr).toBeNull();
      await ok(
        call('post', `${C}/fx-rates`, owner.token, {
          rate: 80,
          effectiveFrom: '2020-01-01T00:00:00Z',
          reason: REASON,
        }),
      );
      const t1 = await ok(call('get', `${C}/usage`, owner.token));
      expect(t1.costInr).toBeCloseTo(t1.costUsd * 80, 4);
      await ok(call('post', `${C}/fx-rates`, owner.token, { rate: 90, reason: REASON }));
      await ok(gen(a.ws, a.token));
      const t2 = await ok(call('get', `${C}/usage`, owner.token));
      expect(t2.costInr).toBeCloseTo(
        t1.costInr + 0.00002 * 90 + (t2.costUsd - t1.costUsd - 0.00002) * 90,
        4,
      );
      const log = await ok(call('get', `${C}/requests?limit=1`, owner.token));
      expect(log.items[0].costInr).toBeCloseTo(log.items[0].costUsd * 90, 6);
    });

    it('keeps request logs free of content unless previews are switched on, and then redacted', async () => {
      const r1 = await ok(
        gen(a.ws, a.token, { instruction: 'Email ana@example.com about invoice 99887766' }),
      );
      let log = await ok(call('get', `${C}/requests?limit=5`, owner.token));
      expect(log.items.find((x: any) => x.id === r1.meta.requestId).inputPreview).toBeNull();
      await ok(
        call('put', `${C}/settings`, owner.token, {
          privacy: { storePreviews: true },
          reason: REASON,
        }),
      );
      const r2 = await ok(
        gen(a.ws, a.token, { instruction: 'Email ana@example.com about invoice 99887766' }),
      );
      log = await ok(call('get', `${C}/requests?limit=5`, owner.token));
      const row = log.items.find((x: any) => x.id === r2.meta.requestId);
      expect(row.inputPreview).toContain('[email]');
      expect(row.inputPreview).not.toMatch(/ana@example|99887766/);
      expect(row.outputPreview).not.toMatch(/ana@example/);
      await prisma.aiRequestPayload.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect((await ok(call('post', `${C}/upkeep`, owner.token))).previewsDeleted).toBeGreaterThan(
        0,
      );
      await ok(
        call('put', `${C}/settings`, owner.token, {
          privacy: { storePreviews: false },
          reason: REASON,
        }),
      );
    });

    it('scopes workspace analytics: admins see their workspace, members only themselves', async () => {
      const own = await ok(call('get', `${W(a.ws)}/usage`, a.token));
      const db = await prisma.aiRequest.count({
        where: { workspaceId: a.ws, createdAt: { gte: new Date(Date.now() - 30 * 86400e3) } },
      });
      expect(own.requests).toBe(db);
      const mine = await ok(call('get', `${W(a.ws)}/usage?userId=${a.userId}`, member.token));
      expect(mine.requests).toBe(
        await prisma.aiRequest.count({ where: { workspaceId: a.ws, userId: member.userId } }),
      );
      const log = await ok(call('get', `${W(a.ws)}/requests?limit=100`, member.token));
      expect(log.items.every((x: any) => x.userId === member.userId)).toBe(true);
      const bLog = await ok(call('get', `${W(b.ws)}/requests?limit=100`, b.token));
      expect(bLog.items.every((x: any) => x.workspaceId === b.ws)).toBe(true);
      expect((await err(call('get', `${W(a.ws)}/usage/breakdown?by=workspace`, a.token)))[0]).toBe(
        403,
      );
    });

    it('groups errors for diagnostics', async () => {
      const errors = await ok(call('get', `${C}/errors`, owner.token));
      expect(errors.map((e: any) => e.code)).toEqual(
        expect.arrayContaining(['AI_DISABLED', 'AI_QUOTA_EXCEEDED', 'AI_CREDITS_EXHAUSTED']),
      );
    });
  });

  // ==============================================================================================================
  describe('testing and prompt playground', () => {
    it('runs live smoke tests against the configured endpoint and records each call', async () => {
      const before = await prisma.aiRequest.count({ where: { workspaceId: null } });
      const run = await ok(call('post', `${C}/tests/smoke`, owner.token, {}));
      expect(run.status).toBe('PASSED');
      expect(run.steps.map((s: any) => s.name)).toEqual([
        'OpenRouter key',
        'Model catalog',
        'Text answer',
        'Structured output',
        'Speech-to-text',
      ]);
      expect(await prisma.aiRequest.count({ where: { workspaceId: null } })).toBe(before + 3);
      const runs = await ok(call('get', `${C}/tests?kind=SMOKE`, owner.token));
      expect(runs[0].id).toBe(run.id);
    });

    it('reports a failing step honestly', async () => {
      or.fail.set('openai/gpt-oss-20b', [500]);
      const run = await ok(
        call('post', `${C}/tests/smoke`, owner.token, { includeTranscription: false }),
      );
      or.fail.clear();
      expect(run.status).toBe('PARTIAL');
      expect(run.steps.find((s: any) => s.name === 'Text answer').ok).toBe(false);
    });

    it('compares models on a draft prompt and validates the answers against a schema', async () => {
      const res = await ok(
        call('post', `${C}/playground`, owner.token, {
          templateKey: 'text.generate',
          draft: {
            system: 'You write tasks. {{languageInstruction}}',
            user: 'Make a task: {{instruction}}',
          },
          variables: { instruction: 'plan the launch', languageInstruction: 'Answer in English.' },
          models: ['openai/gpt-oss-20b', 'meta-llama/llama-3.1-8b-instruct'],
          schema: {
            type: 'object',
            properties: { title: { type: 'string' }, priority: { type: 'string' } },
            required: ['title', 'priority'],
            additionalProperties: false,
          },
        }),
      );
      expect(res.steps.map((s: any) => [s.model, s.ok])).toEqual([
        ['openai/gpt-oss-20b', true],
        ['meta-llama/llama-3.1-8b-instruct', false],
      ]);
      expect(res.rendered.user).toContain('plan the launch');
      expect(
        await err(
          call('post', `${C}/playground`, owner.token, {
            templateKey: 'text.generate',
            draft: { system: '', user: 'No variables' },
            variables: {},
            models: ['openai/gpt-oss-20b'],
          }),
        ),
      ).toEqual([400, 'AI_TEMPLATE_INVALID']);
    });

    it('shows an overview built from recorded data', async () => {
      const o = await ok(call('get', `${C}/overview`, owner.token));
      expect(o.enabled).toBe(true);
      expect(o.key.configured).toBe(true);
      expect(o.monthToDate.requests).toBe(await prisma.aiRequest.count());
      expect(o.usdInrRate.rate).toBe(90);
    });
  });

  // ==============================================================================================================
  describe('cross-group switches and provider alerts', () => {
    afterAll(async () => {
      VALID.add(KEY_1);
      VALID.add(KEY_2);
      or.fail.clear();
      await clearControl();
      await platformSettings({ maxRetries: 2 });
    });

    it('splits task help into description improvement and subtasks/checklists, each switchable', async () => {
      const T = `/workspaces/${a.ws}/tasks/ai`;
      const ctx = await ok(call('get', `${T}/context`, a.token));
      expect(Object.keys(ctx.features).sort()).toEqual(['breakdown', 'draft', 'improve', 'voice']);
      expect(Object.values(ctx.features).every((f: any) => f.available)).toBe(true);
      await ok(
        call('put', `${C}/policies`, owner.token, {
          featureRule: 'tasks.ai_assist.breakdown',
          scopeType: 'GLOBAL',
          effect: 'DENY',
          reason: REASON,
        }),
      );
      const after = await ok(call('get', `${T}/context`, a.token));
      expect(after.features.breakdown.available).toBe(false);
      expect(after.features.improve.available).toBe(true);
      expect(after.available).toBe(true);
      expect(
        await err(call('post', `${T}/assist`, a.token, { action: 'checklist', title: 'Launch' })),
      ).toEqual([403, 'AI_DISABLED']);
      const improved = await ok(
        call('post', `${T}/assist`, a.token, { action: 'improve', text: 'call bank tmrw' }),
      );
      expect(improved.text).toContain('Answer from');
      expect((await last({ workspaceId: a.ws, status: 'SUCCESS' })).feature).toBe(
        'tasks.ai_assist.improve',
      );
      // A rule written before the split still covers both parts
      await prisma.aiFeaturePolicy.deleteMany();
      await ok(
        call('put', `${C}/policies`, owner.token, {
          featureRule: 'tasks.ai_assist',
          scopeType: 'GLOBAL',
          effect: 'DENY',
          reason: REASON,
        }),
      );
      expect(
        await err(call('post', `${T}/assist`, a.token, { action: 'improve', text: 'x y' })),
      ).toEqual([403, 'AI_DISABLED']);
      await prisma.aiFeaturePolicy.deleteMany();
    });

    it('turns voice transcription off in every module with one rule, and insights apart from reports', async () => {
      const routes = await ok(call('get', `${C}/routes`, owner.token));
      const voice = routes.features.find((g: any) => g.key === 'voice');
      expect(voice.crossGroup).toBe(true);
      expect(voice.features.map((f: any) => f.key).sort()).toEqual([
        'ideas.ai_voice',
        'reports.ai_voice',
        'tasks.ai_comment_transcribe',
        'tasks.ai_voice',
      ]);
      expect(
        routes.features.find((g: any) => g.key === 'insights').features.map((f: any) => f.key),
      ).toEqual(['reports.ai_summary', 'reports.ai_analysis']);
      await ok(
        call('put', `${C}/policies`, owner.token, {
          featureRule: 'voice',
          scopeType: 'GLOBAL',
          effect: 'DENY',
          reason: REASON,
        }),
      );
      await ok(
        call('put', `${C}/policies`, owner.token, {
          featureRule: 'insights',
          scopeType: 'GLOBAL',
          effect: 'DENY',
          reason: REASON,
        }),
      );
      const ex = await ok(
        call('get', `${C}/explain?workspaceId=${a.ws}&userId=${a.userId}`, owner.token),
      );
      const state = Object.fromEntries(
        ex.features.flatMap((g: any) => g.features.map((f: any) => [f.key, f.allowedByPolicy])),
      );
      expect(state['tasks.ai_voice']).toBe(false);
      expect(state['ideas.ai_voice']).toBe(false);
      expect(state['reports.ai_voice']).toBe(false);
      expect(state['reports.ai_summary']).toBe(false);
      expect(state['reports.ai_analysis']).toBe(false);
      expect(state['tasks.ai_draft']).toBe(true);
      expect(state['reports.ai_builder']).toBe(true);
      expect(state['ideas.ai_structure']).toBe(true);
      const ideas = await ok(call('get', `/workspaces/${a.ws}/ai/ideas/context`, a.token));
      expect(ideas.features.voice.available).toBe(false);
      expect(ideas.features.structure.available).toBe(true);
      expect(
        await err(
          call('post', `/workspaces/${a.ws}/tasks/ai/transcribe`, a.token, {
            audioBase64: pcmWav(1).toString('base64'),
          }),
        ),
      ).toEqual([403, 'AI_DISABLED']);
      // A feature rule is more specific than the cross-group switch
      await ok(
        call('put', `${C}/policies`, owner.token, {
          featureRule: 'ideas.ai_voice',
          scopeType: 'GLOBAL',
          effect: 'ALLOW',
          reason: REASON,
        }),
      );
      const ideas2 = await ok(call('get', `/workspaces/${a.ws}/ai/ideas/context`, a.token));
      expect(ideas2.features.voice.available).toBe(true);
      // The workspace's read-only list shows each feature once, without the cross-group switches
      const overview = await ok(call('get', `/workspaces/${a.ws}/ai/billing`, a.token));
      const keys = overview.features.flatMap((g: any) => g.features.map((f: any) => f.key));
      expect(new Set(keys).size).toBe(keys.length);
      expect(overview.features.map((g: any) => g.key)).not.toContain('voice');
      await prisma.aiFeaturePolicy.deleteMany();
    });

    it('raises a key alert from a live request, e-mails AI administrators and clears it on the next success', async () => {
      await prisma.user.update({ where: { id: owner.userId }, data: { email: 'pat@ops.test' } });
      await prisma.aiAlert.deleteMany({ where: { workspaceId: null } });
      emailsSent.length = 0;
      VALID.clear();
      expect((await err(gen(a.ws, a.token)))[1]).toBe('AI_KEY_INVALID');
      VALID.add(KEY_1);
      VALID.add(KEY_2);
      const alert = await prisma.aiAlert.findUniqueOrThrow({
        where: { dedupeKey: 'key:platform' },
      });
      expect(alert).toMatchObject({ kind: 'KEY_PROBLEM', status: 'OPEN', severity: 'CRITICAL' });
      expect(emailsSent).toEqual([
        { to: 'pat@ops.test', subject: 'Intellix AI: OpenRouter rejects the platform key' },
      ]);
      const summary = await ok(call('get', `${C}/alerts/summary`, owner.token));
      expect(summary.critical).toBeGreaterThanOrEqual(1);
      expect((await err(call('get', `${C}/alerts/summary`, a.token)))[0]).toBe(403);
      await ok(gen(a.ws, a.token));
      expect(
        (await prisma.aiAlert.findUniqueOrThrow({ where: { dedupeKey: 'key:platform' } })).status,
      ).toBe('RESOLVED');
      // Switched off: no e-mail for the next incident
      await ok(
        call('put', `${C}/settings`, owner.token, { adminAlertEmails: false, reason: REASON }),
      );
      emailsSent.length = 0;
      VALID.clear();
      await err(gen(a.ws, a.token));
      VALID.add(KEY_1);
      VALID.add(KEY_2);
      expect(emailsSent).toEqual([]);
      await ok(
        call('put', `${C}/settings`, owner.token, { adminAlertEmails: true, reason: REASON }),
      );
      await ok(gen(a.ws, a.token));
    });

    it('raises one outage alert when most platform requests fail within 15 minutes', async () => {
      // Earlier successes in this suite would hide an outage: move them out of the window
      await prisma.aiRequest.updateMany({
        where: { createdAt: { gte: new Date(Date.now() - 20 * 60_000) } },
        data: { createdAt: new Date(Date.now() - 60 * 60_000) },
      });
      await prisma.aiAlert.deleteMany({ where: { dedupeKey: 'provider-failures' } });
      await platformSettings({ maxRetries: 0 });
      await ok(
        call('put', `${C}/settings`, owner.token, { providerFailureThreshold: 2, reason: REASON }),
      );
      emailsSent.length = 0;
      for (const m of ['openai/gpt-oss-20b', 'google/gemini-2.5-flash-lite', 'openai/gpt-4.1-nano'])
        or.fail.set(m, [503, 503, 503, 503]);
      await err(gen(a.ws, a.token));
      expect(await prisma.aiAlert.count({ where: { dedupeKey: 'provider-failures' } })).toBe(0);
      await err(gen(a.ws, a.token));
      const outage = await prisma.aiAlert.findUniqueOrThrow({
        where: { dedupeKey: 'provider-failures' },
      });
      expect(outage).toMatchObject({ kind: 'PROVIDER_FAILURES', status: 'OPEN' });
      expect(outage.message).toMatch(/2 of 2 AI requests/);
      expect(emailsSent.map((e) => e.subject)).toEqual(['Intellix AI: AI requests are failing']);
      or.fail.clear();
      await ok(gen(a.ws, a.token));
      expect(
        (await prisma.aiAlert.findUniqueOrThrow({ where: { dedupeKey: 'provider-failures' } }))
          .status,
      ).toBe('RESOLVED');
    });
  });
});
