/**
 * Groq integration, Part 01, over HTTP on a REAL PostgreSQL test database (never the development one).
 *
 * Groq and OpenRouter are replaced by local HTTP stand-ins that speak their documented protocols. Real Groq keys,
 * models and prices are NOT exercised here: live connectivity is reported separately (see the Part 01 report).
 *
 * Covers: OpenRouter regression, Groq credentials (invalid, rotation, disable, redaction), Groq catalog sync
 * (concurrency, retirement, kept admin prices), provider-aware routing, unknown-price refusal on platform credits,
 * Groq chat and structured output, per-attempt attribution, concurrent credit settlement, workspace BYOK without
 * platform fallback, workspace isolation of keys and circuit breakers, authorised and unauthorised cross-provider
 * fallback, paid-fallback refusal, ambiguous timeouts and device-only voice.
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
  return (m?.[1] || '').replace('task_management_dev', 'task_management_groq_test');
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
const REASON = 'Automated Groq test';
const OR_KEY = 'sk-or-v1-groq-suite-key-0001';
const GROQ_KEY = 'gsk_platform_test_key_000000000001';
const GROQ_KEY_B = 'gsk_workspace_beta_key_00000000002';
const GROQ_KEY_ROTATED = 'gsk_platform_rotated_key_0000000003';
const GROQ_VALID = new Set([GROQ_KEY, GROQ_KEY_B, GROQ_KEY_ROTATED]);

const platformSent: Array<{ to: string; template: string; text: string }> = [];
type Call = { path: string; auth: string; body: any };
const or = { calls: [] as Call[] };
const gq = {
  calls: [] as Call[],
  /** model -> statuses to return before answering normally */
  fail: new Map<string, number[]>(),
  /** auth -> status returned for every chat call with that key */
  failKey: new Map<string, number>(),
  delayMs: 0,
  dropModel: null as string | null,
  n: 0,
};
const orChats = () => or.calls.filter((c) => c.path === '/chat/completions');
const groqChats = () => gq.calls.filter((c) => c.path === '/chat/completions');

const OR_MODELS = [
  {
    id: 'openai/gpt-oss-20b',
    name: 'gpt-oss-20b',
    context_length: 131072,
    pricing: { prompt: '0.00000017', completion: '0.00000036' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['response_format', 'structured_outputs', 'temperature'],
    top_provider: { max_completion_tokens: 32768 },
  },
  {
    id: 'google/gemini-2.5-flash-lite',
    name: 'Gemini',
    context_length: 1048576,
    pricing: { prompt: '0.0000001', completion: '0.0000004' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['response_format', 'structured_outputs'],
  },
];
const GROQ_MODELS = () =>
  [
    {
      id: 'openai/gpt-oss-20b',
      active: true,
      context_window: 131072,
      max_completion_tokens: 65536,
    },
    { id: 'llama-3.1-8b-instant', active: true, context_window: 131072 },
    { id: 'whisper-large-v3-turbo', active: true, context_window: 448 },
  ].filter((m) => m.id !== gq.dropModel);

const stub = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const u = new URL(req.url || '/', 'http://stub');
    const send = (code: number, body: unknown, headers: Record<string, string> = {}) =>
      res
        .writeHead(code, { 'content-type': 'application/json', ...headers })
        .end(JSON.stringify(body));
    const auth = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const body = b ? JSON.parse(b) : null;
    if (u.pathname.startsWith('/or/')) {
      const p = u.pathname.slice(3);
      or.calls.push({ path: p, auth, body });
      if (p === '/models') return send(200, { data: OR_MODELS });
      if (p === '/audio/transcriptions/models') return send(200, { data: [] });
      if (auth !== OR_KEY) return send(401, { error: { code: 401, message: 'bad key' } });
      if (p === '/key') return send(200, { data: { label: 'k', limit: 10, usage: 1 } });
      if (p === '/chat/completions')
        return send(200, {
          id: `gen-or-${++gq.n}`,
          model: body.model,
          provider: 'StubProvider',
          choices: [
            { finish_reason: 'stop', message: { role: 'assistant', content: `OR ${body.model}` } },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.00002 },
        });
      return send(404, { error: { code: 404, message: 'unknown' } });
    }
    if (u.pathname.startsWith('/groq/openai/v1/')) {
      const p = u.pathname.slice('/groq/openai/v1'.length);
      gq.calls.push({ path: p, auth, body });
      if (!GROQ_VALID.has(auth))
        return send(401, {
          error: { message: `Invalid API Key ${auth}`, type: 'invalid_request_error' },
        });
      if (p === '/models') return send(200, { object: 'list', data: GROQ_MODELS() });
      if (p === '/chat/completions') {
        const keyFail = gq.failKey.get(auth);
        if (keyFail)
          return send(
            keyFail,
            { error: { message: 'Rate limit reached for key' } },
            { 'retry-after': '30' },
          );
        const failing = gq.fail.get(body.model);
        if (failing?.length) {
          const status = failing.shift()!;
          return send(status, { error: { message: `stub failure ${status}` } });
        }
        const respond = () => {
          const schema = body.response_format?.type === 'json_schema';
          const content =
            schema || body.response_format?.type === 'json_object'
              ? JSON.stringify({ title: 'Call the bank', priority: 'HIGH' })
              : `Groq answer from ${body.model}`;
          return send(200, {
            id: `chatcmpl-${++gq.n}`,
            object: 'chat.completion',
            model: body.model,
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: 100,
              completion_tokens: 20,
              total_tokens: 120,
              prompt_tokens_details: { cached_tokens: 40 },
              queue_time: 0.001,
              total_time: 0.05,
            },
            x_groq: { id: `req_${gq.n}` },
          });
        };
        if (gq.delayMs) return void setTimeout(respond, gq.delayMs);
        return respond();
      }
      return send(404, { error: { message: 'unknown' } });
    }
    const j = b ? JSON.parse(b) : {};
    if (j.messaging_product)
      platformSent.push({
        to: `+${j.to}`,
        template: j.template?.name,
        text: (j.template?.components || [])
          .flatMap((c: any) => (c.parameters || []).map((x: any) => x.text))
          .join(' | '),
      });
    return send(200, { id: 'm', messages: [{ id: 'platform-msg' }] });
  });
});

