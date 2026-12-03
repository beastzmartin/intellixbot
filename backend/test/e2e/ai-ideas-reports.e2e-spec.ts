/**
 * AI Ideas and AI Reports over HTTP on a REAL PostgreSQL test database (never the development one).
 *
 * OpenRouter is a local stand-in. Like a real model it only sees what the prompt holds (idea text, comment keys
 * C1…, candidate keys I1…, department keys D1…, catalogue keys P1…, numbered facts F1…) and answers through the
 * JSON Schema the server sends. Assertions read real rows and compare AI evidence with the Report Center's own
 * figures, and check that hidden ideas and other workspaces never reach a prompt.
 */
import * as ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as path from 'path';

function testUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const m = fs
    .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
    .match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_ai_insights_test');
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
const KEY = 'sk-or-v1-platform-key-ideas-reports';
const OTP = '246810';

const or = { calls: [] as Array<{ path: string; body: any }> };
const sent: Array<{ to: string; text: string }> = [];
const codeFor = (to: string) =>
  [...sent]
    .reverse()
    .find((m) => m.to === to && /\b\d{6}\b/.test(m.text))
    ?.text.match(/\b\d{6}\b/)?.[0];
const chats = () => or.calls.filter((c) => c.path === '/chat/completions');
const promptOf = (body: any): string => body.messages.map((m: any) => m.content).join('\n');
const schemaOf = (body: any): string => body.response_format?.json_schema?.name;

/** Keys of lines like "[C1] …", "[I2] …". */
const bracketKeys = (text: string, letter: string) =>
  [...text.matchAll(new RegExp(`\\[(${letter}\\d+)\\]`, 'g'))].map((m) => m[1]);
/** "P1=Roadmap" or "D2: Sales" */
const keyFor = (text: string, name: string) =>
  text.match(new RegExp(`([A-Z]\\d+)\\s*[=:]\\s*${name}`))?.[1];
/** "F7 Overview › Overdue = 3" */
const fact = (text: string, label: string) =>
  text.match(new RegExp(`(F\\d+) [^\\n]*› ${label} = ([^\\n]+)`));

function reply(body: any): unknown {
  const text = promptOf(body);
  switch (schemaOf(body)) {
    case 'structured_idea':
      return {
        title: 'Self-service refund portal',
        summary: 'Let customers request refunds online.',
        objective: 'Cut refund handling time',
        expectedBenefits: ['Faster refunds', 'Fewer support calls'],
        category: 'customer experience',
        implementationApproach: 'Add a refund form to the help centre.',
        estimatedEffort: { level: 'M', rationale: 'A form and an approval step' },
        risks: ['Fraud'],
        nextSteps: ['Talk to finance'],
        priority: 'HIGH',
        tags: ['refunds'],
        openQuestions: ['Who approves refunds?'],
      };
    case 'idea_improve':
      return {
        title: 'Clearer title',
        description: 'Better description',
        changes: ['Sharper title'],
      };
    case 'idea_feasibility':
      return {
        overall: 'HIGH',
        summary: 'Feasible',
        dimensions: [{ dimension: 'technical', rating: 'HIGH', reasoning: 'Simple form' }],
        assumptions: [],
        blockers: [],
        openQuestions: [],
      };
    case 'idea_summarize':
      return { summary: 'Short summary', keyPoints: ['One'] };
    case 'idea_discussion': {
      const keys = bracketKeys(text, 'C');
      return {
        summary: 'People support the idea and suggest a pilot.',
        sentiment: 'POSITIVE',
        themes: [{ text: 'Support', refs: keys.slice(0, 2) }],
        agreements: [],
        concerns: [],
        openQuestions: [],
        suggestionHighlights: [{ text: 'Pilot first', refs: keys.slice(-1) }],
      };
    }
    case 'similar_ideas':
      return {
        matches: bracketKeys(text, 'I')
          .slice(0, 1)
          .map((key) => ({ key, relation: 'DUPLICATE', reason: 'Same goal' })),
      };
    case 'project_proposal':
      return {
        name: 'Refund portal project',
        summary: 'Build the portal.',
        objectives: ['Launch'],
        inScope: ['Form'],
        outOfScope: [],
        deliverables: ['Portal'],
        milestones: [{ name: 'MVP', description: 'First version', durationWeeks: 4 }],
        risks: [{ risk: 'Fraud', mitigation: 'Manual review' }],
        successMetrics: ['Refund time halved'],
        departments: [keyFor(text, 'Engineering')].filter(Boolean),
        estimatedDuration: '6 weeks',
      };
    case 'report_request':
      return {
        reportType: 'TASK',
        name: 'Overdue on Roadmap',
        period: { preset: 'LAST_30_DAYS', basis: 'DUE', startDate: null, endDate: null },
        departments: [keyFor(text, 'Engineering')].filter(Boolean),
        members: [],
        projects: [keyFor(text, 'Roadmap')].filter(Boolean),
        relation: 'ASSIGNED_TO',
        statusKeys: ['OVERDUE'],
        priorities: [],
        kinds: [],
        titleSearch: '',
        extraColumns: ['overdue_duration', 'made_up_column'],
        groupBy: 'NONE',
        format: 'XLSX',
        unmatched: ['Rahul'],
        assumptions: ['Last 30 days'],
        explanation: 'Overdue tasks on Roadmap',
      };
    case 'report_insights': {
      const total = fact(text, 'Total tasks');
      const overdue = fact(text, 'Overdue');
      const change = text.match(/(F\d+) Change › Total tasks/);
      return {
        headline: `${overdue?.[2] ?? '0'} tasks are overdue`,
        executiveSummary: `There are ${total?.[2] ?? '0'} tasks in scope; 987 of them were moved.`,
        sections: [
          {
            topic: 'overdue',
            summary: `${overdue?.[2]} overdue tasks need attention.`,
            evidence: [overdue?.[1] || 'F1'],
          },
          ...(change
            ? [{ topic: 'comparison', summary: 'More tasks than before.', evidence: [change[1]] }]
            : []),
        ],
        recommendations: [
          {
            title: 'Review overdue work',
            detail: 'Start with the oldest.',
            priority: 'HIGH',
            evidence: [overdue?.[1] || 'F1'],
          },
        ],
        dataGaps: [],
      };
    }
    default:
      return 'text';
  }
}

