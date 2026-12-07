import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { DomainPackService } from './domain-pack.service';

@ApiTags('Automations')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class DomainPackController {
  constructor(private readonly pack: DomainPackService) {}

  @Get('workspaces/:workspaceId/automations/module-matrix')
  @ApiOperation({
    summary:
      'Automation Studio module capability matrix: each domain item with its state here (available, unavailable with reasons, not permitted, or deferred with the missing dependency)',
  })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  matrix(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.pack.moduleMatrix(userId, workspaceId);
  }
}
