/**
 * AI Task Creator over HTTP on a REAL PostgreSQL test database (never the development one).
 *
 * OpenRouter is a local stand-in. Like a real model it only sees the catalogue keys in the prompt (M1, P1, …),
 * and it answers through the JSON Schema the server sends. Tasks are created through the normal task services,
 * so the assertions read the real rows: assignees, project, tags, checklist, subtasks, custom fields,
 * dependencies, recurrence, audit log and notifications.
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
const KEY = 'sk-or-v1-platform-key-1234';

const platformSent: Array<{ to: string; template: string; text: string }> = [];
const or = {
  calls: [] as Array<{ path: string; body: any }>,
  replies: [] as Array<(body: any) => unknown>,
};
const chats = () => or.calls.filter((c) => c.path === '/chat/completions');

/** Reads "M2 = Mo Member" lines from the prompt, as a model would. */
function keyOf(body: any, name: string): string | undefined {
  const text = body.messages.map((m: any) => m.content).join('\n');
  const line = text.split('\n').find((l: string) => l.includes(`= ${name}`));
  return line?.trim().split(' = ')[0];
}
function addDays(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
}

function defaultReply(body: any): unknown {
  const name = body.response_format?.json_schema?.name;
  if (name === 'task_drafts') {
    return {
      tasks: [
        {
          ref: 'T1',
          title: 'Design the landing page for the website revamp',
          description: 'Create the new landing page design for the revamp.',
          objectives: ['Increase sign-ups'],
          deliverables: ['Figma file', 'Exported assets'],
          acceptanceCriteria: ['Approved by Ana'],
          assignees: [keyOf(body, 'Mo Member')],
          project: keyOf(body, 'Website Revamp'),
          department: keyOf(body, 'Marketing'),
          priority: 'HIGH',
          taskType: 'TASK',
          dueDate: addDays(1),
          tags: [keyOf(body, 'Design')],
          newTags: ['Landing', 'design'],
          checklist: ['Wireframe', 'Visual design', 'Wireframe'],
          subtasks: [
            {
              title: 'Collect brand assets',
              assignee: keyOf(body, 'Mo Member'),
              priority: 'MEDIUM',
            },
          ],
          customFields: [
            { field: keyOf(body, 'Channel'), value: 'web' },
            { field: keyOf(body, 'Budget'), value: 'a lot' },
          ],
          missing: ['Exact time was not given'],
        },
        {
          ref: 'T2',
          title: 'Publish the weekly website update',
          description: 'Share a short update with the team every Monday.',
          assignees: [keyOf(body, 'Ana Alpha')],
          priority: 'MEDIUM',
          taskType: 'TASK',
          dueDate: addDays(3),
          dueTime: '10:30',
          dependsOn: ['T1', 'T9'],
          recurrence: { type: 'WEEKLY', interval: 1, daysOfWeek: ['MON'] },
        },
      ],
      unmatched: ['Rahul'],
    };
  }
  if (name === 'checklist') return { items: ['Wireframe', 'Review with team', 'Hand over'] };
  if (name === 'subtasks')
    return { items: [{ title: 'Draft copy', priority: 'HIGH' }, { title: 'Pick images' }] };
  if (name === 'translation')
    return { translation: 'Landing page ka design banana hai', sourceLanguage: 'English' };
  return 'Polished text from the model';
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
      const body = b ? JSON.parse(b) : null;
      or.calls.push({ path: p, body });
      if (p === '/models') {
        return send(200, {
          data: [
            {
              id: 'openai/gpt-oss-20b',
              name: 'gpt-oss-20b',
              pricing: { prompt: '0.00000017', completion: '0.00000036' },
              architecture: { output_modalities: ['text'] },
              supported_parameters: ['response_format', 'structured_outputs'],
            },
            {
              id: 'google/gemini-2.5-flash-lite',
              name: 'Flash Lite',
              pricing: { prompt: '0.0000001', completion: '0.0000004' },
              architecture: { output_modalities: ['text'] },
              supported_parameters: ['response_format', 'structured_outputs'],
            },
          ],
        });
      }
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
      if (p === '/key') return send(200, { data: { limit: 10, usage: 0 } });
      if (p === '/audio/transcriptions')
        return send(200, {
          text: 'Kal tak Mo ko landing page design karna hai',
          usage: { seconds: 1, cost: 0.000003 },
        });
      if (p === '/chat/completions') {
        const out = (or.replies.shift() || defaultReply)(body);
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
          usage: { prompt_tokens: 500, completion_tokens: 300, cost: 0.0002 },
        });
      }
      return send(404, { error: { code: 404, message: 'unknown' } });
    }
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

