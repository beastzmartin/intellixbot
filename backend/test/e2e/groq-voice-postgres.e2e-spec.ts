/**
 * Groq integration, Part 02 (voice), over HTTP on a REAL PostgreSQL test database (never the development one).
 *
 * Groq and OpenRouter are local stand-ins that speak their documented speech protocols (multipart for Groq, JSON
 * base64 for OpenRouter). Recordings are generated silent PCM WAV files; no real voice, key or provider is used.
 *
 * Covers: speech catalog sync (SPEECH/MODERATION kinds), OpenRouter transcription regression, Groq multipart
 * transcription with segments and its 10-second minimum billing, Hinglish and explicit languages, media
 * validation (signature, MIME, size, duration, provider format), single-flight and cache idempotency, explicit
 * translation, opt-in text-to-speech (voice, language, length, price), DEVICE_ONLY fail-closed, voice comments
 * (segments, failure kept, author-only retry/edit) and cross-workspace attachment access.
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
const REASON = 'Automated Groq voice test';
const OR_KEY = 'sk-or-v1-voice-suite-key-0001';
const GROQ_KEY = 'gsk_voice_platform_key_000000000001';

const platformSent: Array<{ to: string; text: string }> = [];
type Call = { path: string; auth: string; type: string; raw: Buffer; body: any };
const or = { calls: [] as Call[] };
const gq = { calls: [] as Call[], fail: [] as number[], delayMs: 0 };
const orSpeech = () => or.calls.filter((c) => c.path === '/audio/transcriptions');
const gqSpeech = () => gq.calls.filter((c) => c.path.startsWith('/audio/'));

/** One multipart field's value from a raw body. */
function part(raw: Buffer, name: string): string | null {
  const esc = name.replace(/[[\]]/g, '\\$&');
  const m = raw
    .toString('latin1')
    .match(
      new RegExp(
        `name="${esc}"(?:; filename="[^"]*")?\\r\\n(?:Content-Type: [^\\r]*\\r\\n)?\\r\\n([\\s\\S]*?)\\r\\n--`,
      ),
    );
  return m ? m[1] : null;
}

const stub = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const u = new URL(req.url || '/', 'http://stub');
    const type = String(req.headers['content-type'] || '');
    const body = type.includes('json') && raw.length ? JSON.parse(raw.toString()) : null;
    const auth = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const send = (code: number, b: unknown, headers: Record<string, string> = {}) =>
      res
        .writeHead(code, { 'content-type': 'application/json', ...headers })
        .end(JSON.stringify(b));
    if (u.pathname.startsWith('/or/')) {
      const p = u.pathname.slice(3);
      or.calls.push({ path: p, auth, type, raw, body });
      if (p === '/models')
        return send(200, {
          data: [
            {
              id: 'openai/gpt-oss-20b',
              name: 'gpt-oss-20b',
              pricing: { prompt: '0.0000001', completion: '0.0000004' },
              architecture: { input_modalities: ['text'], output_modalities: ['text'] },
            },
          ],
        });
      if (p === '/audio/transcriptions/models')
        return send(200, {
          data: [
            {
              id: 'openai/whisper-large-v3-turbo',
              name: 'Whisper Turbo',
              pricing: { prompt: '0.00000333' },
              architecture: { input_modalities: ['audio'], output_modalities: ['text'] },
            },
          ],
        });
      if (auth !== OR_KEY) return send(401, { error: { code: 401, message: 'bad key' } });
      if (p === '/key') return send(200, { data: { label: 'k', limit: 10, usage: 1 } });
      if (p === '/audio/transcriptions')
        return send(200, {
          text: 'OpenRouter transcript',
          duration: 2,
          usage: { seconds: 2, cost: 0.0000067 },
        });
      return send(404, { error: { code: 404, message: 'unknown' } });
    }
    if (u.pathname.startsWith('/groq/openai/v1/')) {
      const p = u.pathname.slice('/groq/openai/v1'.length);
      gq.calls.push({ path: p, auth, type, raw, body });
      if (auth !== GROQ_KEY) return send(401, { error: { message: 'Invalid API Key' } });
      if (p === '/models')
        return send(200, {
          object: 'list',
          data: [
            { id: 'openai/gpt-oss-20b', active: true, context_window: 131072 },
            { id: 'whisper-large-v3', active: true, context_window: 448 },
            { id: 'whisper-large-v3-turbo', active: true, context_window: 448 },
            { id: 'canopylabs/orpheus-v1-english', active: true, context_window: 4000 },
            { id: 'meta-llama/llama-prompt-guard-2-22m', active: true, context_window: 512 },
          ],
        });
      const failure = p.startsWith('/audio/') ? gq.fail.shift() : undefined;
      if (failure) return send(failure, { error: { message: `stub failure ${failure}` } });
      const respond = () => {
        if (p === '/audio/speech')
          return res
            .writeHead(200, { 'content-type': 'audio/wav', 'x-request-id': 'req_tts' })
            .end(pcmWav(0.5));
        if (p === '/audio/transcriptions' || p === '/audio/translations') {
          if (!type.startsWith('multipart/form-data'))
            return send(400, { error: { message: 'not multipart' } });
          const translated = p === '/audio/translations';
          return send(200, {
            text: translated ? 'Call the client tomorrow' : 'kal client ko call karna',
            language: 'hindi',
            duration: 2.5,
            segments: [
              { id: 0, start: 0, end: 1.2, text: ' kal client ko' },
              { id: 1, start: 1.2, end: 2.5, text: ' call karna' },
            ],
            x_groq: { id: `req_${gq.calls.length}` },
          });
        }
        return send(404, { error: { message: 'unknown' } });
      };
      if (gq.delayMs) return void setTimeout(respond, gq.delayMs);
      return respond();
    }
    const j = raw.length ? JSON.parse(raw.toString()) : {};
    if (j.messaging_product)
      platformSent.push({
        to: `+${j.to}`,
        text: (j.template?.components || [])
          .flatMap((c: any) => (c.parameters || []).map((x: any) => x.text))
          .join(' | '),
      });
    return send(200, { id: 'm', messages: [{ id: 'platform-msg' }] });
  });
});

