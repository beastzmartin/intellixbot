import { Body, Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { TaskProofAiService } from './task-proof-ai.service';

export class ProofSummaryDto {
  @ApiPropertyOptional({
    description: 'A specific proof of this task; default the newest of the current cycle',
  })
  @IsOptional()
  @IsUUID()
  proofId?: string;
}

@ApiTags('Tasks · AI Task Creator')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/tasks/:taskId/proofs')
export class TaskProofAiController {
  constructor(private readonly proofs: TaskProofAiService) {}

  @Post('ai-summary')
  @ApiOperation({
    summary:
      'Advisory AI summary of completion evidence for reviewers (never approves, rejects or changes the proof)',
  })
  summarize(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() dto: ProofSummaryDto,
  ) {
    return this.proofs.summarize(userId, workspaceId, taskId, dto.proofId ?? null);
  }
}
