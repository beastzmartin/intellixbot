import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { getReleaseMetadata } from '../../config/release-metadata';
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
    description: 'Provides top-level liveness summary and build release metadata of the backend process.',
  })
  @ApiResponse({ status: 200, description: 'Application is operational.' })
  getGeneralHealth() {
    const release = getReleaseMetadata();
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      environment: release.environment,
      version: release.version,
      releaseStage: release.releaseStage,
      ...(release.commitSha ? { commitSha: release.commitSha } : {}),
      ...(release.buildTime ? { buildTime: release.buildTime } : {}),
    };
  }

  @Get('live')
  @ApiOperation({
    summary: 'Process Liveness Probe',
    description:
      'Orchestrator liveness check. Returns 200 when the event loop and HTTP server are responsive without gating on external stores (prevents restart loops on transient outages).',
  })
  @ApiResponse({ status: 200, description: 'Application process is alive.' })
  getLiveness() {
    const release = getReleaseMetadata();
    return {
      status: 'alive',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      version: release.version,
      ...(release.commitSha ? { commitSha: release.commitSha } : {}),
    };
  }

  @Get('ready')
  @ApiOperation({
    summary: 'System Readiness Probe',
    description:
      'Verifies active bounded connectivity to PostgreSQL and Redis according to criticality. Sanitizes internal errors on public endpoints; detailed telemetry is restricted to Super Admin /platform/health.',
  })
  @ApiResponse({ status: 200, description: 'Core infrastructure is ready (or operating in non-critical degraded mode).' })
  @ApiResponse({
    status: 503,
    description: 'One or more required infrastructure dependencies are unavailable.',
  })
  async getReadiness(@Res() res: Response) {
    const release = getReleaseMetadata();
    const redisRequired = process.env.REDIS_REQUIRED !== 'false';
    const [dbHealth, redisHealth] = await Promise.all([
      this.prismaService.checkHealth(),
      this.redisService.checkHealth(),
    ]);

    const redisState = redisHealth.isHealthy
      ? 'up'
      : redisRequired
        ? 'down'
        : 'degraded';
    const readinessStatus = !dbHealth.isHealthy
      ? 'unavailable'
      : redisHealth.isHealthy
        ? 'ready'
        : 'degraded';
    const trafficAllowed = dbHealth.isHealthy && (!redisRequired || redisHealth.isHealthy);
    const now = new Date().toISOString();

    const payload = {
      status: readinessStatus,
      timestamp: now,
      version: release.version,
      releaseStage: release.releaseStage,
      ...(release.commitSha ? { commitSha: release.commitSha } : {}),
      checks: {
        database: {
          status: dbHealth.isHealthy ? 'up' : 'down',
          required: true,
          latencyMs: dbHealth.latencyMs,
        },
        redis: {
          status: redisState,
          required: redisRequired,
          latencyMs: redisHealth.latencyMs,
          ...(redisHealth.status ? { connectionStatus: redisHealth.status } : {}),
        },
      },
    };

    if (trafficAllowed) {
      return res.status(HttpStatus.OK).json({
        success: true,
        data: payload,
        meta: {
          timestamp: now,
        },
      });
    }

    return res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
      success: false,
      error: {
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'One or more critical infrastructure services are currently unavailable.',
        details: [
          ...(dbHealth.isHealthy
            ? []
            : [{ field: 'database', message: 'Database readiness check failed' }]),
          ...(redisRequired && !redisHealth.isHealthy
            ? [{ field: 'redis', message: 'Redis readiness check failed' }]
            : []),
        ],
      },
      meta: {
        timestamp: now,
        checks: payload.checks,
      },
    });
  }
}
