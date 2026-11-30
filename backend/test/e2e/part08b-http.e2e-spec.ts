import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import * as fs from 'fs';
import * as path from 'path';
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
      if (where?.id === 'e2e_session_08b_admin') {
        return {
          id: 'e2e_session_08b_admin',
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

describe('Part 08B Live HTTP Pipeline — Scheduling, Recurrence, Reminders, Location, Proof & Completion Gates (E2E)', () => {
  let app: INestApplication;
  let accessToken: string;
  const createdTaskIds: string[] = [];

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
      { sub: DEV_ADMIN_USER_ID, sessionId: 'e2e_session_08b_admin', status: 'ACTIVE' },
      { secret },
    );
  });

  afterAll(async () => {
    for (const tid of createdTaskIds) {
      fs.rmSync(path.resolve(process.cwd(), 'uploads/tasks', tid), {
        recursive: true,
        force: true,
      });
    }
    if (app) {
      await app.close();
    }
  });

  it('enforces startDate <= dueDate, binary attachments upload/download, location geofence + exception, multi-proof review, reminders, recurrence & completion gates over HTTP', async () => {
    const server = app.getHttpServer();

    // 1. Reject invalid startDate > dueDate on create
    await request(server)
      .post(`/api/v1/workspaces/${DEV_WORKSPACE_ID}/tasks/unified`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Invalid Date Task',
        startDate: '2026-12-20T12:00:00.000Z',
        dueDate: '2026-12-10T12:00:00.000Z',
      })
      .expect(400);

    // 2. Create task with Until Done + Location Policy + Multi-format Completion Proof + Completion-Based Recurrence + Reminders
    const createRes = await request(server)
      .post(`/api/v1/workspaces/${DEV_WORKSPACE_ID}/tasks/unified`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Part 08B On-Site Valve Inspection',
        description: 'Inspect valve pressure, verify on-site coordinates, and submit photo + comment proof.',
        priority: 'HIGH',
        startDate: '2026-12-01T08:00:00.000Z',
        dueDate: '2026-12-15T17:00:00.000Z',
        untilDone: true,
        requiresLocationVerification: true,
        locationVerificationConfig: {
          latitude: 25.204849,
          longitude: 55.270783,
          radiusMeters: 100,
          maxAccuracyMeters: 250,
          locationLabel: 'Station Alpha',
        },
        requiresCompletionProof: true,
        completionProofMode: 'ALL_SELECTED',
        completionProofTypes: ['PHOTO', 'COMMENT'],
        completionProofMinAttachments: 1,
        completionProofPrompt: 'Upload gauge photo + summary comment',
        reminders: [
          { reminderType: 'BEFORE_DUE_DATE', offsetMinutes: 30, channels: ['IN_APP', 'WHATSAPP'] },
        ],
        recurrenceRule: {
          recurrenceType: 'WEEKLY',
          frequency: 1,
          daysOfWeek: 'MON,THU',
          behavior: 'COMPLETION_BASED',
          endMode: 'COUNT',
          maxOccurrences: 5,
          skipMissedOccurrences: true,
        },
      })
      .expect(201);

    const taskId = createRes.body.data.primaryTask.id;
    expect(taskId).toBeTruthy();
    createdTaskIds.push(taskId);

    // 3. Check structured completion readiness -> blocked by LOCATION and COMPLETION_PROOF
    const readiness1 = await request(server)
      .get(`/api/v1/tasks/${taskId}/completion-readiness`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(readiness1.body.data.canComplete).toBe(false);
    const categories = readiness1.body.data.blockers.map((b: any) => b.category);
    expect(categories).toContain('LOCATION');
    expect(categories).toContain('COMPLETION_PROOF');

    // Attempt complete prematurely -> 400 with structured blockers
    const failComplete = await request(server)
      .post(`/api/v1/tasks/${taskId}/complete`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(400);
    const returnedBlockers =
      failComplete.body.error?.blockers || failComplete.body.errors?.blockers || failComplete.body.blockers;
    expect(['LOCATION_VERIFICATION_REQUIRED', 'TASK_COMPLETION_BLOCKED']).toContain(
      failComplete.body.error?.code,
    );
    expect(returnedBlockers?.length).toBeGreaterThanOrEqual(2);

    // 4. Location verify: outside radius -> request exception -> supervisor approves exception
    const outsideRes = await request(server)
      .post(`/api/v1/tasks/${taskId}/location/verify`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        latitude: 25.214849,
        longitude: 55.270783,
        accuracyMeters: 20,
        capturedAt: new Date().toISOString(),
        deviceSource: 'WEB',
      })
      .expect(200);
    expect(outsideRes.body.data.status).toBe('OUTSIDE_RADIUS');

    const excReqRes = await request(server)
      .post(`/api/v1/tasks/${taskId}/location/exception`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ reason: 'Shielded steel vault attenuates GPS lock' })
      .expect(200);
    expect(excReqRes.body.data.status).toBe('EXCEPTION_REQUESTED');

    const excApproveRes = await request(server)
      .post(`/api/v1/tasks/${taskId}/location/exception/review`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ decision: 'APPROVE', note: 'Verified via badge check-in' })
      .expect(200);
    expect(excApproveRes.body.data.status).toBe('EXCEPTION_APPROVED');

    // 5. Real multipart attachment upload & authorized binary download
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    const uploadRes = await request(server)
      .post(`/api/v1/tasks/${taskId}/attachments/upload`)
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', pngBytes, { filename: 'valve-gauge.png', contentType: 'image/png' })
      .expect(201);
    const attachmentId = uploadRes.body.data.id;
    expect(attachmentId).toBeTruthy();

    // Unauthenticated download rejected
    await request(server).get(`/api/v1/attachments/${attachmentId}/download?inline=1`).expect(401);

    // Authorized binary download succeeds
    const dlRes = await request(server)
      .get(`/api/v1/attachments/${attachmentId}/download?inline=1`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(Buffer.compare(dlRes.body, pngBytes)).toBe(0);

    // Reject blocked executable upload
    await request(server)
      .post(`/api/v1/tasks/${taskId}/attachments/upload`)
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', Buffer.from('MZ90'), { filename: 'malware.exe', contentType: 'application/x-msdownload' })
      .expect(400);

    // 6. Submit completion proof missing PHOTO fails, then valid PHOTO + COMMENT succeeds & reviews
    await request(server)
      .post(`/api/v1/tasks/${taskId}/completion-proof`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ proofType: 'COMMENT', notes: 'Only text submitted' })
      .expect(400);

    await request(server)
      .post(`/api/v1/tasks/${taskId}/completion-proof`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        proofType: 'MULTI',
        notes: 'Valve gauge at 42 PSI within safe range.',
        attachments: [
          {
            attachmentId,
            originalFileName: 'valve-gauge.png',
            mimeType: 'image/png',
            sizeBytes: pngBytes.length,
            storageKey: uploadRes.body.data.storageKey,
            mediaType: 'IMAGE',
          },
        ],
      })
      .expect(200);

    // Request changes blocks completion until resubmitted
    await request(server)
      .post(`/api/v1/tasks/${taskId}/completion-proofs/review`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ decision: 'REQUEST_CHANGES', rejectionReason: 'Add valve serial tag info' })
      .expect(200);

    const blockedAfterChanges = await request(server)
      .get(`/api/v1/tasks/${taskId}/completion-readiness`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(blockedAfterChanges.body.data.canComplete).toBe(false);

    // Resubmit proof & approve
    await request(server)
      .post(`/api/v1/tasks/${taskId}/completion-proof`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        proofType: 'MULTI',
        notes: 'Valve tag #VA-8892 at 42 PSI verified.',
        attachments: [
          {
            attachmentId,
            originalFileName: 'valve-gauge.png',
            mimeType: 'image/png',
            sizeBytes: pngBytes.length,
            storageKey: uploadRes.body.data.storageKey,
            mediaType: 'IMAGE',
          },
        ],
      })
      .expect(200);

    await request(server)
      .post(`/api/v1/tasks/${taskId}/completion-proofs/review`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ decision: 'APPROVE', comment: 'Verified clear photo & serial tag' })
      .expect(200);

    // 7. Recurrence PUT & Reminders/Logs GET
    await request(server)
      .put(`/api/v1/tasks/${taskId}/recurrence`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        recurrenceType: 'WEEKLY',
        frequency: 1,
        daysOfWeek: 'MON,FRI',
        behavior: 'COMPLETION_BASED',
        endMode: 'COUNT',
        maxOccurrences: 6,
      })
      .expect(200);

    const remRes = await request(server)
      .get(`/api/v1/tasks/${taskId}/reminders`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(Array.isArray(remRes.body.data.reminders)).toBe(true);
    expect(Array.isArray(remRes.body.data.deliveryLogs)).toBe(true);

    // 8. Final readiness passes & complete triggers single COMPLETION_BASED next occurrence
    const proofsCheckRes = await request(server)
      .get(`/api/v1/tasks/${taskId}/completion-proofs`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(proofsCheckRes.body.data[0]?.status).toBe('APPROVED');
    expect(proofsCheckRes.body.data[0]).toEqual(
      expect.objectContaining({
        attachments: expect.arrayContaining([
          expect.objectContaining({ mimeType: 'image/png' }),
        ]),
      }),
    );

    const readiness2 = await request(server)
      .get(`/api/v1/tasks/${taskId}/completion-readiness`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(readiness2.body.data.blockers).toEqual([]);
    expect(readiness2.body.data.canComplete).toBe(true);

    const completeRes = await request(server)
      .post(`/api/v1/tasks/${taskId}/complete`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(completeRes.body.data.status.category).toBe('DONE');
  });
});
