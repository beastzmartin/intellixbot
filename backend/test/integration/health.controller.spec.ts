import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from '../../src/modules/health/health.controller';
import { PrismaService } from '../../src/core/database/prisma.service';
import { RedisService } from '../../src/core/cache/redis.service';
import { Response } from 'express';

describe('HealthController Integration Tests', () => {
  let controller: HealthController;
  let prismaService: PrismaService;
  let redisService: RedisService;

  beforeEach(async () => {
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

  it('should return operational status for general health check', () => {
    const res = controller.getGeneralHealth();
    expect(res.status).toBe('ok');
    expect(res.version).toBe('0.1.0');
    expect(res.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('should return alive status for liveness probe', () => {
    const res = controller.getLiveness();
    expect(res.status).toBe('alive');
  });

  it('should return 200 OK when both PostgreSQL and Redis are healthy', async () => {
    jest.spyOn(prismaService, 'checkHealth').mockResolvedValue({ isHealthy: true, latencyMs: 5 });
    jest.spyOn(redisService, 'checkHealth').mockResolvedValue({ isHealthy: true, latencyMs: 2 });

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
        }),
      }),
    );
  });
});