describe('AI Task Creator (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let authz: any;
  let totpAt: (s: string, step: number) => string;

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
  const base = (ws: string) => `/workspaces/${ws}/tasks/ai`;

  let owner: any;
  let a: any;
  let b: any;
  let mo: any;
  let viewer: any;
  let projectId: string;
  let departmentId: string;
  let designLabel: string;
  let channelField: string;
  let budgetField: string;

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

    owner = await customer('+14155592001', 'Pat Platform');
    const setup = await ok(call('post', '/account/mfa/totp', owner.token));
    await ok(
      call('post', '/account/mfa/totp/confirm', owner.token, {
        code: totpAt(setup.secret, Math.floor(Date.now() / 30000)),
      }),
    );
    const role = await prisma.platformRole.findUniqueOrThrow({ where: { key: 'PLATFORM_OWNER' } });
    await prisma.platformAdmin.create({
      data: { userId: owner.userId, roleId: role.id, isPrimaryOwner: true },
    });
    await prisma.session.updateMany({
      where: { userId: owner.userId },
      data: { lastAuthenticatedAt: new Date(Date.now() + 3600e3) },
    });
    await ok(call('put', '/platform/ai/key', owner.token, { apiKey: KEY, reason: REASON }));
    await ok(call('post', '/platform/ai/models/refresh', owner.token));
    await ok(
      call('put', '/platform/ai/settings', owner.token, {
        maxRetries: 0,
        retryBaseDelayMs: 0,
        reason: REASON,
      }),
    );

    a = await customer('+14155592010', 'Ana Alpha', 'Alpha Co');
    b = await customer('+14155592020', 'Ben Beta', 'Beta Co');
    mo = await customer('+14155592011', 'Mo Member');
    viewer = await customer('+14155592012', 'Vi Viewer');
    await addMember(a.ws, mo.userId);
    await addMember(a.ws, viewer.userId, 'VIEWER');
    projectId = (
      await ok(
        call('post', `/workspaces/${a.ws}/projects`, a.token, {
          name: 'Website Revamp',
          identifierPrefix: 'WEB',
          visibility: 'PUBLIC',
        }),
      )
    ).id;
    departmentId = (
      await ok(
        call('post', `/workspaces/${a.ws}/departments`, a.token, {
          name: 'Marketing',
          code: 'MKT',
        }),
      )
    ).id;
    designLabel = (
      await ok(
        call('post', `/workspaces/${a.ws}/labels`, a.token, { name: 'Design', color: '#2563eb' }),
      )
    ).id;
    channelField = (
      await ok(
        call('post', `/workspaces/${a.ws}/custom-fields`, a.token, {
          name: 'Channel',
          fieldType: 'SINGLE_SELECT',
          options: [
            { label: 'Web', key: 'web' },
            { label: 'Print', key: 'print' },
          ],
        }),
      )
    ).id;
    budgetField = (
      await ok(
        call('post', `/workspaces/${a.ws}/custom-fields`, a.token, {
          name: 'Budget',
          fieldType: 'NUMBER',
        }),
      )
    ).id;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
  });

  let drafts: any[] = [];
  const INSTRUCTION =
    'Kal tak Mo ko Website Revamp ka landing page design karna hai, Rahul review karega. Har Monday team ko update bhejna hai.';

  it('describes what a draft may use, with the person marked and AI availability', async () => {
    const ctx = await ok(call('get', `${base(a.ws)}/context`, a.token));
    expect(ctx).toMatchObject({ available: true, reason: null, capabilities: { canAssign: true } });
    expect(ctx.members.find((m: any) => m.isSelf).name).toBe('Ana Alpha');
    expect(ctx.members.map((m: any) => m.name)).toEqual(expect.arrayContaining(['Mo Member']));
    expect(ctx.projects.map((p: any) => p.name)).toContain('Website Revamp');
    expect(ctx.customFields.map((f: any) => f.name)).toEqual(
      expect.arrayContaining(['Channel', 'Budget']),
    );
    expect(ctx.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('turns a Hinglish instruction into several drafts that reference only real records', async () => {
    const r = await ok(call('post', `${base(a.ws)}/drafts`, a.token, { instruction: INSTRUCTION }));
    drafts = r.drafts;
    expect(drafts).toHaveLength(2);
    const [t1, t2] = drafts;
    expect(t1).toMatchObject({
      ref: 'T1',
      assigneeIds: [mo.userId],
      projectId,
      departmentId,
      priority: 'HIGH',
      dueDate: addDays(1),
      dueTime: null,
      labelIds: [designLabel],
      newTags: ['Landing'],
      checklist: ['Wireframe', 'Visual design'],
      customFieldValues: [{ customFieldId: channelField, value: 'web' }],
    });
    // "design" matched the existing Design tag instead of creating a duplicate
    expect(t1.subtasks).toEqual([
      { title: 'Collect brand assets', assigneeId: mo.userId, dueDate: null, priority: 'MEDIUM' },
    ]);
    expect(t1.warnings.map((w: any) => w.code)).toEqual(
      expect.arrayContaining(['CUSTOM_FIELD_INVALID', 'AI_NOTE']),
    );
    expect(t2).toMatchObject({
      dueTime: '10:30',
      dependsOn: ['T1'],
      recurrence: { type: 'WEEKLY', daysOfWeek: ['MON'], interval: 1 },
    });
    expect(t2.warnings.map((w: any) => w.code)).toContain('DEPENDENCY_UNKNOWN');
    expect(r.warnings).toEqual([
      expect.objectContaining({
        code: 'UNMATCHED_ENTITY',
        message: expect.stringContaining('Rahul'),
      }),
    ]);
    expect(r.meta).toMatchObject({ model: 'openai/gpt-oss-20b', inputLanguage: 'hinglish' });

    // The model was only allowed catalogue keys
    const sent = chats().pop()!.body;
    const task = sent.response_format.json_schema.schema.properties.tasks.items;
    expect(task.properties.assignees.items.enum).toEqual(['M1', 'M2', 'M3']);
    expect(task.properties.project.enum).toEqual(['P1', null]);
    const prompt = sent.messages.map((m: any) => m.content).join('\n');
    expect(prompt).toMatch(/M1 = Ana Alpha \(you\)/);
    expect(prompt).toMatch(/Default due time: 19:00/);
    expect(prompt).toMatch(/F1 = Channel: one of web=Web, print=Print/);
    expect(prompt).not.toContain(mo.userId);
  });

  it('regenerates only the chosen sections and keeps the edits', async () => {
    const edited = { ...drafts[0], title: 'My own title', assigneeIds: [a.userId] };
    or.replies.push((body) => {
      const out: any = defaultReply(body);
      return {
        tasks: [
          {
            ...out.tasks[0],
            title: 'A brand new title',
            checklist: ['Research competitors', 'Sketch layouts'],
            assignees: [keyOf(body, 'Mo Member')],
          },
        ],
      };
    });
    const r = await ok(
      call('post', `${base(a.ws)}/drafts/regenerate`, a.token, {
        instruction: INSTRUCTION,
        draft: edited,
        sections: ['checklist'],
        feedback: 'More research steps',
      }),
    );
    expect(r.draft.checklist).toEqual(['Research competitors', 'Sketch layouts']);
    expect(r.draft.title).toBe('My own title');
    expect(r.draft.assigneeIds).toEqual([a.userId]);
    const prompt = chats()
      .pop()!
      .body.messages.map((m: any) => m.content)
      .join('\n');
    expect(prompt).toMatch(/these parts only: checklist/);
    expect(prompt).toMatch(/More research steps/);
  });

  it('runs AI actions on fields', async () => {
    expect(
      (
        await ok(
          call('post', `${base(a.ws)}/assist`, a.token, {
            action: 'improve',
            text: 'design landing pg',
          }),
        )
      ).text,
    ).toBe('Polished text from the model');
    expect(
      (
        await ok(
          call('post', `${base(a.ws)}/assist`, a.token, {
            action: 'translate',
            text: 'Design the landing page',
            targetLanguage: 'hinglish',
          }),
        )
      ).text,
    ).toBe('Landing page ka design banana hai');
    const c = await ok(
      call('post', `${base(a.ws)}/assist`, a.token, {
        action: 'checklist',
        title: 'Design the landing page',
        existing: ['wireframe'],
      }),
    );
    expect(c.items).toEqual(['Review with team', 'Hand over']);
    const s = await ok(
      call('post', `${base(a.ws)}/assist`, a.token, {
        action: 'subtasks',
        title: 'Design the landing page',
      }),
    );
    expect(s.subtasks).toEqual([
      { title: 'Draft copy', priority: 'HIGH' },
      { title: 'Pick images', priority: 'MEDIUM' },
    ]);
    // Text help and list generation are recorded (and switched) as separate features
    const count = (feature: string) =>
      prisma.aiRequest.count({ where: { workspaceId: a.ws, feature } });
    expect(await count('tasks.ai_assist.improve')).toBe(2);
    expect(await count('tasks.ai_assist.breakdown')).toBe(2);
  });

  it('re-checks edited drafts on the server and never trusts ids from the browser', async () => {
    const bad = {
      ...drafts[0],
      assigneeIds: ['00000000-0000-4000-8000-000000000000'],
      projectId: '00000000-0000-4000-8000-000000000001',
      customFieldValues: [{ customFieldId: channelField, value: 'tv' }],
    };
    const r = await ok(call('post', `${base(a.ws)}/drafts/validate`, a.token, { drafts: [bad] }));
    expect(r.ready).toBe(false);
    expect(
      r.drafts[0].warnings.filter((w: any) => w.severity === 'error').map((w: any) => w.code),
    ).toEqual(
      expect.arrayContaining(['UNKNOWN_MEMBER', 'UNKNOWN_PROJECT', 'CUSTOM_FIELD_INVALID']),
    );
    const res = await call('post', `${base(a.ws)}/create`, a.token, {
      drafts: [bad],
      idempotencyKey: 'aicreate-bad-0001',
    });
    expect([res.status, res.body.error.code]).toEqual([400, 'AI_DRAFTS_INVALID']);
    expect(await prisma.task.count({ where: { workspaceId: a.ws } })).toBe(0);
  });

  it('refuses a recurring draft without a deadline', async () => {
    const r = await ok(
      call('post', `${base(a.ws)}/drafts/validate`, a.token, {
        drafts: [{ ...drafts[1], dueDate: null, dueTime: null, dependsOn: [] }],
      }),
    );
    expect(r.drafts[0].warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'MISSING_DUE_DATE', severity: 'error' }),
      ]),
    );
  });

  it('creates confirmed drafts through the normal task path, in dependency order', async () => {
    const r = await ok(
      call('post', `${base(a.ws)}/create`, a.token, {
        drafts,
        idempotencyKey: 'aicreate-batch-0001',
      }),
    );
    expect(r).toMatchObject({ createdCount: 2, failed: [] });
    const id = (ref: string) => r.created.find((c: any) => c.ref === ref).taskId;
    const t1 = (await prisma.task.findUniqueOrThrow({
      where: { id: id('T1') },
      include: { assignments: true, labels: { include: { label: true } } } as any,
    })) as any;
    expect(t1).toMatchObject({
      title: 'Design the landing page for the website revamp',
      projectId,
      priority: 'HIGH',
    });
    expect(t1.description).toContain('**Acceptance criteria**\n- [ ] Approved by Ana');
    expect(t1.assignments.map((x: any) => x.userId)).toEqual([mo.userId]);
    expect(t1.labels.map((l: any) => l.label.name).sort()).toEqual(['Design', 'Landing']);
    // No time was given: the workspace default due time (19:00 UTC here) applies
    expect(t1.dueDate.toISOString()).toBe(`${addDays(1)}T19:00:00.000Z`);
    const items = await prisma.checklistItem.findMany({
      where: { checklist: { taskId: t1.id } } as any,
    });
    expect(items.map((i: any) => i.title).sort()).toEqual(['Visual design', 'Wireframe']);
    const sub = await prisma.task.findFirstOrThrow({ where: { parentTaskId: t1.id } });
    expect(sub.title).toBe('Collect brand assets');
    expect(
      (
        await prisma.taskCustomFieldValue.findFirstOrThrow({
          where: { taskId: t1.id, customFieldId: channelField },
        })
      ).value,
    ).toBe('web');
    expect(
      await prisma.taskCustomFieldValue.count({
        where: { taskId: t1.id, customFieldId: budgetField },
      }),
    ).toBe(0);

    const t2 = await prisma.task.findUniqueOrThrow({
      where: { id: id('T2') },
      include: { recurrenceRule: true },
    });
    expect(t2.dueDate!.toISOString()).toBe(`${addDays(3)}T10:30:00.000Z`);
    expect(t2.recurrenceRule).toMatchObject({
      recurrenceType: 'WEEKLY',
      frequency: 1,
      daysOfWeek: 'MON',
    });
    expect(
      await prisma.taskDependency.count({
        where: { predecessorTaskId: t1.id, successorTaskId: t2.id },
      }),
    ).toBe(1);

    const audits = await prisma.auditLog.findMany({
      where: { workspaceId: a.ws, action: 'TASK_CREATED_WITH_AI' },
    });
    expect(audits).toHaveLength(2);
    // The assignee hears about it through the normal notification pipeline
    let note = null;
    for (let i = 0; i < 40 && !note; i++) {
      note = await prisma.notification.findFirst({
        where: { recipientUserId: mo.userId, workspaceId: a.ws },
      });
      if (!note) await new Promise((res) => setTimeout(res, 250));
    }
    expect(note).not.toBeNull();
  });

  it('does not create duplicates when the same confirmation is retried', async () => {
    const before = await prisma.task.count({ where: { workspaceId: a.ws } });
    const r = await ok(
      call('post', `${base(a.ws)}/create`, a.token, {
        drafts,
        idempotencyKey: 'aicreate-batch-0001',
      }),
    );
    expect(r.created.every((c: any) => c.deduplicated)).toBe(true);
    expect(await prisma.task.count({ where: { workspaceId: a.ws } })).toBe(before);
  });

  it('turns a recorded voice note into an editable transcript with workspace names as hints', async () => {
    limiter.memoryStore.clear();
    const res = await request(app.getHttpServer())
      .post(`/api/v1${base(a.ws)}/transcribe/upload`)
      .set('Authorization', `Bearer ${a.token}`)
      .field('language', 'hinglish')
      .attach('file', pcmWav(1), { filename: 'voice.webm', contentType: 'audio/webm' });
    expect(res.status).toBe(201);
    expect(res.body.data.text).toBe('Kal tak Mo ko landing page design karna hai');
    const sent = or.calls.filter((c) => c.path === '/audio/transcriptions').pop()!.body;
    expect(sent.prompt).toMatch(/Mo Member/);
    expect(sent.prompt).toMatch(/Website Revamp/);
    expect(
      (await prisma.aiRequest.findFirstOrThrow({ where: { feature: 'tasks.ai_voice' } })).status,
    ).toBe('SUCCESS');
  });

  it('applies permissions and keeps workspaces apart', async () => {
    expect(
      await err(
        call('post', `${base(a.ws)}/drafts`, viewer.token, { instruction: 'Do something' }),
      ),
    ).toEqual([403, expect.any(String)]);
    expect(
      await err(call('post', `${base(a.ws)}/drafts`, b.token, { instruction: 'Do something' })),
    ).toEqual([403, expect.any(String)]);
    expect(
      await err(
        call('post', `${base(a.ws)}/create`, b.token, {
          drafts,
          idempotencyKey: 'aicreate-cross-0001',
        }),
      ),
    ).toEqual([403, expect.any(String)]);
    // Beta's own catalogue holds nothing from Alpha
    const ctx = await ok(call('get', `${base(b.ws)}/context`, b.token));
    expect(ctx.members.map((m: any) => m.name)).toEqual(['Ben Beta']);
    expect(ctx.projects).toEqual([]);
    // Alpha's ids are refused in Beta
    const r = await ok(
      call('post', `${base(b.ws)}/drafts/validate`, b.token, {
        drafts: [{ ...drafts[0], dependsOn: [] }],
      }),
    );
    expect(r.drafts[0].warnings.map((w: any) => w.code)).toEqual(
      expect.arrayContaining(['UNKNOWN_MEMBER', 'UNKNOWN_PROJECT', 'UNKNOWN_TAG']),
    );
  });

  it('explains when AI is switched off instead of failing', async () => {
    await ok(
      call('put', `/platform/ai/control/workspaces/${a.ws}/settings`, owner.token, {
        enabled: false,
        reason: REASON,
      }),
    );
    const ctx = await ok(call('get', `${base(a.ws)}/context`, a.token));
    expect(ctx).toMatchObject({
      available: false,
      reason: 'AI features are switched off in this workspace.',
    });
    expect(
      await err(call('post', `${base(a.ws)}/drafts`, a.token, { instruction: 'x y z' })),
    ).toEqual([403, 'AI_DISABLED']);
    await ok(
      call('put', `/platform/ai/control/workspaces/${a.ws}/settings`, owner.token, {
        enabled: true,
        reason: REASON,
      }),
    );
  });
});
