import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { getReleaseMetadata } from '../../config/release-metadata';

@ApiTags('System Information')
@Controller('system')
export class SystemController {
  @Get('info')
  @ApiOperation({
    summary: 'System Baseline Information',
    description: 'Retrieves public system name, API version, and centralized release metadata.',
  })
  @ApiResponse({ status: 200, description: 'System metadata successfully retrieved.' })
  getSystemInfo() {
    const release = getReleaseMetadata();
    return {
      name: release.name,
      service: release.service,
      apiVersion: release.apiVersion,
      version: release.version,
      releaseStage: release.releaseStage,
      phase: release.releaseStage,
      ...(release.commitSha ? { commitSha: release.commitSha } : {}),
      ...(release.buildTime ? { buildTime: release.buildTime } : {}),
      status: 'operational',
      environment: release.environment,
    };
  }
}
