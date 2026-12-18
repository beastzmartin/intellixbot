import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from '../../src/modules/health/health.controller';
import { PrismaService } from '../../src/core/database/prisma.service';
import { RedisService } from '../../src/core/cache/redis.service';
import { Response } from 'express';

describe('HealthController Integration Tests', () => {
  let controller: HealthController;
  let prismaService: PrismaService;
  let redisService: RedisService;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env = { ...originalEnv };
    delete process.env.APP_VERSION;
    delete process.env.RELEASE_VERSION;
    delete process.env.APP_COMMIT_SHA;
    delete process.env.RELEASE_STAGE;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: PrismaService,
          useValue: {
            checkHealth: jest.fn(),
          },
        },
        {
          provide: RedisService,
          useValue: {
            checkHealth: jest.fn(),
          },
        },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
    prismaService = module.get<PrismaService>(PrismaService);
    redisService = module.get<RedisService>(RedisService);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('should return operational status and centralized release metadata for general health check', () => {
    process.env.APP_VERSION = '2.4.1';
    process.env.APP_COMMIT_SHA = 'abc1234';
    process.env.RELEASE_STAGE = 'Production Rollout';

    const res = controller.getGeneralHealth();
    expect(res.status).toBe('ok');
    expect(res.version).toBe('2.4.1');
    expect(res.commitSha).toBe('abc1234');
    expect(res.releaseStage).toBe('Production Rollout');
    expect(res.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('should fall back to backend package.json version when APP_VERSION is not overridden', () => {
    const res = controller.getGeneralHealth();
    expect(res.status).toBe('ok');
    expect(res.version).toBe('0.1.0');
  });

  it('should return alive status for liveness probe without probing database or redis', () => {
    const res = controller.getLiveness();
    expect(res.status).toBe('alive');
    expect(prismaService.checkHealth).not.toHaveBeenCalled();
    expect(redisService.checkHealth).not.toHaveBeenCalled();
  });

  it('should return 200 OK when both PostgreSQL and Redis are healthy', async () => {
    jest.spyOn(prismaService, 'checkHealth').mockResolvedValue({ isHealthy: true, latencyMs: 5 });
    jest.spyOn(redisService, 'checkHealth').mockResolvedValue({
      isHealthy: true,
      latencyMs: 2,
      status: 'ready',
      reconnectAttempts: 0,
    });

    const mockJson = jest.fn();
    const mockStatus = jest.fn().mockReturnValue({ json: mockJson });
    const mockRes = { status: mockStatus } as unknown as Response;

    await controller.getReadiness(mockRes);

    expect(mockStatus).toHaveBeenCalledWith(200);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        data: expect.objectContaining({
          status: 'ready',
          checks: expect.objectContaining({
            database: expect.objectContaining({ status: 'up' }),
            redis: expect.objectContaining({ status: 'up', connectionStatus: 'ready' }),
          }),
        }),
      }),
    );
  });

  it('should return 503 Service Unavailable when database check fails', async () => {
    jest
      .spyOn(prismaService, 'checkHealth')
      .mockResolvedValue({ isHealthy: false, error: 'Connection refused' });
    jest.spyOn(redisService, 'checkHealth').mockResolvedValue({ isHealthy: true, latencyMs: 2 });

    const mockJson = jest.fn();
    const mockStatus = jest.fn().mockReturnValue({ json: mockJson });
    const mockRes = { status: mockStatus } as unknown as Response;

    await controller.getReadiness(mockRes);

    expect(mockStatus).toHaveBeenCalledWith(503);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        error: expect.objectContaining({
          code: 'DEPENDENCY_UNAVAILABLE',
          details: [expect.objectContaining({ field: 'database' })],
        }),
      }),
    );
  });

  it('PrismaService.checkHealth enforces a bounded timeout instead of hanging indefinitely', async () => {
    const prisma = Object.create(PrismaService.prototype) as PrismaService & {
      $queryRaw: jest.Mock;
    };
    prisma.connected = true;
    prisma.$queryRaw = jest.fn().mockImplementation(() => new Promise(() => {}));

    const started = Date.now();
    const res = await prisma.checkHealth(60);
    const elapsed = Date.now() - started;

    expect(res.isHealthy).toBe(false);
    expect(res.error).toMatch(/timed out/i);
    expect(elapsed).toBeLessThan(800);
    expect(prisma.connected).toBe(false);
  });

  it('should return 503 Service Unavailable when redis check fails', async () => {
    jest.spyOn(prismaService, 'checkHealth').mockResolvedValue({ isHealthy: true, latencyMs: 3 });
    jest.spyOn(redisService, 'checkHealth').mockResolvedValue({
      isHealthy: false,
      status: 'reconnecting',
      reconnectAttempts: 4,
      error: 'Redis not ready (status: reconnecting)',
    });

    const mockJson = jest.fn();
    const mockStatus = jest.fn().mockReturnValue({ json: mockJson });
    const mockRes = { status: mockStatus } as unknown as Response;

    await controller.getReadiness(mockRes);

    expect(mockStatus).toHaveBeenCalledWith(503);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        error: expect.objectContaining({
          code: 'DEPENDENCY_UNAVAILABLE',
          details: [expect.objectContaining({ field: 'redis' })],
        }),
      }),
    );
  });
});
