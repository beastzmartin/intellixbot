import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { PrismaService } from '../../core/database/prisma.service';
import { RedisService } from '../../core/cache/redis.service';

@ApiTags('Health & Monitoring')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly redisService: RedisService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'General Health Status',
    description: 'Provides top-level health summary and uptime of the backend process.',
  })
  @ApiResponse({ status: 200, description: 'Application is operational.' })
  getGeneralHealth() {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      environment: process.env.NODE_ENV || 'development',
      version: '0.1.0',
    };
  }

  @Get('live')
  @ApiOperation({
    summary: 'Process Liveness Probe',
    description:
      'Kubernetes/Container orchestrator liveness check. Always returns 200 if process is responsive.',
  })
  @ApiResponse({ status: 200, description: 'Application process is alive.' })
  getLiveness() {
    return {
      status: 'alive',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }

  @Get('ready')
  @ApiOperation({
    summary: 'System Readiness Probe',
    description:
      'Verifies active connectivity to PostgreSQL and Redis. Returns 503 if dependencies are unreachable.',
  })
  @ApiResponse({ status: 200, description: 'All core infrastructure is connected and ready.' })
  @ApiResponse({
    status: 503,
    description: 'One or more required infrastructure dependencies are unavailable.',
  })
  async getReadiness(@Res() res: Response) {
    const [dbHealth, redisHealth] = await Promise.all([
      this.prismaService.checkHealth(),
      this.redisService.checkHealth(),
    ]);

    // Check if critical dependencies are healthy
    const isReady = dbHealth.isHealthy && redisHealth.isHealthy;

    const payload = {
      status: isReady ? 'ready' : 'degraded',
      timestamp: new Date().toISOString(),
      checks: {
        database: {
          status: dbHealth.isHealthy ? 'up' : 'down',
          latencyMs: dbHealth.latencyMs,
          ...(dbHealth.error ? { error: dbHealth.error } : {}),
        },
        redis: {
          status: redisHealth.isHealthy ? 'up' : 'down',
          latencyMs: redisHealth.latencyMs,
          ...(redisHealth.error ? { error: redisHealth.error } : {}),
        },
      },
    };

    if (isReady) {
      return res.status(HttpStatus.OK).json({
        success: true,
        data: payload,
        meta: {
          timestamp: new Date().toISOString(),
        },
      });
    } else {
      return res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        success: false,
        error: {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'One or more critical infrastructure services are currently unavailable.',
          details: [
            ...(dbHealth.isHealthy
              ? []
              : [{ field: 'database', message: dbHealth.error || 'Connection failed' }]),
            ...(redisHealth.isHealthy
              ? []
              : [{ field: 'redis', message: redisHealth.error || 'Connection failed' }]),
          ],
        },
        meta: {
          timestamp: new Date().toISOString(),
          checks: payload.checks,
        },
      });
    }
  }
}
