import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

@ApiTags('System Information')
@Controller('system')
export class SystemController {
  @Get('info')
  @ApiOperation({
    summary: 'System Baseline Information',
    description: 'Retrieves public system name, API version, and release milestone.',
  })
  @ApiResponse({ status: 200, description: 'System metadata successfully retrieved.' })
  getSystemInfo() {
    return {
      name: 'Advanced Task Management Platform (ATMP)',
      service: 'Centralized Backend API',
      apiVersion: 'v1',
      phase: 'Phase 3 - Organizations, Workspaces & Multi-Tenant RBAC',
      status: 'operational',
      environment: process.env.NODE_ENV || 'development',
    };
  }
}
