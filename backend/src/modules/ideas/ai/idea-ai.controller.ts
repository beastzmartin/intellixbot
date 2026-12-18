import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AiException } from '../../ai/core/ai-errors';
import { assertAudioUpload } from '../../ai/core/audio';
import {
  IdeaAiActionDto,
  IdeaAiLinkTasksDto,
  IdeaAiOutputDto,
  IdeaAiProposalDto,
  IdeaAiSimilarDto,
  IdeaAiStructureDto,
  IdeaAiTranscribeDto,
  IdeaAiTranscribeJsonDto,
} from './idea-ai.dto';
import { IdeaAiService } from './idea-ai.service';

const needsSubject = (dto: { ideaId?: string; draft?: unknown }) => {
  if (!dto.ideaId === !dto.draft)
    throw new BadRequestException({
      code: 'IDEA_AI_SUBJECT',
      message: 'Send either ideaId or draft.',
    });
};

@ApiTags('Ideas · AI')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/ai/ideas')
export class IdeaAiController {
  constructor(private readonly ideas: IdeaAiService) {}

  @Get('context')
  @ApiOperation({ summary: 'Which AI idea features you can use here, and why not' })
  context(@CurrentUser('id') u: string, @Param('workspaceId', ParseUUIDPipe) w: string) {
    return this.ideas.context(u, w);
  }

  @Post('transcribe')
  @HttpCode(200)
  @ApiOperation({ summary: 'Voice note (base64) to an editable transcript' })
  transcribeJson(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() dto: IdeaAiTranscribeJsonDto,
  ) {
    return this.ideas.transcribe(
      u,
      w,
      Buffer.from(dto.audioBase64.replace(/^data:[^,]*,/, ''), 'base64'),
      dto.language,
    );
  }

  @Post('transcribe/upload')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Recorded or uploaded audio (field "file") to an editable transcript' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024, files: 1 } }))
  transcribeUpload(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @UploadedFile() file: { buffer: Buffer; mimetype?: string } | undefined,
    @Body() dto: IdeaAiTranscribeDto,
  ) {
    if (!file?.buffer?.length)
      throw new AiException('AI_INVALID_INPUT', 'Attach an audio file in the "file" field.');
    assertAudioUpload(file.mimetype);
    return this.ideas.transcribe(u, w, file.buffer, dto.language);
  }

  @Post('structure')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rough thoughts to a structured idea draft (not saved)' })
  structure(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() dto: IdeaAiStructureDto,
  ) {
    return this.ideas.structure(u, w, dto);
  }

  @Post('actions')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Improve, expand, summarise, alternatives, feasibility or action plan (not saved)',
  })
  action(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() dto: IdeaAiActionDto,
  ) {
    needsSubject(dto);
    return this.ideas.action(u, w, dto);
  }

  @Post('similar')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Similar ideas you can see; with explain, the AI confirms and explains the matches',
  })
  similar(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() dto: IdeaAiSimilarDto,
  ) {
    needsSubject(dto);
    return this.ideas.similar(u, w, dto);
  }

  @Post(':ideaId/discussion-summary')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Summary of comments, suggestions, votes and reactions (figures are exact counts)',
  })
  discussion(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ideaId', ParseUUIDPipe) ideaId: string,
    @Body() dto: IdeaAiOutputDto,
  ) {
    return this.ideas.discussion(u, w, ideaId, dto);
  }

  @Post(':ideaId/proposal')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Editable project proposal drafted from the idea (no project is created)',
  })
  proposal(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ideaId', ParseUUIDPipe) ideaId: string,
    @Body() dto: IdeaAiProposalDto,
  ) {
    return this.ideas.proposal(u, w, ideaId, dto);
  }

  @Get(':ideaId/task-plan')
  @ApiOperation({
    summary: 'Instruction for the AI Task Creator built from an approved idea (no AI call)',
  })
  taskPlan(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ideaId', ParseUUIDPipe) ideaId: string,
  ) {
    return this.ideas.taskPlan(u, w, ideaId);
  }

  @Post(':ideaId/link-tasks')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Mark the idea converted by the tasks you just created from it with the AI Task Creator',
  })
  linkTasks(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ideaId', ParseUUIDPipe) ideaId: string,
    @Body() dto: IdeaAiLinkTasksDto,
  ) {
    return this.ideas.linkTasks(u, w, ideaId, dto.taskIds, dto.confirmShare);
  }
}