const stub = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const u = new URL(req.url || '/', 'http://stub');
    const send = (code: number, body: unknown) =>
      res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (!u.pathname.startsWith('/or/')) {
      const j = b ? JSON.parse(b) : {};
      if (j.messaging_product)
        sent.push({
          to: `+${j.to}`,
          text: (j.template?.components || [])
            .flatMap((c: any) => (c.parameters || []).map((x: any) => x.text))
            .join(' | '),
        });
      return send(200, { id: 'm', messages: [{ id: 'x' }] });
    }
    const p = u.pathname.slice(3);
    const body = b && req.headers['content-type']?.includes('json') ? JSON.parse(b) : null;
    or.calls.push({ path: p, body });
    if (p === '/models')
      return send(200, {
        data: [
          {
            id: 'openai/gpt-oss-20b',
            name: 'gpt-oss-20b',
            pricing: { prompt: '0.00000017', completion: '0.00000036' },
            architecture: { output_modalities: ['text'] },
            supported_parameters: ['response_format', 'structured_outputs'],
          },
        ],
      });
    if (p === '/audio/transcriptions/models')
      return send(200, {
        data: [
          {
            id: 'openai/whisper-large-v3-turbo',
            name: 'Whisper',
            pricing: { prompt: '0.00000333' },
          },
        ],
      });
    if (req.headers.authorization !== `Bearer ${KEY}`)
      return send(401, { error: { code: 401, message: 'bad key' } });
    if (p === '/audio/transcriptions')
      return send(200, {
        text: 'Refunds should be self-service',
        usage: { seconds: 1, cost: 0.000003 },
      });
    if (p === '/chat/completions') {
      const out = reply(body);
      return send(200, {
        id: `gen-${or.calls.length}`,
        model: body.model,
        choices: [
          {
            message: {
              role: 'assistant',
              content: typeof out === 'string' ? out : JSON.stringify(out),
            },
          },
        ],
        usage: { prompt_tokens: 400, completion_tokens: 200, cost: 0.0001 },
      });
    }
    return send(404, { error: { code: 404, message: 'unknown' } });
  });
});

jest.setTimeout(120_000);

