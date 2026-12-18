/**
 * Groq integration, Part 04 (Enterprise AI Control Center, Observability, Routing, Security, Playground,
 * Concurrency & Provider Failure Modes), over HTTP on a REAL PostgreSQL test database (never development).
 *
 * OpenRouter and Groq are replaced by local HTTP stand-ins speaking their documented protocols (chat,
 * multipart STT/translation, WAV TTS, models listing, OpenRouter key check). Real provider keys, network
 * calls and live pricing are NOT exercised here.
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
import { png } from '../fixtures/images';

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const REASON = 'Automated Part 04 Control Center test';
const OR_KEY = 'sk-or-v1-cc4-platform-key-0001';
const GROQ_KEY = 'gsk_cc4_platform_key_0000000001';
const GROQ_KEY_ROT = 'gsk_cc4_platform_rotated_0002';
const GROQ_BYOK_A = 'gsk_cc4_ws_alpha_byok_000003';
const GROQ_BYOK_B = 'gsk_cc4_ws_beta_byok_0000004';
const VALID_GROQ_KEYS = new Set([GROQ_KEY, GROQ_KEY_ROT, GROQ_BYOK_A, GROQ_BYOK_B]);

const platformSent: Array<{ to: string; text: string }> = [];
type Call = { provider: 'OPENROUTER' | 'GROQ'; path: string; auth: string; body: any };
const calls: Call[] = [];
const groqFailQueue: Array<{
  status: number;
  headers?: Record<string, string>;
  rawBody?: string;
  body?: unknown;
}> = [];
const groqModelFail = new Map<string, number[]>();
const groqKeyFail = new Map<string, number>();
let groqDelayMs = 0;
let seq = 0;

const stub = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const u = new URL(req.url || '/', 'http://stub');
    const type = String(req.headers['content-type'] || '');
    const body = type.includes('json') && raw.length ? JSON.parse(raw.toString()) : null;
    const auth = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const send = (code: number, payload: unknown, headers: Record<string, string> = {}) =>
      res
        .writeHead(code, { 'content-type': 'application/json', ...headers })
        .end(typeof payload === 'string' ? payload : JSON.stringify(payload));

    if (u.pathname.startsWith('/or/')) {
      const p = u.pathname.slice(3);
      calls.push({ provider: 'OPENROUTER', path: p, auth, body });
      if (p === '/models')
        return send(200, {
          data: [
            {
              id: 'openai/gpt-oss-20b',
              name: 'gpt-oss-20b',
              context_length: 131072,
              pricing: { prompt: '0.000002', completion: '0.000006' },
              architecture: { input_modalities: ['text'], output_modalities: ['text'] },
              supported_parameters: ['response_format', 'structured_outputs', 'tools'],
              top_provider: { max_completion_tokens: 16384 },
            },
            {
              id: 'google/gemini-2.5-flash-lite',
              name: 'Gemini 2.5 Flash Lite',
              context_length: 1048576,
              pricing: { prompt: '0.0000001', completion: '0.0000004' },
              architecture: { input_modalities: ['text'], output_modalities: ['text'] },
              supported_parameters: ['response_format', 'structured_outputs'],
            },
          ],
        });
      if (p === '/audio/transcriptions/models')
        return send(200, {
          data: [
            {
              id: 'openai/whisper-large-v3-turbo',
              name: 'OpenRouter Whisper Turbo',
              pricing: { prompt: '0.00000333' },
              architecture: { input_modalities: ['audio'], output_modalities: ['text'] },
            },
          ],
        });
      if (auth !== OR_KEY) return send(401, { error: { code: 401, message: 'bad key' } });
      if (p === '/key') return send(200, { data: { label: 'k', limit: 25, usage: 1.5 } });
      if (p === '/chat/completions') {
        const schema = body?.response_format?.type === 'json_schema';
        const content = schema
          ? JSON.stringify({ title: 'OpenRouter structured draft', priority: 'MEDIUM' })
          : `OR response ${++seq} from ${body?.model}`;
        return send(200, {
          id: `or-gen-${seq}`,
          model: body?.model,
          provider: 'OpenRouterStub',
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }],
          usage: { prompt_tokens: 120, completion_tokens: 40, cost: 0.00015 },
        });
      }
      return send(404, { error: { code: 404, message: 'unknown' } });
    }

    if (u.pathname.startsWith('/groq/openai/v1/')) {
      const p = u.pathname.slice('/groq/openai/v1'.length);
      calls.push({ provider: 'GROQ', path: p, auth, body });
      if (!VALID_GROQ_KEYS.has(auth)) {
        return send(401, { error: { message: `Invalid API Key ${auth}`, type: 'invalid_request_error' } });
      }
      if (p === '/models') {
        return send(200, {
          object: 'list',
          data: [
            { id: 'openai/gpt-oss-20b', active: true, context_window: 131072, max_completion_tokens: 32768 },
            { id: 'llama-3.1-8b-instant', active: true, context_window: 131072 },
            { id: 'qwen/qwen3.8-27b', active: true, context_window: 131072 },
            { id: 'whisper-large-v3', active: true, context_window: 448 },
            { id: 'whisper-large-v3-turbo', active: true, context_window: 448 },
            { id: 'canopylabs/orpheus-v1-english', active: true, context_window: 4000 },
            { id: 'meta-llama/llama-prompt-guard-2-22m', active: true, context_window: 512 },
          ],
        });
      }
      const respond = () => {
        const keyErr = groqKeyFail.get(auth);
        if (keyErr) {
          return send(
            keyErr,
            { error: { message: `Simulated ${keyErr} for key ${auth}` } },
            keyErr === 429 ? { 'retry-after': '1' } : {},
          );
        }
        const mErrs = body?.model ? groqModelFail.get(body.model) : undefined;
        if (mErrs?.length) {
          const st = mErrs.shift()!;
          return send(
            st,
            { error: { message: `Simulated model error ${st} on ${body.model}` } },
            st === 429 ? { 'retry-after': '1' } : {},
          );
        }
        if (groqFailQueue.length) {
          const next = groqFailQueue.shift()!;
          if (next.rawBody !== undefined) {
            return res
              .writeHead(next.status, { 'content-type': 'application/json', ...(next.headers || {}) })
              .end(next.rawBody);
          }
          return send(next.status, next.body ?? { error: { message: `stub ${next.status}` } }, next.headers || {});
        }
        if (p === '/audio/speech') {
          return res
            .writeHead(200, { 'content-type': 'audio/wav', 'x-request-id': `req_tts_${++seq}` })
            .end(pcmWav(0.5));
        }
        if (p === '/audio/transcriptions' || p === '/audio/translations') {
          const translated = p === '/audio/translations';
          return send(200, {
            text: translated ? 'Translated task update from audio' : 'Kal subah review karna hai',
            language: 'hindi',
            duration: 2.0,
            segments: [{ id: 0, start: 0, end: 2.0, text: 'Kal subah review' }],
            x_groq: { id: `req_stt_${++seq}` },
          });
        }
        if (p === '/chat/completions') {
          const schema =
            body?.response_format?.type === 'json_schema' ||
            body?.response_format?.type === 'json_object';
          const content = schema
            ? JSON.stringify({ title: 'Groq structured board item', priority: 'HIGH' })
            : `Groq answer ${++seq} from ${body?.model}`;
          return send(200, {
            id: `chatcmpl-${seq}`,
            object: 'chat.completion',
            model: body?.model,
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: 90,
              completion_tokens: 25,
              total_tokens: 115,
              prompt_tokens_details: { cached_tokens: 30 },
              queue_time: 0.012,
              prompt_time: 0.018,
              completion_time: 0.035,
              total_time: 0.065,
            },
            x_groq: { id: `req_gq_${seq}` },
          });
        }
        return send(404, { error: { message: 'unknown groq path' } });
      };
      if (groqDelayMs > 0) return void setTimeout(respond, groqDelayMs);
      return respond();
    }

    const j = raw.length ? JSON.parse(raw.toString()) : {};
    if (j.messaging_product) {
      platformSent.push({
        to: `+${j.to}`,
        text: (j.template?.components || [])
          .flatMap((c: any) => (c.parameters || []).map((x: any) => x.text))
          .join(' | '),
      });
    }
    return send(200, { id: 'm', messages: [{ id: 'platform-msg' }] });
  });
});

jest.setTimeout(180_000);

describe('Groq Part 04 Enterprise AI Control Center (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let totpAt: (s: string, step: number) => string;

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
      throw new Error(`${res.req.method} ${res.req.path} -> ${res.status} ${JSON.stringify(res.body)}`);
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
  const customer = async (phone: string, name: string, wsName?: string) => {
    const c = await ok(call('post', '/auth/send-otp', undefined, { phoneNumber: phone }));
    const s = await ok(
      call('post', '/auth/verify-otp', undefined, { challengeId: c.challengeId, otp: code(phone) }),
    );
    await ok(
      call('post', '/users/me/onboarding', s.tokens.accessToken, {
        displayName: name,
        ...(wsName ? { workspaceName: wsName, workspaceType: 'BUSINESS' } : { skipWorkspaceCreation: true }),
      }),
    );
    const ctx = await ok(call('get', '/me/context', s.tokens.accessToken));
    return {
      token: s.tokens.accessToken as string,
      userId: s.user.id as string,
      ws: ctx.workspaces.find((w: any) => w.type !== 'PERSONAL')?.id as string,
    };
  };

  let owner: { token: string; userId: string };
  let reader: { token: string; userId: string };
  let alpha: { token: string; userId: string; ws: string };
  let beta: { token: string; userId: string; ws: string };

  const PV = '/platform/ai/providers';
  const C = '/platform/ai/control';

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

    const makeAdmin = async (phone: string, name: string, roleKey: string, perms?: string[]) => {
      const acc = await customer(phone, name);
      const setup = await ok(call('post', '/account/mfa/totp', acc.token));
      await ok(
        call('post', '/account/mfa/totp/confirm', acc.token, {
          code: totpAt(setup.secret, Math.floor(Date.now() / 30000)),
        }),
      );
      const role = perms
        ? await prisma.platformRole.create({
            data: { key: roleKey, name: roleKey, permissions: JSON.stringify(perms) },
          })
        : await prisma.platformRole.findUniqueOrThrow({ where: { key: roleKey } });
      await prisma.platformAdmin.create({
        data: { userId: acc.userId, roleId: role.id, isPrimaryOwner: roleKey === 'PLATFORM_OWNER' },
      });
      await prisma.session.updateMany({
        where: { userId: acc.userId },
        data: { lastAuthenticatedAt: new Date(Date.now() + 3600e3) },
      });
      return acc;
    };

    owner = await makeAdmin('+14155594001', 'Pat Owner', 'PLATFORM_OWNER');
    reader = await makeAdmin('+14155594002', 'Rita Viewer', 'AI_READONLY_ROLE', ['ai.read']);
    alpha = await customer('+14155594010', 'Ana Alpha', 'Alpha Control');
    beta = await customer('+14155594020', 'Ben Beta', 'Beta Control');

    // Configure both providers, cite prices + capabilities for Groq models, enable features
    await ok(call('put', `${PV}/openrouter/key`, owner.token, { apiKey: OR_KEY, reason: REASON }));
    await ok(call('post', `${PV}/openrouter/models/sync`, owner.token));
    await ok(call('put', `${PV}/groq/key`, owner.token, { apiKey: GROQ_KEY, reason: REASON }));
    await ok(call('post', `${PV}/groq/models/sync`, owner.token));

    await ok(
      call('put', `${PV}/models/price`, owner.token, {
        modelId: 'groq:llama-3.1-8b-instant',
        promptPerMillionUsd: 0.05,
        completionPerMillionUsd: 0.08,
        source: 'Test fixture price',
        reason: REASON,
      }),
    );
    await ok(
      call('put', `${PV}/models/price`, owner.token, {
        modelId: 'groq:openai/gpt-oss-20b',
        promptPerMillionUsd: 0.1,
        completionPerMillionUsd: 0.3,
        source: 'Test fixture price',
        reason: REASON,
      }),
    );
    await ok(
      call('put', `${PV}/models/price`, owner.token, {
        modelId: 'groq:whisper-large-v3',
        audioPerHourUsd: 0.111,
        source: 'Test fixture price',
        reason: REASON,
      }),
    );
    await ok(
      call('put', `${PV}/models/price`, owner.token, {
        modelId: 'groq:whisper-large-v3-turbo',
        audioPerHourUsd: 0.04,
        source: 'Test fixture price',
        reason: REASON,
      }),
    );
    await ok(
      call('put', `${PV}/models/price`, owner.token, {
        modelId: 'groq:canopylabs/orpheus-v1-english',
        perMillionCharactersUsd: 50,
        source: 'Test fixture price',
        reason: REASON,
      }),
    );
    await ok(
      call('put', `${PV}/models/capabilities`, owner.token, {
        modelId: 'groq:qwen/qwen3.8-27b',
        structuredOutputs: true,
        jsonObject: true,
        tools: true,
        parallelTools: true,
        reasoningEfforts: [],
        hideReasoning: false,
        vision: true,
        docsUrl: 'https://console.groq.com/docs/vision',
        reason: REASON,
      }),
    );
    await ok(
      call('put', `${PV}/models/price`, owner.token, {
        modelId: 'groq:qwen/qwen3.8-27b',
        promptPerMillionUsd: 0.15,
        completionPerMillionUsd: 0.45,
        source: 'Test fixture price',
        reason: REASON,
      }),
    );

    await ok(
      call('put', `${PV}/routing`, owner.token, {
        providers: {
          OPENROUTER: { enabled: true },
          GROQ: { enabled: true },
        },
        routingStrategy: 'AUTO',
        crossProviderFallback: true,
        allowWorkspaceProviderChoice: true,
        reason: REASON,
      }),
    );
    await ok(
      call('put', `${PV}/speech`, owner.token, {
        speechEnabled: true,
        defaultSpeechModel: 'groq:canopylabs/orpheus-v1-english',
        defaultSpeechVoice: 'troy',
        reason: REASON,
      }),
    );
    await ok(
      call('put', `${PV}/intelligence`, owner.token, {
        toolsEnabled: true,
        visionEnabled: true,
        defaultVisionModel: 'groq:qwen/qwen3.8-27b',
        maxToolHops: 3,
        reason: REASON,
      }),
    );
    await ok(
      call('put', `${C}/models/defaults`, owner.token, {
        defaultTranscriptionModel: 'groq:whisper-large-v3',
        reason: REASON,
      }),
    );
    await ok(
      call('put', '/platform/ai/settings', owner.token, {
        maxRetries: 0,
        allowWorkspaceKeys: true,
        defaultWorkspaceMonthlyBudgetUsd: 50,
        reason: REASON,
      }),
    );
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
  });

  // ============================================================================================================
  it('enforces ai.read vs ai.manage RBAC and never returns secrets across Control Center endpoints', async () => {
    // Non-admin user is denied across all platform AI endpoints
    expect((await call('get', `${C}/overview`, alpha.token)).status).toBe(403);
    expect((await call('get', `${PV}/health`, alpha.token)).status).toBe(403);
    expect((await call('get', `${C}/audit`, alpha.token)).status).toBe(403);

    // Read-only admin can read overview, health, routes, models, audit, preflight
    const ov = await ok(call('get', `${C}/overview`, reader.token));
    expect(ov.providers).toHaveLength(2);
    const health = await ok(call('get', `${PV}/health`, reader.token));
    expect(health.providers.map((p: any) => p.provider)).toEqual(['OPENROUTER', 'GROQ']);
    await ok(call('get', `${C}/audit`, reader.token));
    await ok(
      call(
        'get',
        `${C}/tests/preflight?mode=TEXT&workspaceId=${alpha.ws}&feature=tasks.ai_draft`,
        reader.token,
      ),
    );

    // Read-only admin is refused on every mutation (403)
    expect(
      (
        await call('put', `${C}/routes/tasks.ai_draft`, reader.token, {
          primaryModel: 'groq:llama-3.1-8b-instant',
          reason: REASON,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call('post', `${C}/tests/run`, reader.token, {
          mode: 'ROUTE_CHECK',
          workspaceId: alpha.ws,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call('post', `${PV}/GROQ/circuit/reset`, reader.token, { reason: REASON })
      ).status,
    ).toBe(403);

    // Raw keys never appear in overview, health, or audit responses
    const serialized = JSON.stringify({
      ov,
      health,
      audit: await ok(call('get', `${C}/audit`, owner.token)),
    });
    expect(serialized).not.toContain(OR_KEY);
    expect(serialized).not.toContain(GROQ_KEY);
  });

  it('filters unified model catalog, validates route capabilities, warns on disabling active models and enforces optimistic concurrency', async () => {
    const visionModels = await ok(
      call('get', `${C}/models?provider=GROQ&capability=vision&availability=AVAILABLE`, owner.token),
    );
    expect(visionModels.some((m: any) => m.id === 'groq:qwen/qwen3.8-27b')).toBe(true);

    const speechModels = await ok(
      call('get', `${C}/models?kind=SPEECH&capability=speech`, owner.token),
    );
    expect(speechModels[0]).toMatchObject({
      id: 'groq:canopylabs/orpheus-v1-english',
      pricing: { perMillionCharactersUsd: 50, status: 'ADMIN' },
    });

    // Rejects assistant.ask without a tool-verified model & audio.translate without a translation model
    expect(
      await err(
        call('put', `${C}/routes/assistant.ask`, owner.token, {
          primaryModel: 'google/gemini-2.5-flash-lite',
          reason: REASON,
        }),
      ),
    ).toEqual([400, 'AI_CONTROL_INVALID']);
    expect(
      await err(
        call('put', `${C}/routes/audio.translate`, owner.token, {
          primaryModel: 'groq:whisper-large-v3-turbo',
          reason: REASON,
        }),
      ),
    ).toEqual([400, 'AI_CONTROL_INVALID']);

    // Save text.generate route using selectionStrategy COST_FIRST across Groq cheap & OpenRouter expensive models
    const saved = await ok(
      call('put', `${C}/routes/text.generate`, owner.token, {
        primaryModel: 'openai/gpt-oss-20b',
        fallbackModels: ['groq:llama-3.1-8b-instant'],
        selectionStrategy: 'COST_FIRST',
        routingStrategy: 'AUTO',
        crossProviderFallback: true,
        expectedUpdatedAt: 'NONE',
        reason: REASON,
      }),
    );
    expect(saved.selectionStrategy).toBe('COST_FIRST');
    expect(saved.updatedAt).toBeTruthy();

    // Concurrent admin update with stale expectedUpdatedAt triggers 409 AI_ROUTE_CONFLICT
    await ok(
      call('put', `${C}/routes/text.generate`, owner.token, {
        primaryModel: 'openai/gpt-oss-20b',
        fallbackModels: ['groq:llama-3.1-8b-instant'],
        selectionStrategy: 'COST_FIRST',
        routingStrategy: 'AUTO',
        crossProviderFallback: true,
        expectedUpdatedAt: saved.updatedAt,
        reason: 'Valid versioned update',
      }),
    );
    expect(
      await err(
        call('put', `${C}/routes/text.generate`, owner.token, {
          primaryModel: 'groq:openai/gpt-oss-20b',
          fallbackModels: [],
          expectedUpdatedAt: saved.updatedAt,
          reason: 'Stale overwrite attempt',
        }),
      ),
    ).toEqual([409, 'AI_ROUTE_CONFLICT']);

    // COST_FIRST selects cheaper groq:llama-3.1-8b-instant ahead of expensive openai/gpt-oss-20b
    const costRes = await ok(
      call('post', `/workspaces/${alpha.ws}/ai/generate`, alpha.token, {
        instruction: 'Verify COST_FIRST route selection',
      }),
    );
    expect(costRes.meta).toMatchObject({
      model: 'groq:llama-3.1-8b-instant',
      transportProvider: 'GROQ',
    });

    // Disabling an active fallback/primary model succeeds with explicit affectedRoutes warning, then re-enable
    const disabled = await ok(
      call('put', `${C}/models/override`, owner.token, {
        modelId: 'groq:llama-3.1-8b-instant',
        enabled: false,
        reason: 'Temporary maintenance',
      }),
    );
    expect(disabled.affectedRoutes).toContain('text.generate (fallback)');
    expect(disabled.warning).toMatch(/text\.generate/);
    await ok(
      call('put', `${C}/models/override`, owner.token, {
        modelId: 'groq:llama-3.1-8b-instant',
        enabled: true,
        reason: 'Restore after check',
      }),
    );
  });

  it('captures Groq provider timings, speechChars and sample-gated p50/p95 in observability analytics', async () => {
    // Initially fewer than 5 finished requests in total -> percentiles must remain null (not 0)
    const early = await ok(call('get', `${C}/usage?transportProvider=GROQ`, owner.token));
    if (early.latencySampleCount < 5) {
      expect(early.p50LatencyMs).toBeNull();
      expect(early.p95LatencyMs).toBeNull();
    }

    // Run 5 Groq TEXT calls + 1 Controlled SPEECH test via production endpoints
    for (let i = 0; i < 5; i++) {
      await ok(
        call('post', `/workspaces/${alpha.ws}/ai/generate`, alpha.token, {
          instruction: `Sample timing request ${i}`,
        }),
      );
    }
    const ttsTest = await ok(
      call('post', `${C}/tests/run`, owner.token, {
        mode: 'SPEECH',
        workspaceId: alpha.ws,
        prompt: 'Controlled TTS verification message.',
      }),
    );
    expect(ttsTest.usage).toMatchObject({
      transportProvider: 'GROQ',
      speechChars: 'Controlled TTS verification message.'.length,
    });
    expect(ttsTest.extra.audioBytes).toBeGreaterThan(44);

    // Check Groq request row persisted timings from stub response
    const latest = await prisma.aiRequest.findFirstOrThrow({
      where: { workspaceId: alpha.ws, transportProvider: 'GROQ', operation: 'GENERATE' },
      orderBy: { createdAt: 'desc' },
    });
    expect(latest.queueMs).toBe(12);
    expect(latest.promptMs).toBe(18);
    expect(latest.completionMs).toBe(35);
    expect(latest.providerTotalMs).toBe(65);
    expect(latest.speechChars).toBe(0);

    // Usage totals & breakdowns report real sample-gated p50/p95, timing averages, speechChars & finalizedCostUsd
    const groqTotals = await ok(call('get', `${C}/usage?transportProvider=GROQ`, owner.token));
    expect(groqTotals.latencySampleCount).toBeGreaterThanOrEqual(5);
    expect(groqTotals.p50LatencyMs).not.toBeNull();
    expect(groqTotals.p95LatencyMs).not.toBeNull();
    expect(groqTotals.timingSampleCount).toBeGreaterThanOrEqual(5);
    expect(groqTotals.avgQueueMs).toBe(12);
    expect(groqTotals.avgProviderTotalMs).toBe(65);
    expect(groqTotals.speechRequests).toBeGreaterThanOrEqual(1);
    expect(groqTotals.speechChars).toBe('Controlled TTS verification message.'.length);
    expect(typeof groqTotals.finalizedCostUsd).toBe('number');
    expect(typeof groqTotals.uncertainCostUsd).toBe('number');

    const byProvider = await ok(call('get', `${C}/usage/breakdown?by=transport_provider`, owner.token));
    expect(byProvider.some((r: any) => r.key === 'GROQ')).toBe(true);
  });

  it('enforces Controlled Multi-Modal Playground modes, preflight paid warnings, DEVICE_ONLY refusal, and blocks arbitrary tools', async () => {
    // Route check preflight & run -> $0, paidUsage false
    const rcPreflight = await ok(
      call('get', `${C}/tests/preflight?mode=ROUTE_CHECK&workspaceId=${alpha.ws}&feature=tasks.ai_draft`, owner.token),
    );
    expect(rcPreflight.paidUsage).toBe(false);
    const rcRun = await ok(
      call('post', `${C}/tests/run`, owner.token, {
        mode: 'ROUTE_CHECK',
        workspaceId: alpha.ws,
        feature: 'tasks.ai_draft',
      }),
    );
    expect(rcRun.paidUsage).toBe(false);
    expect(rcRun.status).toBe('PASSED');

    // Text, Structured JSON, Transcription, Translation & Vision controlled modes run through production pipeline
    for (const mode of ['TEXT', 'STRUCTURED_JSON', 'TRANSCRIPTION', 'TRANSLATION', 'VISION'] as const) {
      const res = await ok(
        call('post', `${C}/tests/run`, owner.token, {
          mode,
          workspaceId: alpha.ws,
          ...(mode === 'VISION' ? { imageBase64: png(32, 32).toString('base64'), imageMimeType: 'image/png' } : {}),
        }),
      );
      expect({ mode, error: res.error, status: res.status }).toEqual({
        mode,
        error: null,
        status: 'PASSED',
      });
      expect(res.requestId).toBeTruthy();
    }

    // Disallows unsupported modes / unknown fields (never exposes an arbitrary tool-execution endpoint)
    expect(
      await err(
        call('post', `${C}/tests/run`, owner.token, {
          mode: 'TOOLS',
          workspaceId: alpha.ws,
          toolName: 'execute_sql',
        }),
      ),
    ).toEqual([400, 'VALIDATION_FAILED']);

    // DEVICE_ONLY workspace refuses cloud audio controlled tests cleanly
    await ok(
      call('put', `${C}/workspaces/${beta.ws}/settings`, owner.token, {
        voiceProcessing: 'DEVICE_ONLY',
        reason: 'Enforce on-device voice for Beta',
      }),
    );
    const refusedTts = await ok(
      call('post', `${C}/tests/run`, owner.token, {
        mode: 'TRANSCRIPTION',
        workspaceId: beta.ws,
      }),
    );
    expect(refusedTts.status).toBe('FAILED');
    expect(refusedTts.error.code).toBe('AI_CLOUD_AUDIO_DISABLED');

    await ok(
      call('put', `${C}/workspaces/${beta.ws}/settings`, owner.token, {
        voiceProcessing: 'CLOUD',
        reason: 'Restore CLOUD for next tests',
      }),
    );
  });

  it('enforces SPEECH_CHARS quota, BYOK credential governance, zero internal cost leakage, and cross-workspace key isolation', async () => {
    // Configure BYOK Groq key on Beta + requireOwnKey: true
    await ok(
      call('put', `${PV}/workspaces/${beta.ws}/groq/key`, owner.token, {
        apiKey: GROQ_BYOK_B,
        reason: 'Beta BYOK onboarding',
      }),
    );
    await ok(
      call('put', `${C}/workspaces/${beta.ws}/settings`, owner.token, {
        requireOwnKey: true,
        reason: 'Beta must only use its own key',
      }),
    );
    const betaBilling = await ok(call('get', `/workspaces/${beta.ws}/ai/billing`, beta.token));
    expect(betaBilling.credentialGovernance).toMatchObject({
      effectiveOwnership: 'WORKSPACE',
      platformFallbackAllowed: false,
      byokAllowed: true,
      requireOwnKey: true,
    });
    // Zero internal cost/price/keyHint fields exposed on workspace endpoint
    const billingJson = JSON.stringify(betaBilling);
    expect(billingJson).not.toContain(GROQ_BYOK_B);
    expect(billingJson).not.toContain(GROQ_KEY);
    expect(billingJson).not.toContain('platformCostUsd');
    expect(billingJson).not.toContain('finalizedCostUsd');
    expect(billingJson).not.toContain('uncertainCostUsd');
    expect(billingJson).not.toContain('groqKeyHint');

    // Enforce SPEECH_CHARS quota on Alpha and verify exhaustion refuses TTS
    await ok(
      call('post', `${C}/limits`, owner.token, {
        name: 'Alpha speech cap',
        scopeType: 'WORKSPACE',
        scopeId: alpha.ws,
        metric: 'SPEECH_CHARS',
        period: 'DAY',
        limitValue: 100,
        enforcement: 'HARD',
        reason: 'Cap daily TTS characters',
      }),
    );
    const blockedTts = await ok(
      call('post', `${C}/tests/run`, owner.token, {
        mode: 'SPEECH',
        workspaceId: alpha.ws,
        prompt: 'A'.repeat(110),
      }),
    );
    expect(blockedTts.status).toBe('FAILED');
    expect(blockedTts.error.code).toBe('AI_QUOTA_EXCEEDED');

    // Workspace BYOK failure does NOT fall back to platform key and does NOT trip Alpha's key
    groqKeyFail.set(GROQ_BYOK_B, 429);
    const byokErr = await err(
      call('post', `/workspaces/${beta.ws}/ai/generate`, beta.token, {
        instruction: 'Should use Beta BYOK key only and fail 503',
        model: 'groq:llama-3.1-8b-instant',
      }),
    );
    expect([502, 503]).toContain(byokErr[0]);
    groqKeyFail.delete(GROQ_BYOK_B);
    // Alpha on platform key continues unaffected
    const alphaOk = await ok(
      call('post', `/workspaces/${alpha.ws}/ai/generate`, alpha.token, {
        instruction: 'Alpha stays healthy despite Beta BYOK 429',
      }),
    );
    expect(alphaOk.meta.model).toBe('groq:llama-3.1-8b-instant');

    // Breakdown by key_source distinguishes PLATFORM vs WORKSPACE
    await ok(
      call('post', `/workspaces/${beta.ws}/ai/generate`, beta.token, {
        instruction: 'Beta BYOK request succeeds',
        model: 'groq:llama-3.1-8b-instant',
      }),
    );
    const byKey = await ok(call('get', `${C}/usage/breakdown?by=key_source`, owner.token));
    expect(byKey.some((r: any) => r.key === 'PLATFORM')).toBe(true);
    expect(byKey.some((r: any) => r.key === 'WORKSPACE')).toBe(true);
  });

  it('tracks provider health, deduplicated rate-limit/failure alerts, circuit isolation/reset and handles concurrent load safely', async () => {
    // 1. Concurrent credit-gated execution never overdrafts or corrupts ledger
    await ok(
      call('put', `${C}/settings`, owner.token, {
        defaultMarkupBps: 0,
        fixedFeeUsd: 0,
        providerFailureThreshold: 3,
        reason: 'Tight threshold & clean fee',
      }),
    );
    await ok(
      call('put', `${C}/credits/${alpha.ws}/options`, owner.token, {
        modeOverride: 'CREDITS',
        unlimited: false,
        reason: 'Switch Alpha to prepaid credits for race test',
      }),
    );
    await ok(
      call('post', `${C}/credits/${alpha.ws}/adjust`, owner.token, {
        amountUsd: 0.05,
        idempotencyKey: 'cc4-concurrent-seed-1',
        reason: 'Exact tight credit budget',
      }),
    );
    const parallel = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        call('post', `/workspaces/${alpha.ws}/ai/generate`, alpha.token, {
          instruction: `Concurrent load #${i}`,
        }),
      ),
    );
    const successes = parallel.filter((r) => [200, 201].includes(r.status)).length;
    expect(successes).toBeGreaterThanOrEqual(1);
    const alphaDetail = await ok(call('get', `${C}/workspaces/${alpha.ws}`, owner.token));
    expect(alphaDetail.account.balanceUsd).toBeGreaterThanOrEqual(0);

    // Switch Alpha back to unlimited/budget and isolate text.generate to groq:llama-3.1-8b-instant for failure simulation
    await ok(
      call('put', `${C}/credits/${alpha.ws}/options`, owner.token, {
        modeOverride: 'BUDGET',
        reason: 'Restore BUDGET mode',
      }),
    );
    await ok(
      call('put', `${C}/routes/text.generate`, owner.token, {
        primaryModel: 'groq:llama-3.1-8b-instant',
        fallbackModels: [],
        routingStrategy: 'GROQ',
        crossProviderFallback: false,
        reason: 'Isolate failure simulation to Groq model',
      }),
    );

    // 2. Simulate malformed JSON & empty content handling + Groq 429 rate-limit + 503 circuit trip
    groqFailQueue.push(
      { status: 200, rawBody: '{not valid json' },
      { status: 200, body: { choices: [{ message: { content: '   ' } }] } },
    );
    const malformedRes = await call('post', `${C}/tests/run`, owner.token, {
      mode: 'TEXT',
      workspaceId: alpha.ws,
      model: 'groq:llama-3.1-8b-instant',
      prompt: 'Malformed test',
    });
    expect(malformedRes.status).toBe(201);
    expect(malformedRes.body.data.status).toBe('FAILED');
    const emptyRes = await call('post', `${C}/tests/run`, owner.token, {
      mode: 'TEXT',
      workspaceId: alpha.ws,
      model: 'groq:llama-3.1-8b-instant',
      prompt: 'Empty reply test',
    });
    expect(emptyRes.status).toBe(201);
    expect(emptyRes.body.data.status).toBe('FAILED');

    // Trigger 5 consecutive 429 failures on groq:llama-3.1-8b-instant to trip circuit & raise deduplicated alerts
    groqModelFail.set('llama-3.1-8b-instant', [429, 429, 429, 429, 429, 503]);
    for (let i = 0; i < 5; i++) {
      await call('post', `/workspaces/${alpha.ws}/ai/generate`, alpha.token, {
        instruction: `Trigger 429 circuit #${i}`,
        model: 'groq:llama-3.1-8b-instant',
      });
    }
    const healthMid = await ok(call('get', `${PV}/health`, owner.token));
    const groqHealth = healthMid.providers.find((p: any) => p.provider === 'GROQ');
    expect(groqHealth.metrics24h.rateLimited).toBeGreaterThanOrEqual(3);
    expect(
      healthMid.circuitBreakers.some(
        (c: any) => c.provider === 'GROQ' && c.modelId === 'groq:llama-3.1-8b-instant' && c.state === 'OPEN',
      ),
    ).toBe(true);

    // Rate-limit & failure alerts are deduplicated (at most 1 open per dedupeKey)
    const alerts = await ok(call('get', `${C}/alerts?status=OPEN`, owner.token));
    const rlAlerts = alerts.filter((a: any) => a.dedupeKey === 'rate-limit:groq');
    expect(rlAlerts.length).toBeLessThanOrEqual(1);
    const pfAlerts = alerts.filter((a: any) => a.dedupeKey === 'provider-failures:groq');
    expect(pfAlerts.length).toBeLessThanOrEqual(1);

    // Manual circuit reset clears Groq circuit breaker and records sanitized audit log
    const resetRes = await ok(
      call('post', `${PV}/GROQ/circuit/reset`, owner.token, {
        reason: 'Clear simulated Groq circuit trip',
      }),
    );
    expect(resetRes.cleared).toBeGreaterThanOrEqual(1);
    expect(
      resetRes.circuitBreakers.some(
        (c: any) => c.provider === 'GROQ' && c.modelId === 'groq:llama-3.1-8b-instant' && c.state === 'OPEN',
      ),
    ).toBe(false);

    // Timeout simulation -> AI_TIMEOUT + uncertain_cost_nanos + health metrics24h.timeouts
    await ok(
      call('put', `${C}/routes/text.generate`, owner.token, {
        primaryModel: 'groq:llama-3.1-8b-instant',
        fallbackModels: [],
        routingStrategy: 'GROQ',
        crossProviderFallback: false,
        timeoutMs: 2_000,
        reason: 'Minimum valid timeout for timeout simulation',
      }),
    );
    groqDelayMs = 2_400;
    try {
      const toErr = await err(
        call('post', `/workspaces/${alpha.ws}/ai/generate`, alpha.token, {
          instruction: 'Trigger timeout simulation',
        }),
      );
      expect(toErr).toEqual([504, 'AI_TIMEOUT']);
    } finally {
      groqDelayMs = 0;
    }
    const healthAfterTimeout = await ok(call('get', `${PV}/health`, owner.token));
    const groqTimeoutStats = healthAfterTimeout.providers.find((p: any) => p.provider === 'GROQ');
    expect(groqTimeoutStats.metrics24h.timeouts).toBeGreaterThanOrEqual(1);
    const usageAfterTimeout = await ok(call('get', `${C}/usage?transportProvider=GROQ`, owner.token));
    expect(usageAfterTimeout.uncertainCostUsd).toBeGreaterThan(0);

    // Platform key rotation invalidates stale circuit & records masked keyEvent without raw key
    await ok(call('put', `${PV}/groq/key`, owner.token, { apiKey: GROQ_KEY_ROT, reason: REASON }));
    const audit = await ok(call('get', `${C}/audit?provider=GROQ`, owner.token));
    expect(audit.keyEvents.some((e: any) => e.provider === 'GROQ' && e.action === 'ROTATED')).toBe(true);
    expect(audit.auditLogs.some((l: any) => l.action === 'ai.provider.circuit.reset')).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(GROQ_KEY_ROT);
    expect(JSON.stringify(audit)).not.toContain(GROQ_KEY);
  });
});
