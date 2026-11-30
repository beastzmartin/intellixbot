import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/core/database/prisma.service';
import { RedisService } from '../../src/core/cache/redis.service';
import { DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID } from '../../src/core/database/dev-fallback.store';
import { TransformResponseInterceptor } from '../../src/common/interceptors/transform-response.interceptor';
import { RequestIdMiddleware } from '../../src/common/middleware/request-id.middleware';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

function makeP1001PrismaWithValidSession() {
  const rejectDb = () =>
    jest.fn().mockImplementation(async () => {
      throw Object.assign(new Error("Can't reach database server at localhost:5432"), {
        code: 'P1001',
      });
    });

  const makeModelDelegate = () =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') return undefined;
          return rejectDb();
        },
      },
    );

  const sessionDelegate = {
    findUnique: jest.fn().mockImplementation(async ({ where }) => {
      if (where?.id === 'e2e_session_admin_1') {
        return {
          id: 'e2e_session_admin_1',
          userId: DEV_ADMIN_USER_ID,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 3600_000),
          user: {
            id: DEV_ADMIN_USER_ID,
            displayName: 'Muzammil Khan',
            phoneNumber: '+919876543210',
            status: 'ACTIVE',
            accountType: 'INTERNAL',
            deletedAt: null,
          },
        };
      }
      return null;
    }),
  };

  return new Proxy(
    {
      $connect: jest.fn().mockResolvedValue(undefined),
      $disconnect: jest.fn().mockResolvedValue(undefined),
      $transaction: jest.fn().mockImplementation(async () => {
        throw Object.assign(new Error("Can't reach database server at localhost:5432"), {
          code: 'P1001',
        });
      }),
      session: sessionDelegate,
    },
    {
      get(target: any, prop) {
        if (prop in target) return target[prop];
        if (prop === 'then') return undefined;
        target[prop] = makeModelDelegate();
        return target[prop];
      },
    },
  );
}