describe('AI Ideas and AI Reports (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let authz: any;
  let worker: any;
  let token = '';
  let owner = '';
  let ownerId = '';
  let aiSettings: any;
  let ws = '';
  let otherWs = '';
  let otherToken = '';
  let eng = '';
  let project = '';
  const u: Record<string, { token: string; id: string }> = {};
  let statusBy: Record<string, string> = {};

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = (method: Method, p: string, body?: object, as = token) => {
    limiter.memoryStore.clear();
    const r = (request(app.getHttpServer()) as any)
      [method](`/api/v1${p}`)
      .set('Authorization', `Bearer ${as}`);
    return body ? r.send(body) : r;
  };
  const ok = async (method: Method, p: string, body?: object, as = token) => {
    const res = await call(method, p, body, as);
    if (![200, 201].includes(res.status))
      throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const fail = async (method: Method, p: string, body?: object, as = token) => {
    const res = await call(method, p, body, as);
    return [res.status, res.body.error?.code];
  };
  const ai = (s: string, w = ws) => `/workspaces/${w}/ai/${s}`;
  /**
   * Workspace AI settings are set by platform administrators (Super Admin); the workspace endpoint refuses them.
   * This suite has no platform admin, so it writes them the way the Super Admin endpoint does.
   */
  const setAi = async (patch: object) => {
    expect(await fail('put', `/workspaces/${ws}/ai/settings`, patch)).toEqual([
      403,
      'AI_MANAGED_BY_PLATFORM',
    ]);
    const settings = aiSettings;
    const current = await settings.workspaceConfig(ws);
    await settings.saveWorkspaceConfig(ws, { ...current, ...patch }, ownerId);
  };
  const idea = (body: object, as = token) => ok('post', `/workspaces/${ws}/ideas`, body, as);
  let keyNo = 0;
  const task = (title: string, d: any = {}) => {
    const { category = 'NOT_STARTED', assignees = [], ...data } = d;
    return prisma.task.create({
      data: {
        workspaceId: ws,
        taskNumber: ++keyNo,
        taskKey: `AIR-${keyNo}`,
        title,
        statusId: statusBy[category],
        createdBy: ownerId,
        ownerId,
        projectId: project,
        ...data,
        assignments: {
          create: assignees.map((userId: string) => ({
            workspaceId: ws,
            userId,
            assignedBy: ownerId,
          })),
        },
      },
    });
  };
  const day = (n: number) => new Date(Date.now() + n * 86_400_000);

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
      DEFAULT_TEST_OTP: OTP,
      INTELLIX_API_URL: s,
      INTELLIX_ACCESS_TOKEN: 'x',
      EMAIL_API_URL: s,
      EMAIL_API_KEY: 'x',
      ADMIN_PHONE_NUMBER: '',
      PLATFORM_ADMIN_ALLOWED_IPS: '',
      OPENROUTER_API_BASE: `${s}/or`,
      OPENROUTER_API_KEY: KEY,
      AI_BACKGROUND_JOBS: 'false',
      REPORT_JOB_BACKOFF_MS: '10',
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
    const { ReportWorkerService } =
      await import('../../src/modules/reports/center/report-worker.service');
    const { AiCatalogService } = await import('../../src/modules/ai/services/ai-catalog.service');
    const { AiSettingsService, normalizePlatformConfig } =
      await import('../../src/modules/ai/services/ai-settings.service');
    const { EntitlementsService } =
      await import('../../src/modules/saas/core/entitlements.service');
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
    aiSettings = app.get(AiSettingsService);
    limiter = app.get(RateLimiterService);
    authz = app.get(AuthorizationService);
    worker = app.get(ReportWorkerService);
    // The platform key comes from OPENROUTER_API_KEY; no retries keep failures fast
    await app.get(AiCatalogService).refresh();
    const settings = app.get(AiSettingsService);
    await settings.savePlatformConfig(
      normalizePlatformConfig({
        ...(await settings.platformConfig()),
        maxRetries: 0,
        retryBaseDelayMs: 0,
      }),
      null,
    );

    const login = async (phoneNumber: string) => {
      limiter.memoryStore.clear();
      const c = (
        await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber })
      ).body.data;
      limiter.memoryStore.clear();
      const v = await request(app.getHttpServer())
        .post('/api/v1/auth/verify-otp')
        .send({ challengeId: c?.challengeId, otp: codeFor(phoneNumber) || OTP });
      if (!v.body.data)
        throw new Error(`login ${phoneNumber}: ${JSON.stringify(v.body)} ${JSON.stringify(c)}`);
      return v.body.data;
    };
    const s1 = await login('+14155597001');
    token = owner = s1.tokens.accessToken;
    ownerId = s1.user.id;
    await ok('post', '/users/me/onboarding', {
      displayName: 'Olga Owner',
      workspaceName: 'Insight Co',
      workspaceType: 'BUSINESS',
    });
    ws = (await ok('get', '/me/context')).workspaces.find((w: any) => w.type !== 'PERSONAL').id;
    await prisma.workspaceSubscription.update({
      where: { workspaceId: ws },
      data: { overrides: JSON.stringify({ limits: { seats: null } }) },
    });
    app.get(EntitlementsService).invalidate(ws);
    await ok('patch', `/workspaces/${ws}/settings`, {
      enabledModules: [
        'tasks',
        'projects',
        'ideas',
        'employees',
        'departments',
        'approvals',
        'reports',
        'activity',
        'calendar',
      ],
      acknowledgeDependencyWarnings: true,
    });
    eng = (await ok('post', `/workspaces/${ws}/departments`, { name: 'Engineering', code: 'ENG' }))
      .id;
    project = (
      await ok('post', `/workspaces/${ws}/projects`, {
        name: 'Roadmap',
        identifierPrefix: 'RDM',
        visibility: 'PUBLIC',
      })
    ).id;
    let n = 2;
    for (const [key, accountType] of [
      ['alice', 'EMPLOYEE'],
      ['mo', 'EMPLOYEE'],
      ['vic', 'VIEWER'],
    ]) {
      const phoneNumber = `+1415559700${n++}`;
      await ok('post', `/workspaces/${ws}/people/accounts`, {
        accountType,
        fullName: `${key} person`,
        phoneNumber,
        activationMethod: 'DIRECT',
      });
      const session = await login(phoneNumber);
      u[key] = { token: session.tokens.accessToken, id: session.user.id };
    }
    await prisma.departmentMember.create({
      data: { departmentId: eng, userId: u.alice.id, addedBy: ownerId },
    });
    for (const key of Object.keys(u)) authz.invalidatePermissionCache(ws, u[key].id, false);
    const st = await prisma.taskStatus.findMany({ where: { workspaceId: ws } });
    statusBy = Object.fromEntries(
      ['NOT_STARTED', 'ACTIVE', 'DONE'].map((c) => [
        c,
        st.find((x) => x.category === c)?.id as string,
      ]),
    );
    for (const c of Object.keys(statusBy))
      statusBy[c] ||= (
        await prisma.taskStatus.create({ data: { workspaceId: ws, name: c, category: c } })
      ).id;

    const s2 = await login('+14155597099');
    otherToken = s2.tokens.accessToken;
    await ok(
      'post',
      '/users/me/onboarding',
      { displayName: 'Ben Beta', workspaceName: 'Beta Co', workspaceType: 'BUSINESS' },
      otherToken,
    );
    otherWs = (await ok('get', '/me/context', undefined, otherToken)).workspaces.find(
      (w: any) => w.type !== 'PERSONAL',
    ).id;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
  });

  // ==== Ideas =====================================================================================================

  let open: any;
  let privateIdea: any;
  let teamIdea: any;

  it('reports which idea features are available', async () => {
    const c = await ok('get', ai('ideas/context'));
    expect(c.available).toBe(true);
    expect(c.features.structure).toEqual({
      available: true,
      reason: null,
      code: null,
      dailyLimit: null,
    });
    expect(c.actions).toEqual([
      'improve',
      'expand',
      'summarize',
      'alternatives',
      'feasibility',
      'action_plan',
    ]);
    const v = await ok('get', ai('ideas/context'), undefined, u.vic.token);
    expect(v.features.structure.available).toBe(false);
    expect(v.features.structure).toMatchObject({
      code: 'AI_FORBIDDEN',
      reason: 'Your role does not include AI features.',
    });
  });

  it('turns rough thoughts and a voice note into a structured draft without saving anything', async () => {
    const before = await prisma.workspaceIdea.count();
    const t = await ok('post', ai('ideas/transcribe'), {
      audioBase64: pcmWav(1).toString('base64'),
      language: 'en',
    });
    expect(t.text).toBe('Refunds should be self-service');
    const r = await ok('post', ai('ideas/structure'), {
      text: 'refunds take too long, customers should do it themselves',
    });
    expect(r.idea).toMatchObject({
      title: 'Self-service refund portal',
      category: 'CUSTOMER_EXPERIENCE',
      priority: 'HIGH',
    });
    expect(r.idea.estimatedEffort).toEqual({
      level: 'M',
      label: '1–2 weeks',
      rationale: 'A form and an approval step',
    });
    expect(r.description).toContain('## Expected benefits\n- Faster refunds');
    expect(await prisma.workspaceIdea.count()).toBe(before);
    const ledger = await prisma.aiRequest.findMany({
      where: { workspaceId: ws, feature: { in: ['ideas.ai_voice', 'ideas.ai_structure'] } },
    });
    expect(ledger.map((l) => l.status).sort()).toEqual(['SUCCESS', 'SUCCESS']);
    // Viewers cannot create ideas, so they cannot draft them either
    expect(await fail('post', ai('ideas/structure'), { text: 'x' }, u.vic.token)).toEqual([
      403,
      'IDEA_ACTION_DENIED',
    ]);
  });

  it('runs idea actions within the idea’s space and permissions', async () => {
    open = await idea({
      title: 'Customer feedback portal',
      description: 'Collect customer feedback in one portal',
      visibility: 'WORKSPACE',
    });
    privateIdea = await idea({
      title: 'Customer feedback survey portal',
      description: 'Secret customer feedback plan',
      visibility: 'PRIVATE',
    });
    teamIdea = await idea({
      title: 'Engineering on-call rota',
      description: 'Rota for the team',
      visibility: 'DEPARTMENTS',
      departmentIds: [eng],
    });

    const improved = await ok('post', ai('ideas/actions'), { action: 'improve', ideaId: open.id });
    expect(improved.result).toEqual({
      title: 'Clearer title',
      description: 'Better description',
      changes: ['Sharper title'],
    });
    expect(improved.canApply).toBe(true);
    expect(improved.source.ideaId).toBe(open.id);
    // Nothing is written back by the AI call
    expect((await prisma.workspaceIdea.findUniqueOrThrow({ where: { id: open.id } })).title).toBe(
      'Customer feedback portal',
    );

    const asMo = await ok(
      'post',
      ai('ideas/actions'),
      { action: 'feasibility', ideaId: open.id },
      u.mo.token,
    );
    expect(asMo.result.overall).toBe('HIGH');
    expect(asMo.canApply).toBe(false);

    const calls = chats().length;
    // Sketchpad (private) and Team Room ideas are invisible to others: same answer as a missing idea, and no AI call
    expect(
      await fail(
        'post',
        ai('ideas/actions'),
        { action: 'summarize', ideaId: privateIdea.id },
        u.mo.token,
      ),
    ).toEqual([404, 'IDEA_NOT_FOUND']);
    expect(
      await fail(
        'post',
        ai('ideas/actions'),
        { action: 'summarize', ideaId: teamIdea.id },
        u.mo.token,
      ),
    ).toEqual([404, 'IDEA_NOT_FOUND']);
    expect(
      (
        await ok(
          'post',
          ai('ideas/actions'),
          { action: 'summarize', ideaId: teamIdea.id },
          u.alice.token,
        )
      ).result.summary,
    ).toBe('Short summary');
    expect(chats().length).toBe(calls + 1);
    expect(await fail('post', ai('ideas/actions'), { action: 'summarize' })).toEqual([
      400,
      'IDEA_AI_SUBJECT',
    ]);
    expect(
      await fail('post', ai('ideas/actions'), { action: 'summarize', ideaId: open.id }, otherToken),
    ).toEqual([403, expect.any(String)]);
  });

  it('summarises discussions with exact counts and real comment references', async () => {
    const calls = chats().length;
    const empty = await ok('post', ai(`ideas/${open.id}/discussion-summary`), {});
    expect(empty).toMatchObject({ summary: null, insufficient: true, meta: null });
    expect(chats().length).toBe(calls);

    const c1 = await ok(
      'post',
      `/workspaces/${ws}/ideas/${open.id}/comments`,
      { body: 'Love this' },
      u.mo.token,
    );
    const c2 = await ok(
      'post',
      `/workspaces/${ws}/ideas/${open.id}/comments`,
      { body: 'Yes please' },
      u.alice.token,
    );
    const c3 = await ok(
      'post',
      `/workspaces/${ws}/ideas/${open.id}/comments`,
      { body: 'Pilot with one team', kind: 'SUGGESTION' },
      u.alice.token,
    );
    await ok('post', `/workspaces/${ws}/ideas/${open.id}/vote`, undefined, u.mo.token);
    await ok('post', `/workspaces/${ws}/ideas/${open.id}/vote`, undefined, u.alice.token);
    const s = await ok('post', ai(`ideas/${open.id}/discussion-summary`), {});
    expect(s.counts).toMatchObject({
      votes: 2,
      comments: 2,
      suggestions: { total: 1, open: 1, accepted: 0, declined: 0 },
      participants: 2,
      analysed: 3,
    });
    expect(s.summary.sentiment).toBe('POSITIVE');
    expect(s.summary.themes[0].commentIds).toEqual([c1.id, c2.id]);
    expect(s.summary.suggestionHighlights[0].commentIds).toEqual([c3.id]);
  });

  it('finds similar ideas only among ideas the person can see', async () => {
    const dup = await idea({
      title: 'Feedback portal for customers',
      description: 'A portal where customers leave feedback',
      visibility: 'WORKSPACE',
    });
    const free = await ok('post', ai('ideas/similar'), { ideaId: open.id }, u.mo.token);
    expect(free.explained).toBe(false);
    expect(free.meta).toBeNull();
    expect(free.matches.map((m: any) => m.id)).toContain(dup.id);
    expect(free.matches.map((m: any) => m.id)).not.toContain(privateIdea.id);

    const explained = await ok(
      'post',
      ai('ideas/similar'),
      { ideaId: open.id, explain: true },
      u.mo.token,
    );
    expect(explained.matches[0]).toMatchObject({ relation: 'DUPLICATE', reason: 'Same goal' });
    const prompt = promptOf(chats()[chats().length - 1].body);
    expect(prompt).not.toContain('Secret customer feedback plan');

    const mine = await ok('post', ai('ideas/similar'), { ideaId: open.id });
    expect(mine.matches.map((m: any) => m.id)).toContain(privateIdea.id);
  });

  it('drafts an editable project proposal with real departments only', async () => {
    const p = await ok('post', ai(`ideas/${open.id}/proposal`), {});
    expect(p.proposal.departments).toEqual([{ id: eng, name: 'Engineering' }]);
    expect(p.proposal.milestones[0]).toEqual({
      name: 'MVP',
      description: 'First version',
      durationWeeks: 4,
    });
    expect(p.description).toContain('_From the idea “Customer feedback portal”._');
    expect(p.canCreateProject).toBe(true);
    expect(await prisma.project.count({ where: { workspaceId: ws } })).toBe(1);
  });

  it('converts an approved idea into tasks only with authorised confirmation', async () => {
    const review = await idea({
      title: 'Needs a decision',
      visibility: 'WORKSPACE',
      requiresApproval: true,
    });
    expect(await fail('get', ai(`ideas/${review.id}/task-plan`))).toEqual([
      409,
      'APPROVAL_REQUIRED',
    ]);

    const plan = await ok('get', ai(`ideas/${open.id}/task-plan`));
    expect(plan.instruction).toContain('Idea: Customer feedback portal');
    expect(plan.requiresShareConfirmation).toBe(false);
    expect(await fail('get', ai(`ideas/${open.id}/task-plan`), undefined, u.vic.token)).toEqual([
      403,
      'IDEA_ACTION_DENIED',
    ]);

    const mine = await task('Build the feedback form');
    const notMine = await prisma.task.create({
      data: {
        workspaceId: ws,
        taskNumber: ++keyNo,
        taskKey: `AIR-${keyNo}`,
        title: 'Someone else',
        statusId: statusBy.NOT_STARTED,
        createdBy: u.alice.id,
        ownerId: u.alice.id,
      },
    });
    expect(
      await fail('post', ai(`ideas/${open.id}/link-tasks`), { taskIds: [mine.id, notMine.id] }),
    ).toEqual([409, 'IDEA_TASKS_NOT_LINKABLE']);
    expect(
      await fail('post', ai(`ideas/${privateIdea.id}/link-tasks`), { taskIds: [mine.id] }),
    ).toEqual([409, 'CONFIRM_SHARE_REQUIRED']);

    const second = await task('Announce the portal');
    const linked = await ok('post', ai(`ideas/${open.id}/link-tasks`), {
      taskIds: [second.id, mine.id],
    });
    expect(linked).toMatchObject({
      ideaId: open.id,
      taskId: mine.id,
      taskIds: [mine.id, second.id],
    });
    const row = await prisma.workspaceIdea.findUniqueOrThrow({
      where: { id: open.id },
      include: { stage: true },
    });
    expect(row).toMatchObject({
      linkedTaskId: mine.id,
      status: 'CONVERTED',
      conversionState: 'SUCCEEDED',
    });
    expect(row.stage?.kind).toBe('CONVERTED');
    const activity = await prisma.ideaActivity.findFirstOrThrow({
      where: { ideaId: open.id, action: 'CONVERTED' },
    });
    expect(JSON.parse(activity.detail || '{}')).toMatchObject({
      taskIds: [mine.id, second.id],
      viaAi: true,
    });
    expect(await fail('post', ai(`ideas/${open.id}/link-tasks`), { taskIds: [mine.id] })).toEqual([
      409,
      'IDEA_ALREADY_CONVERTED',
    ]);
  });

  it('respects feature switches and daily limits set in AI settings', async () => {
    await setAi({
      disabledFeatures: ['ideas.ai_similar'],
      featureDailyLimits: { 'ideas.ai_assist': 1 },
    });
    const c = await ok('get', ai('ideas/context'));
    expect(c.features.similar).toMatchObject({
      available: false,
      reason: 'This AI feature is switched off in this workspace.',
    });
    expect(c.features.assist.dailyLimit).toBe(1);
    expect(
      await fail('post', ai('ideas/similar'), { ideaId: privateIdea.id, explain: true }),
    ).toEqual([403, 'AI_DISABLED']);
    // The free ranking needs no AI and still works
    const free = await ok('post', ai('ideas/similar'), { ideaId: privateIdea.id });
    expect(free.explained).toBe(false);
    expect(free.matches.length).toBeGreaterThan(0);

    // Earlier assist calls today count towards the limit
    expect(
      await fail('post', ai('ideas/actions'), {
        action: 'improve',
        ideaId: teamIdea.id,
        regenerate: true,
      }),
    ).toEqual([429, 'AI_DAILY_LIMIT_REACHED']);
    const overview = await ok('get', `/workspaces/${ws}/ai`);
    const ideas = overview.featureGroups.find((g: any) => g.key === 'ideas');
    expect(ideas.features.find((f: any) => f.key === 'ideas.ai_similar').offByWorkspace).toBe(true);
    await setAi({
      disabledFeatures: [],
      featureDailyLimits: {},
    });
    expect(
      (
        await ok('post', ai('ideas/actions'), {
          action: 'improve',
          ideaId: teamIdea.id,
          regenerate: true,
        })
      ).result.title,
    ).toBe('Clearer title');
  });

  // ==== Reports ===================================================================================================

  it('builds a validated report configuration from a request', async () => {
    const r = await ok('post', ai('reports/build'), {
      request: 'Overdue tasks on Roadmap for Engineering and Rahul, last month',
    });
    expect(r.problem).toBeNull();
    expect(r.config.scope).toMatchObject({ projectIds: [project], departmentIds: [eng] });
    expect(r.config.filters.statusKeys).toEqual(['OVERDUE']);
    expect(r.config.period).toMatchObject({ preset: 'LAST_30_DAYS', basis: 'DUE' });
    const keys = r.config.columns.map((c: any) => c.key);
    expect(keys).toContain('overdue_duration');
    expect(keys).not.toContain('made_up_column');
    expect(r.warnings.join(' ')).toMatch(/made_up_column/);
    expect(r.unmatched).toEqual(['Rahul']);
    expect(r.config.sharing.visibility).toBe('PRIVATE');
    expect(r.preview).toBeTruthy();
    // The prompt holds this workspace's names only
    const prompt = promptOf(chats()[chats().length - 1].body);
    expect(prompt).toContain('=Roadmap');
    expect(prompt).not.toContain('Beta Co');
  });

  it('writes insights grounded in the Report Center’s own figures', async () => {
    await task('Late one', { dueDate: day(-3), assignees: [u.alice.id] });
    await task('Late two', { dueDate: day(-2), assignees: [u.mo.id] });
    await task('Done', { category: 'DONE', dueDate: day(-1), completedAt: day(-1) });
    await task('Upcoming', { dueDate: day(4) });
    const config = { period: { preset: 'LAST_30_DAYS', basis: 'CREATED' } };
    const page = await ok('post', `/workspaces/${ws}/report-insights/query/overview`, {
      config: { reportType: 'TASK', ...config },
    });
    const figure = (k: string) => page.metrics.find((m: any) => m.key === k).value;

    const r = await ok('post', ai('reports/analyze'), { view: 'overview', config, depth: 'quick' });
    expect(r.status).toBe('READY');
    const overdue = r.analysis.sections.find((s: any) => s.topic === 'overdue');
    expect(overdue.evidence[0]).toMatchObject({
      label: 'Overview › Overdue',
      value: figure('overdue'),
    });
    expect(r.analysis.headline).toBe(`${figure('overdue')} tasks are overdue`);
    // A number the data does not contain is flagged, never passed off as a figure
    expect(r.analysis.summaryUnverified).toEqual([987]);
    expect(r.totalTasks).toBe(figure('total'));
    expect(r.branding.siteName).toBeTruthy();
    const ledger = await prisma.aiRequest.findFirstOrThrow({
      where: { workspaceId: ws, feature: 'reports.ai_summary' },
    });
    expect(ledger.status).toBe('SUCCESS');

    const again = await ok('post', ai('reports/analyze'), {
      view: 'overview',
      config,
      depth: 'quick',
    });
    expect(again.meta.cached).toBe(true);
    const fresh = await ok('post', ai('reports/analyze'), {
      view: 'overview',
      config,
      depth: 'quick',
      regenerate: true,
    });
    expect(fresh.meta.cached).toBe(false);
  });

  it('compares with the previous period using computed changes', async () => {
    const r = await ok('post', ai('reports/analyze'), {
      view: 'overview',
      config: { period: { preset: 'LAST_30_DAYS', basis: 'CREATED' } },
      depth: 'detailed',
      compare: true,
    });
    expect(r.comparison.available).toBe(true);
    expect(r.comparison.previousLabel).toMatch(/to/);
    const comparison = r.analysis.sections.find((s: any) => s.topic === 'comparison');
    expect(comparison.evidence[0].label).toBe('Change › Total tasks (now vs previous)');
    expect(r.sources).toEqual(
      expect.arrayContaining(['overview', 'deadlines', 'workload', 'projects', 'approvals']),
    );
    expect(
      await prisma.aiRequest.count({ where: { workspaceId: ws, feature: 'reports.ai_analysis' } }),
    ).toBe(1);

    const all = await ok('post', ai('reports/analyze'), {
      view: 'overview',
      config: { period: { preset: 'ALL_TIME' } },
      depth: 'quick',
      compare: true,
    });
    expect(all.comparison).toMatchObject({
      available: false,
      reason: expect.stringMatching(/start and an end/),
    });
  });

  it('says when there is no data instead of asking the AI', async () => {
    const calls = chats().length;
    const r = await ok(
      'post',
      ai('reports/analyze', otherWs),
      { view: 'overview', config: {}, depth: 'quick' },
      otherToken,
    );
    expect(r).toMatchObject({ status: 'INSUFFICIENT_DATA', analysis: null, meta: null });
    expect(chats().length).toBe(calls);
    expect(
      await fail(
        'post',
        ai('reports/analyze'),
        { view: 'overview', config: {}, depth: 'quick' },
        otherToken,
      ),
    ).toEqual([403, expect.any(String)]);
    expect(
      await fail(
        'post',
        ai('reports/analyze'),
        { view: 'overview', config: {}, depth: 'quick' },
        u.vic.token,
      ),
    ).toEqual([403, 'AI_FORBIDDEN']);
  });

  it('adds AI insights to generated files and keeps them on the report', async () => {
    const created = await ok('post', `/workspaces/${ws}/generated-reports`, {
      config: {
        reportType: 'TASK',
        columns: [{ key: 'task_key' }, { key: 'title' }],
        output: { format: 'XLSX', aiInsights: true },
      },
    });
    await worker.drain();
    const report = await ok('get', `/workspaces/${ws}/generated-reports/${created.id}`);
    expect(report.status).toBe('COMPLETED');
    const saved = await ok('get', ai(`reports/generated/${created.id}/insights`));
    expect(saved.insights.status).toBe('READY');
    expect(saved.insights.analysis.sections[0].evidence[0].label).toBe('Report › Overdue');

    const link = await ok(
      'post',
      `/workspaces/${ws}/generated-reports/${created.id}/download-link`,
    );
    const res = await (request(app.getHttpServer()) as any)
      .get(`/api/v1${link.url}`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((r: any, cb: any) => {
        const b: Buffer[] = [];
        r.on('data', (c: Buffer) => b.push(c));
        r.on('end', () => cb(null, Buffer.concat(b)));
      });
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(res.body);
    const sheet = book.getWorksheet('AI insights');
    expect(sheet).toBeTruthy();
    const text = sheet!.getSheetValues().flat().join(' ');
    expect(text).toContain('Review overdue work');
    expect(text).toContain('Unverified figures: 987');

    const rewritten = await ok('post', ai(`reports/generated/${created.id}/insights`), {
      depth: 'detailed',
      regenerate: true,
    });
    expect(rewritten.insights.depth).toBe('detailed');
    expect(
      await fail('get', ai(`reports/generated/${created.id}/insights`), undefined, otherToken),
    ).toEqual([403, expect.any(String)]);
  });

  it('never fails a report because AI is switched off', async () => {
    await setAi({ disabledFeatures: ['reports'] });
    const created = await ok('post', `/workspaces/${ws}/generated-reports`, {
      config: {
        reportType: 'TASK',
        columns: [{ key: 'task_key' }],
        output: { format: 'PDF', aiInsights: true },
      },
    });
    await worker.drain();
    const report = await ok('get', `/workspaces/${ws}/generated-reports/${created.id}`);
    expect(report.status).toBe('COMPLETED');
    const saved = await ok('get', ai(`reports/generated/${created.id}/insights`));
    expect(saved.insights).toMatchObject({
      status: 'FAILED',
      message: 'This AI feature is switched off in this workspace.',
    });
    expect(await fail('post', ai('reports/build'), { request: 'anything' })).toEqual([
      403,
      'AI_DISABLED',
    ]);
    await setAi({ disabledFeatures: [] });
  });
});
