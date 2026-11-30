import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuditService } from './audit.service';

@ApiTags('Audit Logs')
@Controller('workspaces/:workspaceId/audit-logs')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @ApiOperation({ summary: 'List Workspace Audit Logs' })
  async listAuditLogs(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('action') action?: string,
    @Query('resourceType') resourceType?: string,
    @Query('userId') actorFilter?: string,
    @Query('result') result?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.auditService.listWorkspaceAuditLogs(userId, workspaceId, {
      action,
      resourceType,
      userId: actorFilter,
      result,
      page,
      limit,
    });
  }
}