describe('Part 08A Live HTTP Controller Pipeline (E2E)', () => {
  let app: INestApplication;
  let accessToken: string;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const mockPrisma = makeP1001PrismaWithValidSession();
    const mockRedis = {
      onModuleInit: jest.fn(),
      onModuleDestroy: jest.fn(),
      getClient: jest.fn(() => null),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
      isReady: jest.fn().mockReturnValue(false),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .overrideProvider(RedisService)
      .useValue(mockRedis)
      .compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.use(new RequestIdMiddleware().use);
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

    const jwtService = moduleRef.get(JwtService);
    const configService = moduleRef.get(ConfigService);
    const secret = configService.get<string>(
      'auth.jwtSecret',
      'dev_test_jwt_access_token_secret_strictly_32_chars',
    );
    accessToken = jwtService.sign(
      { sub: DEV_ADMIN_USER_ID, sessionId: 'e2e_session_admin_1', status: 'ACTIVE' },
      { secret },
    );
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('rejects unauthenticated requests with 401 and allows complete Part 08A HTTP workflows under strict forbidNonWhitelisted DTO validation', async () => {
    const server = app.getHttpServer();

    // 1. Auth gate verification
    await request(server)
      .post('/api/v1/tasks/query')
      .send({ workspaceId: DEV_WORKSPACE_ID })
      .expect(401);

    // 2. Create-context fetch
    const ctxRes = await request(server)
      .get(`/api/v1/workspaces/${DEV_WORKSPACE_ID}/tasks/create-context`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(ctxRes.body.data.workspace.id).toBe(DEV_WORKSPACE_ID);

    // 3. Create unified task with checklists, multi proofTypes, links, instructions, location policy, reminders, recurrence
    const createRes = await request(server)
      .post(`/api/v1/workspaces/${DEV_WORKSPACE_ID}/tasks/unified`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Part 08A Live HTTP E2E Task',
        description: 'End-to-end validation over HTTP',
        priority: 'HIGH',
        dueDate: '2026-12-15T12:00:00.000Z',
        assigneeIds: [DEV_ADMIN_USER_ID],
        watcherIds: [DEV_ADMIN_USER_ID],
        instructions: 'Follow safety manual strictly',
        links: [{ label: 'Runbook', url: 'https://example.com/runbook' }],
        requiresLocationVerification: true,
        locationVerificationConfig: { radiusMeters: 200 },
        recurrenceRule: { recurrenceType: 'WEEKLY', frequency: 1, behavior: 'SCHEDULE_BASED', endMode: 'NEVER' },
        checklists: [
          {
            title: 'Site Readiness',
            items: [
              {
                title: 'Capture gauge photo',
                instructions: 'Ensure reading is crisp',
                isRequired: true,
                proofRequired: true,
                proofTypes: ['PHOTO', 'VOICE_NOTE'],
              },
              {
                title: 'Inspect seal integrity',
                isRequired: true,
              },
            ],
          },
        ],
      })
      .expect(201);

    const task = createRes.body.data.primaryTask;
    expect(task.id).toBeDefined();
    expect(task.checklists).toHaveLength(1);
    const clId = task.checklists[0].id;
    const item1 = task.checklists[0].items[0];
    const item2 = task.checklists[0].items[1];

    // 4. Submit VOICE_NOTE proof via checklist-items/:itemId/submit-proof
    await request(server)
      .post(`/api/v1/checklist-items/${item1.id}/submit-proof`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        proofType: 'VOICE_NOTE',
        comment: 'Gauge reading nominal at 4.2 bar',
        attachments: [
          {
            fileName: 'reading.webm',
            mimeType: 'audio/webm',
            sizeBytes: 4096,
            storageKey: 'uploads/reading.webm',
          },
        ],
      })
      .expect(201);

    // 5. Reorder checklist items with orderedItemIds
    const reorderRes = await request(server)
      .patch(`/api/v1/checklists/${clId}/items/reorder`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ orderedItemIds: [item2.id, item1.id] })
      .expect(200);
    expect(reorderRes.body.data[0].id).toBe(item2.id);

    // 6. Duplicate checklist & Archive/Restore checklist item
    const dupClRes = await request(server)
      .post(`/api/v1/checklists/${clId}/duplicate`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(201);
    expect(dupClRes.body.data.id).not.toBe(clId);

    await request(server)
      .post(`/api/v1/checklist-items/${item2.id}/archive`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    await request(server)
      .post(`/api/v1/checklist-items/${item2.id}/restore`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    // 7. Full PATCH /tasks/:taskId edit preserving item1 & clearing dueDate + OCC 409 check
    const latestTaskRes = await request(server)
      .get(`/api/v1/tasks/${task.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const latestVersion = latestTaskRes.body.data.version;

    const patchRes = await request(server)
      .patch(`/api/v1/tasks/${task.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Part 08A Live HTTP E2E Task Updated',
        priority: 'URGENT',
        dueDate: null,
        assigneeIds: [DEV_ADMIN_USER_ID],
        expectedVersion: latestVersion,
        checklists: [
          {
            id: clId,
            title: 'Site Readiness Renamed',
            items: [
              { id: item1.id, title: 'Capture gauge photo', isRequired: true, proofRequired: true, proofTypes: ['PHOTO', 'VOICE_NOTE'] },
              { id: item2.id, title: 'Inspect seal integrity', isRequired: false },
              { title: 'Sign handover log', isRequired: true },
            ],
          },
        ],
      })
      .expect(200);
    expect(patchRes.body.data.title).toBe('Part 08A Live HTTP E2E Task Updated');
    expect(patchRes.body.data.dueDate).toBeNull();
    expect(patchRes.body.data.checklists[0].items.some((i: any) => i.id === item1.id && i.isCompleted)).toBe(true);

    // Stale OCC write MUST return 409 Conflict
    await request(server)
      .patch(`/api/v1/tasks/${task.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ title: 'Should Fail OCC', expectedVersion: 1 })
      .expect(409);

    // 8. Query endpoint with scope, statusFilter, sortBy, groupBy, includeCounts
    const queryRes = await request(server)
      .post('/api/v1/tasks/query')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        workspaceId: DEV_WORKSPACE_ID,
        scope: 'MINE',
        mineMode: 'ASSIGNED_TO_ME',
        statusFilter: 'REPEATING',
        sortBy: 'PRIORITY',
        groupBy: 'STATUS',
        includeCounts: true,
        limit: 50,
        offset: 0,
      })
      .expect(200);
    expect(queryRes.body.data.data.some((t: any) => t.id === task.id)).toBe(true);
    expect(queryRes.body.data.meta.statusCounts.REPEATING).toBeGreaterThanOrEqual(1);

    // 9. Saved View + Execute Saved View + Task Table Preferences roundtrip
    const viewRes = await request(server)
      .post(`/api/v1/workspaces/${DEV_WORKSPACE_ID}/views`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'High Priority Board',
        viewType: 'BOARD',
        shareScope: 'WORKSPACE',
        isPinned: true,
        filters: { priorities: ['URGENT', 'HIGH'] },
      })
      .expect(201);
    const viewId = viewRes.body.data.id;

    const execRes = await request(server)
      .get(`/api/v1/views/${viewId}/tasks?limit=25`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(execRes.body.data.view.id).toBe(viewId);

    const prefPut = await request(server)
      .put(`/api/v1/workspaces/${DEV_WORKSPACE_ID}/task-table-preferences`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        contextKey: 'TASKS_HUB',
        viewMode: 'TABLE',
        visibleColumns: ['title', 'status', 'priority', 'checklists'],
        columnWidths: { title: 380 },
        sortBy: 'DUE_DATE',
        sortDirection: 'asc',
        groupBy: 'PRIORITY',
        defaultSavedViewId: viewId,
      })
      .expect(200);
    expect(prefPut.body.data.visibleColumns).toEqual(['title', 'status', 'priority', 'checklists']);

    const prefGet = await request(server)
      .get(`/api/v1/workspaces/${DEV_WORKSPACE_ID}/task-table-preferences?contextKey=TASKS_HUB`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(prefGet.body.data.visibleColumns).toEqual(['title', 'status', 'priority', 'checklists']);
    expect(prefGet.body.data.defaultSavedViewId).toBe(viewId);
  });
});