jest.setTimeout(120_000);

describe('Groq voice intelligence (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let authz: any;
  let voiceComments: any;
  let totpAt: (s: string, step: number) => string;
  let seq = 0;

  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    p: string,
    token?: string,
    body?: object,
  ) => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const upload = (
    p: string,
    token: string,
    file: Buffer,
    mime: string,
    fields: Record<string, string> = {},
  ) => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)
      .post(`/api/v1${p}`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', file, { filename: 'note.wav', contentType: mime });
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return r;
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
  const addMember = async (workspaceId: string, userId: string, roleKey = 'MEMBER') => {
    const role = await prisma.role.findFirstOrThrow({
      where: { key: roleKey, scope: 'WORKSPACE', workspaceId: null },
    });
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId, roleId: role.id, status: 'ACTIVE', memberType: 'EMPLOYEE' },
    });
    authz.invalidatePermissionCache(workspaceId, userId, false);
  };
  const PV = '/platform/ai/providers';
  const AI = (ws: string) => `/workspaces/${ws}/ai`;
  const platformSettings = (patch: object) =>
    ok(call('put', '/platform/ai/settings', owner.token, { ...patch, reason: REASON }));
  const price = (body: object) =>
    ok(
      call('put', `${PV}/models/price`, owner.token, {
        source: 'Test fixture price',
        reason: REASON,
        ...body,
      }),
    );
  const wav = (seconds: number) => {
    const b = pcmWav(seconds);
    // A unique sample per recording so the transcript cache does not answer
    b.writeInt16LE(++seq, 44);
    return b;
  };
  const transcribe = (ws: string, token: string, audio: Buffer, extra: object = {}) =>
    call('post', `${AI(ws)}/transcribe`, token, {
      audioBase64: audio.toString('base64'),
      ...extra,
    });
  const lastRequest = (where: object = {}) =>
    prisma.aiRequest.findFirstOrThrow({ where, orderBy: { createdAt: 'desc' } });

  let owner: any;
  let a: any;
  let b: any;
  let mate: any;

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
    const { TaskVoiceCommentService } =
      await import('../../src/modules/tasks/services/task-voice-comment.service');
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
    voiceComments = app.get(TaskVoiceCommentService);

    const c = await customer('+14155594001', 'Pat Platform');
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
    a = await customer('+14155594010', 'Ana Alpha', 'Alpha Voice');
    b = await customer('+14155594020', 'Ben Beta', 'Beta Voice');
    mate = await customer('+14155594011', 'Mo Mate');
    await addMember(a.ws, mate.userId);
    await ok(call('put', '/platform/ai/key', owner.token, { apiKey: OR_KEY, reason: REASON }));
    await ok(call('post', '/platform/ai/models/refresh', owner.token));
    await platformSettings({
      maxRetries: 0,
      defaultTranscriptionModel: 'openai/whisper-large-v3-turbo',
      transcriptionFallbackModels: [],
    });
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
  });

  it('keeps OpenRouter transcription unchanged (JSON base64 body)', async () => {
    const r = await ok(transcribe(a.ws, a.token, wav(2), { language: 'en' }));
    expect(r).toMatchObject({
      text: 'OpenRouter transcript',
      segments: [],
      meta: { transportProvider: 'OPENROUTER' },
    });
    const sent = orSpeech().at(-1)!;
    expect(sent.body).toMatchObject({
      model: 'openai/whisper-large-v3-turbo',
      response_format: 'verbose_json',
      language: 'en',
    });
    expect(sent.body.input_audio).toMatchObject({ format: 'wav', data: expect.any(String) });
    expect(gqSpeech()).toHaveLength(0);
  });

  it('syncs Groq speech and moderation models (catalog kinds widened) with documented capabilities', async () => {
    await ok(call('put', `${PV}/groq/key`, owner.token, { apiKey: GROQ_KEY, reason: REASON }));
    await ok(call('post', `${PV}/groq/models/sync`, owner.token));
    const rows = await prisma.aiModel.findMany({
      where: { provider: 'GROQ' },
      orderBy: { id: 'asc' },
    });
    expect(rows.map((m) => [m.id, m.kind])).toEqual([
      ['groq:canopylabs/orpheus-v1-english', 'SPEECH'],
      ['groq:meta-llama/llama-prompt-guard-2-22m', 'MODERATION'],
      ['groq:openai/gpt-oss-20b', 'TEXT'],
      ['groq:whisper-large-v3', 'TRANSCRIPTION'],
      ['groq:whisper-large-v3-turbo', 'TRANSCRIPTION'],
    ]);
    expect(JSON.parse(rows[0].capabilitiesJson)).toMatchObject({
      voices: expect.arrayContaining(['troy']),
      languages: ['en'],
      maxInputChars: 200,
    });
    await ok(
      call('put', `${PV}/routing`, owner.token, {
        providers: { GROQ: { enabled: true } },
        reason: REASON,
      }),
    );
    await price({ modelId: 'groq:whisper-large-v3-turbo', audioPerHourUsd: 0.04 });
    await price({ modelId: 'groq:whisper-large-v3', audioPerHourUsd: 0.111 });
    expect(
      await err(
        call('put', `${PV}/models/price`, owner.token, {
          modelId: 'groq:whisper-large-v3',
          promptPerMillionUsd: 1,
          completionPerMillionUsd: 1,
          source: 'x',
          reason: REASON,
        }),
      ),
    ).toEqual([400, 'AI_PRICE_INVALID']);
    await platformSettings({ defaultTranscriptionModel: 'groq:whisper-large-v3-turbo' });
  });

  it('transcribes on Groq as multipart with segments, billing at least 10 seconds', async () => {
    const r = await ok(
      upload(`${AI(a.ws)}/transcribe/upload`, a.token, wav(2), 'audio/wav', { language: 'hi' }),
    );
    expect(r).toMatchObject({
      text: 'kal client ko call karna',
      durationSeconds: 2.5,
      segments: [
        { start: 0, end: 1.2, text: 'kal client ko' },
        { start: 1.2, end: 2.5, text: 'call karna' },
      ],
      meta: { transportProvider: 'GROQ', model: 'groq:whisper-large-v3-turbo' },
    });
    const sent = gqSpeech().at(-1)!;
    expect(sent.path).toBe('/audio/transcriptions');
    expect(part(sent.raw, 'model')).toBe('whisper-large-v3-turbo');
    expect(part(sent.raw, 'language')).toBe('hi');
    expect(part(sent.raw, 'response_format')).toBe('verbose_json');
    const row = await prisma.aiRequest.findUniqueOrThrow({ where: { id: r.meta.requestId } });
    // 10 s × $0.04/h = $0.000111…
    expect(row).toMatchObject({
      transportProvider: 'GROQ',
      operation: 'TRANSCRIBE',
      costSource: 'ESTIMATED',
      costNanos: 111111n,
      audioSeconds: 2.5,
    });
    expect(
      await prisma.aiRequestAttempt.count({
        where: { requestId: row.id, transportProvider: 'GROQ', status: 'SUCCESS' },
      }),
    ).toBe(1);
  });

  it('sends a Hinglish style prompt (no forced language) and maps language names', async () => {
    await ok(transcribe(a.ws, a.token, wav(1), { language: 'hinglish', vocabulary: 'Pump House' }));
    let sent = gqSpeech().at(-1)!;
    expect(part(sent.raw, 'language')).toBeNull();
    expect(part(sent.raw, 'prompt')).toMatch(
      /^Haan ji, kal subah client ko call karna hai.*Pump House/s,
    );
    await ok(transcribe(a.ws, a.token, wav(1), { language: 'bengali' }));
    sent = gqSpeech().at(-1)!;
    expect(part(sent.raw, 'language')).toBe('bn');
  });

  it('refuses invalid, oversized, too long and unsupported audio before any provider call', async () => {
    const before = gqSpeech().length + orSpeech().length;
    expect(
      await err(transcribe(a.ws, a.token, Buffer.from('%PDF-1.7 definitely not audio'))),
    ).toEqual([415, 'AI_UNSUPPORTED_AUDIO']);
    expect(
      await err(upload(`${AI(a.ws)}/transcribe/upload`, a.token, wav(1), 'text/html')),
    ).toEqual([415, 'AI_UNSUPPORTED_AUDIO']);
    // ADTS AAC: OpenRouter takes it, Groq does not; with only Groq configured it is refused
    const aac = Buffer.concat([
      Buffer.from([0xff, 0xf1, 0x50, 0x80, 0x02, 0x1f, 0xfc]),
      Buffer.alloc(4000),
    ]);
    expect(await err(transcribe(a.ws, a.token, aac))).toEqual([415, 'AI_UNSUPPORTED_AUDIO']);
    const adpcm = wav(1);
    adpcm.writeUInt16LE(0x11, 20);
    expect(await err(transcribe(a.ws, a.token, adpcm))).toEqual([415, 'AI_UNSUPPORTED_AUDIO']);
    await platformSettings({ maxAudioBytes: 10_000 });
    expect(await err(transcribe(a.ws, a.token, wav(2)))).toEqual([413, 'AI_INPUT_TOO_LARGE']);
    await platformSettings({ maxAudioBytes: 25 * 1024 * 1024, maxAudioSeconds: 5 });
    expect(await err(transcribe(a.ws, a.token, wav(6)))).toEqual([413, 'AI_INPUT_TOO_LARGE']);
    await platformSettings({ maxAudioSeconds: 900 });
    expect(gqSpeech().length + orSpeech().length).toBe(before);
  });

  it('pays once for the same recording sent twice at once or again later', async () => {
    const audio = wav(1);
    const calls = gqSpeech().length;
    gq.delayMs = 300;
    const [x, y] = await Promise.all([
      ok(transcribe(a.ws, a.token, audio)),
      ok(transcribe(a.ws, a.token, audio)),
    ]);
    gq.delayMs = 0;
    expect(gqSpeech().length).toBe(calls + 1);
    expect(x.meta.requestId).toBe(y.meta.requestId);
    const again = await ok(transcribe(a.ws, a.token, audio));
    expect(again.meta.cached).toBe(true);
    expect(gqSpeech().length).toBe(calls + 1);
    expect(
      await prisma.aiRequest.count({
        where: { inputHash: { not: null }, status: 'SUCCESS', id: x.meta.requestId },
      }),
    ).toBe(1);
  });

  it('translates speech to English only on a model that offers translation', async () => {
    const calls = gqSpeech().length;
    expect(
      await err(
        call('post', `${AI(a.ws)}/translate-audio`, a.token, {
          audioBase64: wav(1).toString('base64'),
        }),
      ),
    ).toEqual([503, 'AI_MODEL_UNAVAILABLE']);
    expect(gqSpeech().length).toBe(calls);
    await platformSettings({
      featureModels: { 'audio.translate': { model: 'groq:whisper-large-v3' } },
    });
    const r = await ok(
      call('post', `${AI(a.ws)}/translate-audio`, a.token, {
        audioBase64: wav(1).toString('base64'),
      }),
    );
    expect(r).toMatchObject({
      text: 'Call the client tomorrow',
      language: 'en',
      sourceLanguage: 'hindi',
      translated: true,
    });
    const sent = gqSpeech().at(-1)!;
    expect(sent.path).toBe('/audio/translations');
    expect(part(sent.raw, 'model')).toBe('whisper-large-v3');
    expect(await lastRequest({ operation: 'TRANSLATE' })).toMatchObject({
      feature: 'audio.translate',
      transportProvider: 'GROQ',
    });
  });

  it('synthesises speech only when switched on, within documented voices, languages and length', async () => {
    const speech = (body: object) => call('post', `${AI(a.ws)}/speech`, a.token, body);
    expect(await err(speech({ text: 'Hello team' }))).toEqual([403, 'AI_DISABLED']);
    const M = 'groq:canopylabs/orpheus-v1-english';
    expect(
      await err(
        call('put', `${PV}/speech`, owner.token, {
          speechEnabled: true,
          defaultSpeechModel: M,
          defaultSpeechVoice: 'bogus',
          reason: REASON,
        }),
      ),
    ).toEqual([400, 'AI_SETTINGS_INVALID']);
    await ok(
      call('put', `${PV}/speech`, owner.token, {
        speechEnabled: true,
        defaultSpeechModel: M,
        defaultSpeechVoice: 'troy',
        reason: REASON,
      }),
    );
    // Unknown price: never on platform credits
    expect(await err(speech({ text: 'Hello team' }))).toEqual([503, 'AI_MODEL_UNAVAILABLE']);
    await price({ modelId: M, perMillionCharactersUsd: 22 });
    const res = await speech({ text: 'Hello team' });
    expect(res.status).toBe(201);
    expect(res.headers['content-type']).toMatch(/^audio\/wav/);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.body.subarray(0, 4).toString()).toBe('RIFF');
    expect(gqSpeech().at(-1)!.body).toEqual({
      model: 'canopylabs/orpheus-v1-english',
      input: 'Hello team',
      voice: 'troy',
      response_format: 'wav',
    });
    expect(await lastRequest({ operation: 'SYNTHESIZE' })).toMatchObject({
      inputChars: 10,
      costNanos: 220000n,
      transportProvider: 'GROQ',
      status: 'SUCCESS',
    });
    const calls = gqSpeech().length;
    expect(await err(speech({ text: 'Namaste team', language: 'hi' }))).toEqual([
      422,
      'AI_UNSUPPORTED_LANGUAGE',
    ]);
    expect(await err(speech({ text: 'x'.repeat(201) }))).toEqual([413, 'AI_INPUT_TOO_LARGE']);
    expect(await err(speech({ text: 'Hello', voice: 'fritz' }))).toEqual([400, 'AI_INVALID_INPUT']);
    expect(gqSpeech().length).toBe(calls);
  });

  describe('voice comments', () => {
    let taskId: string;
    let attachmentId: string;

    it('saves a voice comment with a timestamped transcript', async () => {
      const t = await ok(
        call('post', `/workspaces/${a.ws}/tasks/unified`, a.token, { title: 'Fix the pump' }),
      );
      taskId = t.primaryTask?.id ?? t.task?.id ?? t.id;
      const att = await ok(
        upload(`/tasks/${taskId}/attachments/upload`, a.token, wav(3), 'audio/wav'),
      );
      attachmentId = att.id;
      const c = await ok(
        call('post', `/tasks/${taskId}/comments`, a.token, {
          content: '',
          voiceAttachmentId: attachmentId,
          transcribe: true,
        }),
      );
      expect(c).toMatchObject({
        transcriptStatus: 'DONE',
        transcript: 'kal client ko call karna',
        transcriptOriginal: 'kal client ko call karna',
        transcriptSegments: [
          { start: 0, end: 1.2, text: 'kal client ko' },
          { start: 1.2, end: 2.5, text: 'call karna' },
        ],
        voiceDurationSeconds: 3,
      });
    });

    it('keeps the comment and its audio when transcription fails; only the author retries and edits', async () => {
      // A fresh recording: the same audio would be answered from the transcript cache without a provider call
      const second = (await ok(upload(`/tasks/${taskId}/attachments/upload`, a.token, wav(3), 'audio/wav'))).id;
      gq.fail = [500];
      const c = await ok(
        call('post', `/tasks/${taskId}/comments`, a.token, {
          content: 'see audio',
          voiceAttachmentId: second,
          transcribe: true,
        }),
      );
      expect(c).toMatchObject({
        transcriptStatus: 'FAILED',
        voiceAttachmentId: second,
        content: 'see audio',
      });
      expect(
        await prisma.taskAttachment.count({ where: { id: second, deletedAt: null } }),
      ).toBe(1);
      expect(
        await err(call('post', `/tasks/${taskId}/comments/${c.id}/transcript/retry`, mate.token)),
      ).toEqual([403, 'VOICE_COMMENT_NOT_AUTHOR']);
      const retried = await ok(
        call('post', `/tasks/${taskId}/comments/${c.id}/transcript/retry`, a.token),
      );
      expect(retried).toMatchObject({ transcriptStatus: 'DONE', transcriptAttempts: 2 });
      const calls = gqSpeech().length;
      expect(
        (await ok(call('post', `/tasks/${taskId}/comments/${c.id}/transcript/retry`, a.token)))
          .transcriptStatus,
      ).toBe('DONE');
      expect(gqSpeech().length).toBe(calls);
      expect(
        await err(
          call('patch', `/tasks/${taskId}/comments/${c.id}/transcript`, mate.token, {
            transcript: 'hijack',
          }),
        ),
      ).toEqual([403, 'VOICE_COMMENT_NOT_AUTHOR']);
      const edited = await ok(
        call('patch', `/tasks/${taskId}/comments/${c.id}/transcript`, a.token, {
          transcript: 'Call the client tomorrow at 10',
        }),
      );
      expect(edited).toMatchObject({
        transcript: 'Call the client tomorrow at 10',
        transcriptOriginal: 'kal client ko call karna',
        transcriptEditedBy: a.userId,
      });
      const list = await ok(call('get', `/tasks/${taskId}/comments`, a.token));
      expect(list.find((x: any) => x.id === c.id)).toMatchObject({
        transcript: 'Call the client tomorrow at 10',
      });
    });

    it('never lets another workspace use the voice attachment', async () => {
      const t = await ok(
        call('post', `/workspaces/${b.ws}/tasks/unified`, b.token, { title: 'Beta task' }),
      );
      const betaTask = t.primaryTask?.id ?? t.task?.id ?? t.id;
      const calls = gqSpeech().length;
      const [status] = await err(
        call('post', `/tasks/${betaTask}/comments`, b.token, {
          content: '',
          voiceAttachmentId: attachmentId,
          transcribe: true,
        }),
      );
      expect([400, 403, 404]).toContain(status);
      const [status2] = await err(
        call('post', `/tasks/${taskId}/comments`, b.token, {
          content: '',
          voiceAttachmentId: attachmentId,
          transcribe: true,
        }),
      );
      expect([403, 404]).toContain(status2);
      expect(gqSpeech().length).toBe(calls);
    });

    it('fails closed for DEVICE_ONLY on every cloud speech path, keeping the voice comment', async () => {
      await prisma.aiWorkspaceSettings.upsert({
        where: { workspaceId: a.ws },
        create: {
          workspaceId: a.ws,
          configJson: JSON.stringify({ voiceProcessing: 'DEVICE_ONLY' }),
        },
        update: { configJson: JSON.stringify({ voiceProcessing: 'DEVICE_ONLY' }) },
      });
      const before = { gq: gqSpeech().length, or: orSpeech().length };
      expect(await err(transcribe(a.ws, a.token, wav(1)))).toEqual([
        403,
        'AI_CLOUD_AUDIO_DISABLED',
      ]);
      expect(
        await err(
          call('post', `${AI(a.ws)}/translate-audio`, a.token, {
            audioBase64: wav(1).toString('base64'),
          }),
        ),
      ).toEqual([403, 'AI_CLOUD_AUDIO_DISABLED']);
      expect(
        await err(
          upload(`/workspaces/${a.ws}/tasks/ai/transcribe/upload`, a.token, wav(1), 'audio/wav'),
        ),
      ).toEqual([403, 'AI_CLOUD_AUDIO_DISABLED']);
      const c = await ok(
        call('post', `/tasks/${taskId}/comments`, a.token, {
          content: '',
          voiceAttachmentId: attachmentId,
          transcribe: true,
        }),
      );
      expect(c).toMatchObject({ transcriptStatus: 'UNAVAILABLE', voiceAttachmentId: attachmentId });
      await voiceComments.settled();
      expect({ gq: gqSpeech().length, or: orSpeech().length }).toEqual(before);
      await prisma.aiWorkspaceSettings.update({
        where: { workspaceId: a.ws },
        data: { configJson: '{}' },
      });
    });
  });
});