jest.setTimeout(120_000);

describe('Groq provider integration (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let authz: any;
  let credits: any;
  let engine: any;
  let BreakerCtor: any;
  let totpAt: (s: string, step: number) => string;
  let seq = 0;

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    p: string,
    token?: string,
    body?: object,
  ) => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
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
    const m = [...platformSent].reverse().find((s) => s.to === to && /\b\d{6}\b/.test(s.text));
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
  const PV = '/platform/ai/providers';
  const C = '/platform/ai/control';
  const gen = (ws: string, token: string) =>
    call('post', `/workspaces/${ws}/ai/generate`, token, {
      instruction: `Write note number ${++seq}`,
    });
  const platformSettings = (patch: object) =>
    ok(call('put', '/platform/ai/settings', owner.token, { ...patch, reason: REASON }));
  const routing = (patch: object) =>
    ok(call('put', `${PV}/routing`, owner.token, { ...patch, reason: REASON }));
  const price = (modelId: string, p: number, c: number) =>
    ok(
      call('put', `${PV}/models/price`, owner.token, {
        modelId,
        promptPerMillionUsd: p,
        completionPerMillionUsd: c,
        source: 'Test fixture price, not a real Groq price',
        reason: REASON,
      }),
    );
  const resetBreaker = () => {
    engine.breaker = new BreakerCtor();
  };
  const reqRow = (id: string) => prisma.aiRequest.findUniqueOrThrow({ where: { id } });
  const attemptsOf = (id: string) =>
    prisma.aiRequestAttempt.findMany({ where: { requestId: id }, orderBy: { attemptNo: 'asc' } });
  const GM = 'groq:openai/gpt-oss-20b';

  let owner: any;
  let a: any;
  let b: any;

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
      GROQ_API_BASE: `${s}/groq/openai/v1`,
      GROQ_API_KEY: '',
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
    const { AiEngineService } = await import('../../src/modules/ai/services/ai-engine.service');
    ({ ProviderCircuitBreaker: BreakerCtor } =
      await import('../../src/modules/ai/core/voice-routing'));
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
    engine = app.get(AiEngineService);

    const c = await customer('+14155593001', 'Pat Platform');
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
    owner = c;
    a = await customer('+14155593010', 'Ana Alpha', 'Alpha Groq');
    b = await customer('+14155593020', 'Ben Beta', 'Beta Groq');
    await ok(call('put', '/platform/ai/key', owner.token, { apiKey: OR_KEY, reason: REASON }));
    await ok(call('post', '/platform/ai/models/refresh', owner.token));
    await platformSettings({ maxRetries: 0, defaultWorkspaceMonthlyBudgetUsd: 50 });
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
  });

  // ============================================================================================================
  it('keeps OpenRouter behaviour unchanged and attributes each attempt', async () => {
    const r = await ok(gen(a.ws, a.token));
    expect(r.meta).toMatchObject({
      model: 'openai/gpt-oss-20b',
      transportProvider: 'OPENROUTER',
      keySource: 'PLATFORM',
    });
    const row = await reqRow(r.meta.requestId);
    expect(row).toMatchObject({
      transportProvider: 'OPENROUTER',
      costSource: 'PROVIDER',
      costNanos: 20000n,
      uncertainCostNanos: 0n,
    });
    const sent = orChats().at(-1)!;
    expect(sent.body).toHaveProperty('provider');
    expect(sent.body.model).toBe('openai/gpt-oss-20b');
    expect(await attemptsOf(r.meta.requestId)).toEqual([
      expect.objectContaining({
        attemptNo: 1,
        transportProvider: 'OPENROUTER',
        status: 'SUCCESS',
        keySource: 'PLATFORM',
        costNanos: 20000n,
      }),
    ]);
    expect(groqChats()).toHaveLength(0);
  });

  it('refuses an invalid Groq key, saves a valid one encrypted and never returns or logs it', async () => {
    expect(
      await err(
        call('put', `${PV}/groq/key`, owner.token, {
          apiKey: 'gsk_wrong_000000000000',
          reason: REASON,
        }),
      ),
    ).toEqual([502, 'AI_KEY_INVALID']);
    expect(
      await err(call('put', `${PV}/groq/key`, a.token, { apiKey: GROQ_KEY, reason: REASON })),
    ).toEqual([403, expect.any(String)]);
    const saved = await ok(
      call('put', `${PV}/groq/key`, owner.token, { apiKey: GROQ_KEY, reason: REASON }),
    );
    expect(saved.status).toMatchObject({
      provider: 'GROQ',
      configured: true,
      status: 'VERIFIED',
      hint: expect.any(String),
    });
    const overview = await ok(call('get', PV, owner.token));
    const groq = overview.providers.find((p: any) => p.provider === 'GROQ');
    expect(groq).toMatchObject({
      enabled: false,
      credential: { configured: true, origin: 'DATABASE' },
    });
    expect(groq.capabilities).toEqual(
      expect.arrayContaining(['CHAT', 'STRUCTURED_JSON', 'MODEL_DISCOVERY']),
    );
    expect(JSON.stringify(overview)).not.toContain(GROQ_KEY);
    const row = await prisma.aiPlatformSettings.findUniqueOrThrow({ where: { id: 'platform' } });
    expect(row.groqKeyEncrypted).toBeTruthy();
    expect(row.groqKeyEncrypted).not.toContain(GROQ_KEY);
    expect(row.apiKeyEncrypted).not.toBe(row.groqKeyEncrypted);
    const audits = await prisma.platformAuditLog.findMany({ where: { targetType: 'AI_PROVIDER' } });
    expect(audits.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits)).not.toContain(GROQ_KEY);
    // Rotation is audited as such and the old key stops being used
    await ok(
      call('put', `${PV}/groq/key`, owner.token, { apiKey: GROQ_KEY_ROTATED, reason: REASON }),
    );
    expect(
      await prisma.platformAuditLog.count({ where: { action: 'ai.provider.key.rotated' } }),
    ).toBe(1);
    await ok(call('put', `${PV}/groq/key`, owner.token, { apiKey: GROQ_KEY, reason: REASON }));
    expect((await ok(call('post', `${PV}/groq/key/test`, owner.token))).ok).toBe(true);
  });

  it('syncs the Groq catalog separately, without colliding ids, duplicates or invented prices', async () => {
    await Promise.all([1, 2, 3].map(() => ok(call('post', `${PV}/groq/models/sync`, owner.token))));
    const rows = await prisma.aiModel.findMany({
      where: { provider: 'GROQ' },
      orderBy: { id: 'asc' },
    });
    expect(rows.map((r) => [r.id, r.providerModelId, r.kind, r.priceStatus])).toEqual([
      ['groq:llama-3.1-8b-instant', 'llama-3.1-8b-instant', 'TEXT', 'UNKNOWN'],
      ['groq:openai/gpt-oss-20b', 'openai/gpt-oss-20b', 'TEXT', 'UNKNOWN'],
      ['groq:whisper-large-v3-turbo', 'whisper-large-v3-turbo', 'TRANSCRIPTION', 'UNKNOWN'],
    ]);
    // The same upstream id on OpenRouter is a separate, untouched row
    expect(
      await prisma.aiModel.findUniqueOrThrow({ where: { id: 'openai/gpt-oss-20b' } }),
    ).toMatchObject({
      provider: 'OPENROUTER',
      priceStatus: 'PUBLISHED',
      promptPrice: '0.00000017',
    });
    expect(JSON.parse(rows[1].capabilitiesJson)).toMatchObject({
      source: 'DOCS',
      structuredOutputs: true,
    });
    // A model Groq stops listing is kept but marked unavailable; OpenRouter rows are untouched
    gq.dropModel = 'llama-3.1-8b-instant';
    await ok(call('post', `${PV}/groq/models/sync`, owner.token));
    gq.dropModel = null;
    expect(
      await prisma.aiModel.findUniqueOrThrow({ where: { id: 'groq:llama-3.1-8b-instant' } }),
    ).toMatchObject({ isAvailable: false });
    expect(
      await prisma.aiModel.count({ where: { provider: 'OPENROUTER', isAvailable: true } }),
    ).toBe(2);
    await ok(call('post', `${PV}/groq/models/sync`, owner.token));
    expect(await prisma.aiModel.count({ where: { provider: 'GROQ' } })).toBe(3);
    const list = await ok(call('get', `${PV}/models?provider=groq`, owner.token));
    expect(list.find((m: any) => m.id === GM).pricing).toMatchObject({
      status: 'UNKNOWN',
      promptPerMillionUsd: null,
    });
  });

  it('routes to Groq only when switched on, and refuses unknown-price models on platform credits', async () => {
    expect(
      await err(
        call('put', `${PV}/routing`, owner.token, { routingStrategy: 'GROQ', reason: REASON }),
      ),
    ).toEqual([400, 'AI_SETTINGS_INVALID']);
    await routing({ providers: { GROQ: { enabled: true } }, routingStrategy: 'GROQ' });
    await platformSettings({ defaultTextModel: GM });
    expect(await err(gen(a.ws, a.token))).toEqual([503, 'AI_MODEL_UNAVAILABLE']);
    expect(groqChats()).toHaveLength(0);
    expect(orChats().length).toBe(1);
  });

  it('runs Groq chat through the engine with a cited admin price, recording provider, request id and cost', async () => {
    await price(GM, 0.1, 0.5);
    const before = orChats().length;
    const r = await ok(gen(a.ws, a.token));
    expect(r.meta).toMatchObject({
      model: GM,
      transportProvider: 'GROQ',
      keySource: 'PLATFORM',
      fallbackUsed: false,
    });
    const sent = groqChats().at(-1)!;
    expect(sent.auth).toBe(GROQ_KEY);
    expect(sent.body.model).toBe('openai/gpt-oss-20b');
    expect(sent.body).toHaveProperty('max_completion_tokens');
    for (const k of ['provider', 'reasoning', 'usage', 'max_tokens'])
      expect(sent.body).not.toHaveProperty(k);
    expect(orChats().length).toBe(before);
    const row = await reqRow(r.meta.requestId);
    // 100 × 0.1/M + 20 × 0.5/M USD = 0.00002 USD
    expect(row).toMatchObject({
      transportProvider: 'GROQ',
      provider: 'Groq',
      costSource: 'ESTIMATED',
      costNanos: 20000n,
      cachedTokens: 40,
      providerRequestId: expect.stringMatching(/^req_/),
    });
    const snap = await prisma.aiPriceSnapshot.findFirstOrThrow({
      where: { modelId: GM },
      orderBy: { capturedAt: 'desc' },
    });
    expect(snap).toMatchObject({ provider: 'GROQ', source: 'ADMIN' });
    expect(await attemptsOf(r.meta.requestId)).toEqual([
      expect.objectContaining({
        transportProvider: 'GROQ',
        model: GM,
        status: 'SUCCESS',
        priceSnapshotId: snap.id,
        usageKnown: true,
      }),
    ]);
    // A later sync keeps the administrator's price
    await ok(call('post', `${PV}/groq/models/sync`, owner.token));
    expect(await prisma.aiModel.findUniqueOrThrow({ where: { id: GM } })).toMatchObject({
      priceStatus: 'ADMIN',
      promptPrice: '0.0000001',
    });
  });

  it('produces validated structured output on Groq with strict json_schema where documented', async () => {
    const r = await ok(
      call('post', `/workspaces/${a.ws}/ai/extract`, a.token, {
        text: `Call the bank about the loan ${++seq}`,
        schema: {
          type: 'object',
          properties: { title: { type: 'string' }, priority: { enum: ['LOW', 'HIGH'] } },
          required: ['title', 'priority'],
          additionalProperties: false,
        },
      }),
    );
    expect(r.data).toEqual({ title: 'Call the bank', priority: 'HIGH' });
    expect(groqChats().at(-1)!.body.response_format).toMatchObject({
      type: 'json_schema',
      json_schema: { strict: true },
    });
  });

  it('settles concurrent Groq requests on credits exactly once each and never goes negative', async () => {
    await ok(
      call('put', `${C}/credits/${a.ws}/options`, owner.token, {
        modeOverride: 'CREDITS',
        reason: REASON,
      }),
    );
    await ok(
      call('post', `${C}/credits/${a.ws}/adjust`, owner.token, {
        amountUsd: 0.004,
        idempotencyKey: 'groq-grant-0001',
        reason: REASON,
      }),
    );
    gq.delayMs = 150;
    const res = await Promise.all(Array.from({ length: 10 }, () => gen(a.ws, a.token)));
    gq.delayMs = 0;
    const okIds = res
      .filter((x: any) => [200, 201].includes(x.status))
      .map((x: any) => x.body.data.meta.requestId);
    const refused = res.filter((x: any) => x.body?.error?.code === 'AI_CREDITS_EXHAUSTED').length;
    expect(okIds.length + refused).toBe(10);
    expect(okIds.length).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
    const acc = await prisma.aiCreditAccount.findUniqueOrThrow({ where: { workspaceId: a.ws } });
    expect(acc.purchasedNanos >= 0n && acc.includedNanos >= 0n && acc.trialNanos >= 0n).toBe(true);
    const usage = await prisma.aiCreditEntry.findMany({
      where: { workspaceId: a.ws, entryType: 'USAGE' },
    });
    expect(new Set(usage.map((e) => e.requestId))).toEqual(new Set(okIds));
    expect(usage.every((e) => e.reference?.includes(GM))).toBe(true);
    // Settling the same Groq request again, concurrently, never charges twice
    const again = await Promise.all([1, 2, 3].map(() => credits.debitRequest(okIds[0])));
    expect(again.every((x: string) => x === 'DUPLICATE')).toBe(true);
    expect(await prisma.aiCreditEntry.count({ where: { requestId: okIds[0] } })).toBe(1);
    // Every request is charged to its own workspace only
    expect(
      await prisma.aiCreditEntry.count({ where: { workspaceId: b.ws, entryType: 'USAGE' } }),
    ).toBe(0);
    await prisma.aiCreditAccount.updateMany({ data: { modeOverride: null } });
  });

  it("uses a workspace's own Groq key only for that workspace, and never falls back to platform credentials", async () => {
    await ok(
      call('put', `${PV}/workspaces/${b.ws}/groq/key`, owner.token, {
        apiKey: GROQ_KEY_B,
        reason: REASON,
      }),
    );
    const bStatus = await ok(call('get', `${PV}/workspaces/${b.ws}`, owner.token));
    expect(bStatus.credentials.find((c: any) => c.provider === 'GROQ')).toMatchObject({
      owner: 'WORKSPACE',
      configured: true,
      status: 'VERIFIED',
    });
    expect(JSON.stringify(bStatus)).not.toContain(GROQ_KEY_B);
    const aStatus = await ok(call('get', `${PV}/workspaces/${a.ws}`, owner.token));
    expect(aStatus.credentials.every((c: any) => !c.configured)).toBe(true);
    // Workspace APIs see neither key
    const wsView = await ok(call('get', `/workspaces/${b.ws}/ai`, b.token));
    expect(JSON.stringify(wsView)).not.toMatch(/gsk_|sk-or/);

    // Unknown price: refused on platform credits (a) but allowed on the workspace's own key (b), without a charge
    await ok(call('delete', `${PV}/models/price`, owner.token, { modelId: GM, reason: REASON }));
    expect(await err(gen(a.ws, a.token))).toEqual([503, 'AI_MODEL_UNAVAILABLE']);
    const r = await ok(gen(b.ws, b.token));
    expect(r.meta).toMatchObject({ transportProvider: 'GROQ', keySource: 'WORKSPACE' });
    expect(groqChats().at(-1)!.auth).toBe(GROQ_KEY_B);
    expect(await reqRow(r.meta.requestId)).toMatchObject({
      costSource: 'UNKNOWN',
      costNanos: 0n,
      keySource: 'WORKSPACE',
    });
    expect(await prisma.aiCreditEntry.count({ where: { requestId: r.meta.requestId } })).toBe(0);

    // Disabled workspace key: refused, not silently moved to the platform key
    await ok(
      call('put', `${PV}/workspaces/${b.ws}/groq/key/disabled`, owner.token, {
        disabled: true,
        reason: REASON,
      }),
    );
    await price(GM, 0.1, 0.5);
    const calls = groqChats().length;
    expect(await err(gen(b.ws, b.token))).toEqual([503, 'AI_NOT_CONFIGURED']);
    expect(groqChats().length).toBe(calls);
    await ok(
      call('put', `${PV}/workspaces/${b.ws}/groq/key/disabled`, owner.token, {
        disabled: false,
        reason: REASON,
      }),
    );
  });

  it("keeps one workspace key's rate limit from pausing the model for other workspaces", async () => {
    resetBreaker();
    gq.failKey.set(GROQ_KEY_B, 429);
    for (let i = 0; i < 4; i++)
      expect((await err(gen(b.ws, b.token)))[1]).toMatch(
        /AI_PROVIDER_RATE_LIMITED|AI_PROVIDER_UNAVAILABLE/,
      );
    gq.failKey.clear();
    const r = await ok(gen(a.ws, a.token));
    expect(r.meta).toMatchObject({ transportProvider: 'GROQ', keySource: 'PLATFORM' });
    // Workspace b's circuit is open for its own key only
    expect((await err(gen(b.ws, b.token)))[1]).toBe('AI_PROVIDER_UNAVAILABLE');
    resetBreaker();
    await ok(call('delete', `${PV}/workspaces/${b.ws}/groq/key`, owner.token, { reason: REASON }));
  });

  it('falls back across providers only when authorised, re-checking each fallback', async () => {
    resetBreaker();
    await routing({ routingStrategy: 'AUTO', crossProviderFallback: true });
    await platformSettings({ defaultTextModel: GM, textFallbackModels: ['openai/gpt-oss-20b'] });
    gq.fail.set('openai/gpt-oss-20b', [503]);
    const r = await ok(gen(a.ws, a.token));
    expect(r.meta).toMatchObject({
      model: 'openai/gpt-oss-20b',
      transportProvider: 'OPENROUTER',
      fallbackUsed: true,
    });
    expect(
      (await attemptsOf(r.meta.requestId)).map((x) => [x.transportProvider, x.status, x.errorCode]),
    ).toEqual([
      ['GROQ', 'FAILED', 'AI_PROVIDER_UNAVAILABLE'],
      ['OPENROUTER', 'SUCCESS', null],
    ]);
    expect(await reqRow(r.meta.requestId)).toMatchObject({
      transportProvider: 'OPENROUTER',
      fallbackUsed: true,
      attempts: 2,
    });

    // Not authorised: a Groq failure never becomes an OpenRouter request
    resetBreaker();
    await routing({ crossProviderFallback: false });
    gq.fail.set('openai/gpt-oss-20b', [503]);
    const orBefore = orChats().length;
    expect(await err(gen(a.ws, a.token))).toEqual([503, 'AI_PROVIDER_UNAVAILABLE']);
    expect(orChats().length).toBe(orBefore);
  });

  it('refuses a paid fallback after a free first model when paid fallback is not authorised', async () => {
    resetBreaker();
    await routing({ crossProviderFallback: true, textPaidFallback: false });
    await price(GM, 0, 0); // free, from a cited source
    gq.fail.set('openai/gpt-oss-20b', [503]);
    const orBefore = orChats().length;
    expect(await err(gen(a.ws, a.token))).toEqual([503, 'AI_PROVIDER_UNAVAILABLE']);
    expect(orChats().length).toBe(orBefore);
    await routing({ textPaidFallback: true, crossProviderFallback: false });
    await price(GM, 0.1, 0.5);
  });

  it('records a timed-out Groq call as potentially billed instead of zero', async () => {
    resetBreaker();
    await platformSettings({ requestTimeoutMs: 1_000 });
    gq.delayMs = 2_500;
    expect(await err(gen(a.ws, a.token))).toEqual([504, 'AI_TIMEOUT']);
    gq.delayMs = 0;
    await platformSettings({ requestTimeoutMs: 45_000 });
    const row = await prisma.aiRequest.findFirstOrThrow({
      where: { workspaceId: a.ws },
      orderBy: { createdAt: 'desc' },
    });
    expect(row).toMatchObject({
      status: 'FAILED',
      errorCode: 'AI_TIMEOUT',
      costNanos: 0n,
      usageUncertain: true,
      transportProvider: 'GROQ',
    });
    expect(row.uncertainCostNanos > 0n).toBe(true);
    expect(await attemptsOf(row.id)).toEqual([
      expect.objectContaining({ status: 'UNCERTAIN', usageKnown: false, costSource: 'UNKNOWN' }),
    ]);
    // The exposure counts against budgets but is never charged
    expect(await prisma.aiCreditEntry.count({ where: { requestId: row.id } })).toBe(0);
    await new Promise((r) => setTimeout(r, 1_600)); // let the stand-in finish the delayed answer
  });

  it('fails closed for device-only voice on every cloud provider', async () => {
    await prisma.aiWorkspaceSettings.upsert({
      where: { workspaceId: a.ws },
      create: { workspaceId: a.ws, configJson: JSON.stringify({ voiceProcessing: 'DEVICE_ONLY' }) },
      update: { configJson: JSON.stringify({ voiceProcessing: 'DEVICE_ONLY' }) },
    });
    await routing({ routingStrategy: 'AUTO', crossProviderFallback: true });
    const before = { or: or.calls.length, gq: gq.calls.length };
    expect(
      await err(
        call('post', `/workspaces/${a.ws}/ai/transcribe`, a.token, {
          audioBase64: pcmWav(1).toString('base64'),
        }),
      ),
    ).toEqual([403, 'AI_CLOUD_AUDIO_DISABLED']);
    expect({ or: or.calls.length, gq: gq.calls.length }).toEqual(before);
    // Groq speech models are synced but never routed in Part 01 (no transcription transport yet)
    const caps = await ok(call('get', `/workspaces/${b.ws}/ai/voice/capabilities`, b.token));
    expect(JSON.stringify(caps.cloud.models)).not.toContain('groq:');
  });

  it('changes only the settings an update sends (no silent reset of the rest)', async () => {
    await platformSettings({ requestTimeoutMs: 44_000 });
    const cfg = JSON.parse(
      (await prisma.aiPlatformSettings.findUniqueOrThrow({ where: { id: 'platform' } })).configJson,
    );
    expect(cfg).toMatchObject({
      requestTimeoutMs: 44_000,
      maxRetries: 0,
      defaultWorkspaceMonthlyBudgetUsd: 50,
      defaultTextModel: GM,
      providers: { GROQ: { enabled: true } },
    });
    await routing({ textPaidFallback: false });
    const after = JSON.parse(
      (await prisma.aiPlatformSettings.findUniqueOrThrow({ where: { id: 'platform' } })).configJson,
    );
    expect(after).toMatchObject({
      textPaidFallback: false,
      routingStrategy: 'AUTO',
      crossProviderFallback: true,
      maxRetries: 0,
    });
  });
});
