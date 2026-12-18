import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { HealthModule } from '../../src/modules/health/health.module';
import { SystemModule } from '../../src/modules/system/system.module';
import { PrismaService } from '../../src/core/database/prisma.service';
import { RedisService } from '../../src/core/cache/redis.service';
import { TransformResponseInterceptor } from '../../src/common/interceptors/transform-response.interceptor';
import { RequestIdMiddleware } from '../../src/common/middleware/request-id.middleware';

describe('Backend Core API (E2E Tests)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [HealthModule, SystemModule],
    })
      .overrideProvider(PrismaService)
      .useValue({
        checkHealth: jest.fn().mockResolvedValue({ isHealthy: true, latencyMs: 3 }),
        $connect: jest.fn().mockResolvedValue(undefined),
        $disconnect: jest.fn().mockResolvedValue(undefined),
      })
      .overrideProvider(RedisService)
      .useValue({
        checkHealth: jest.fn().mockResolvedValue({ isHealthy: true, latencyMs: 1 }),
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(new RequestIdMiddleware().use);
    app.useGlobalInterceptors(new TransformResponseInterceptor());

    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('GET /api/v1/health should return standard success envelope', () => {
    return request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200)
      .expect((res) => {
        expect(res.body.success).toBe(true);
        expect(res.body.data.status).toBe('ok');
        expect(res.headers['x-request-id']).toBeDefined();
        expect(res.body.meta.requestId).toBeDefined();
      });
  });

  it('GET /api/v1/health/live should return liveness payload', () => {
    return request(app.getHttpServer())
      .get('/api/v1/health/live')
      .expect(200)
      .expect((res) => {
        expect(res.body.data.status).toBe('alive');
      });
  });

  it('GET /api/v1/system/info should return system metadata and centralized release metadata', () => {
    return request(app.getHttpServer())
      .get('/api/v1/system/info')
      .expect(200)
      .expect((res) => {
        expect(res.body.success).toBe(true);
        expect(res.body.data.name).toBe('Advanced Task Management Platform (ATMP)');
        expect(res.body.data.apiVersion).toBe('v1');
        expect(res.body.data.version).toBe('0.1.0');
        expect(typeof res.body.data.releaseStage).toBe('string');
        expect(res.body.data.releaseStage.length).toBeGreaterThan(0);
        expect(res.body.data.phase).toBe(res.body.data.releaseStage);
        expect(res.body.data.phase).not.toContain('Phase 1');
        expect(res.body.data.phase).not.toContain('Phase 3');
      });
  });

  it('should propagate incoming x-request-id header throughout response', () => {
    const testRequestId = 'custom-test-trace-id-9988';
    return request(app.getHttpServer())
      .get('/api/v1/health')
      .set('x-request-id', testRequestId)
      .expect(200)
      .expect((res) => {
        expect(res.headers['x-request-id']).toBe(testRequestId);
        expect(res.body.meta.requestId).toBe(testRequestId);
      });
  });
});
