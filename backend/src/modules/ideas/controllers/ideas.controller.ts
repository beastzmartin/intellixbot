import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  AssignIdeaReviewerDto,
  BulkIdeaDto,
  ConversionSettingsDto,
  ConvertIdeaDto,
  CreateIdeaCommentDto,
  CreateIdeaDto,
  CreateStageDto,
  IdeaPreferencesDto,
  IdeaQueryDto,
  IdeaReviewDecisionDto,
  MoveIdeaDto,
  ReorderStagesDto,
  SubmitIdeaReviewDto,
  ToggleIdeaReactionDto,
  UpdateIdeaCommentDto,
  UpdateIdeaDto,
  UpdateStageDto,
} from '../dto/idea.dto';
import { MAX_IDEA_ATTACHMENT_BYTES } from '../ideas.constants';
import { IdeaCollaborationService } from '../services/idea-collaboration.service';
import { IdeaConversionService } from '../services/idea-conversion.service';
import { IdeaReviewService } from '../services/idea-review.service';
import { IdeasService } from '../services/ideas.service';

@ApiTags('Ideas & Innovation')
@Controller('workspaces/:workspaceId/ideas')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class IdeasController {
  constructor(
    private readonly ideas: IdeasService,
    private readonly collaboration: IdeaCollaborationService,
    private readonly reviews: IdeaReviewService,
    private readonly conversion: IdeaConversionService,
  ) {}

  // Fixed paths come before ':ideaId' so they are not read as an idea id

  @Get()
  @ApiOperation({ summary: 'List visible ideas with filters, sorting and pagination' })
  list(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Query() q: IdeaQueryDto) {
    return this.ideas.list(u, w, q);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Capture an idea' })
  create(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Body() dto: CreateIdeaDto,
  ) {
    return this.ideas.create(u, w, dto);
  }

  @Get('board')
  @ApiOperation({ summary: 'Kanban columns with counts and a page of cards each' })
  board(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Query() q: IdeaQueryDto) {
    return this.ideas.board(u, w, q);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Summary figures over ideas the caller can see' })
  stats(@CurrentUser('id') u: string, @Param('workspaceId') w: string) {
    return this.ideas.stats(u, w);
  }

  @Get('meta')
  @ApiOperation({ summary: 'Stages, permissions, departments, members, categories and tags' })
  meta(@CurrentUser('id') u: string, @Param('workspaceId') w: string) {
    return this.ideas.meta(u, w);
  }

  @Get('preferences')
  getPreferences(@CurrentUser('id') u: string, @Param('workspaceId') w: string) {
    return this.ideas.getPreferences(u, w);
  }

  @Put('preferences')
  savePreferences(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Body() dto: IdeaPreferencesDto,
  ) {
    return this.ideas.savePreferences(u, w, dto.preferences);
  }

  @Post('bulk')
  @HttpCode(HttpStatus.OK)
  bulk(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() dto: BulkIdeaDto) {
    return this.ideas.bulk(u, w, dto);
  }

  @Post('stages')
  @HttpCode(HttpStatus.CREATED)
  createStage(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Body() dto: CreateStageDto,
  ) {
    return this.ideas.createStage(u, w, dto);
  }

  @Put('stages/order')
  reorderStages(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Body() dto: ReorderStagesDto,
  ) {
    return this.ideas.reorderStages(u, w, dto.stageIds);
  }

  @Patch('stages/:stageId')
  updateStage(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('stageId') s: string,
    @Body() dto: UpdateStageDto,
  ) {
    return this.ideas.updateStage(u, w, s, dto);
  }

  @Delete('stages/:stageId')
  deleteStage(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('stageId') s: string,
  ) {
    return this.ideas.deleteStage(u, w, s);
  }

  @Get(':ideaId')
  detail(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.ideas.detail(u, w, i);
  }

  @Patch(':ideaId')
  update(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Body() dto: UpdateIdeaDto,
  ) {
    return this.ideas.update(u, w, i, dto);
  }

  @Delete(':ideaId')
  remove(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.ideas.remove(u, w, i);
  }

  @Post(':ideaId/move')
  @HttpCode(HttpStatus.OK)
  move(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Body() dto: MoveIdeaDto,
  ) {
    return this.ideas.move(u, w, i, dto);
  }

  @Post(':ideaId/archive')
  @HttpCode(HttpStatus.OK)
  archive(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.ideas.archive(u, w, i);
  }

  @Post(':ideaId/restore')
  @HttpCode(HttpStatus.OK)
  restore(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.ideas.restore(u, w, i);
  }

  // ----- Collaboration -----

  @Post(':ideaId/vote')
  @HttpCode(HttpStatus.OK)
  vote(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('ideaId') i: string) {
    return this.collaboration.vote(u, w, i, true);
  }

  @Delete(':ideaId/vote')
  unvote(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.collaboration.vote(u, w, i, false);
  }

  @Get(':ideaId/voters')
  voters(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.collaboration.voters(u, w, i);
  }

  @Get(':ideaId/comments')
  comments(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Query('kind') kind?: string,
    @Query('page') page?: string,
  ) {
    return this.collaboration.comments(u, w, i, kind || 'COMMENT', Number(page) || 1);
  }

  @Post(':ideaId/comments')
  @HttpCode(HttpStatus.CREATED)
  addComment(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Body() dto: CreateIdeaCommentDto,
  ) {
    return this.collaboration.addComment(u, w, i, dto);
  }

  @Patch(':ideaId/comments/:commentId')
  updateComment(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Param('commentId') c: string,
    @Body() dto: UpdateIdeaCommentDto,
  ) {
    return this.collaboration.updateComment(u, w, i, c, dto);
  }

  @Delete(':ideaId/comments/:commentId')
  deleteComment(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Param('commentId') c: string,
  ) {
    return this.collaboration.deleteComment(u, w, i, c);
  }

  @Post(':ideaId/reactions')
  @HttpCode(HttpStatus.OK)
  react(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Body() dto: ToggleIdeaReactionDto,
  ) {
    return this.collaboration.toggleReaction(u, w, i, dto);
  }

  @Post(':ideaId/follow')
  @HttpCode(HttpStatus.OK)
  follow(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.collaboration.setFollowing(u, w, i, true);
  }

  @Delete(':ideaId/follow')
  unfollow(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.collaboration.setFollowing(u, w, i, false);
  }

  @Get(':ideaId/activity')
  activity(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.collaboration.activity(u, w, i);
  }

  @Get(':ideaId/attachments')
  attachments(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.collaboration.attachments(u, w, i);
  }

  @Post(':ideaId/attachments')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IDEA_ATTACHMENT_BYTES } }))
  upload(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @UploadedFile() file: any,
  ) {
    return this.collaboration.upload(u, w, i, file);
  }

  @Get(':ideaId/attachments/:assetId/download')
  async download(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Param('assetId') a: string,
    @Res() res: Response,
  ) {
    const { asset, buffer } = await this.collaboration.download(u, w, i, a);
    res.setHeader('Content-Type', asset.mimeType || 'application/octet-stream');
    res.setHeader('Content-Length', String(buffer.byteLength));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(asset.originalFileName)}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(buffer);
  }

  @Delete(':ideaId/attachments/:assetId')
  removeAttachment(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Param('assetId') a: string,
  ) {
    return this.collaboration.removeAttachment(u, w, i, a);
  }

  // ----- Review -----

  @Post(':ideaId/review/submit')
  @HttpCode(HttpStatus.OK)
  submitReview(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Body() dto: SubmitIdeaReviewDto,
  ) {
    return this.reviews.submit(u, w, i, dto);
  }

  @Put(':ideaId/review/reviewer')
  assignReviewer(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Body() dto: AssignIdeaReviewerDto,
  ) {
    return this.reviews.assignReviewer(u, w, i, dto);
  }

  @Post(':ideaId/review/decision')
  @HttpCode(HttpStatus.OK)
  decide(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Body() dto: IdeaReviewDecisionDto,
  ) {
    return this.reviews.decide(u, w, i, dto);
  }

  @Get(':ideaId/review/history')
  history(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.reviews.history(u, w, i);
  }

  // ----- Conversion -----

  @Get(':ideaId/conversion/prefill')
  prefill(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.conversion.prefill(u, w, i);
  }

  @Post(':ideaId/convert')
  @HttpCode(HttpStatus.OK)
  convert(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Body() dto: ConvertIdeaDto,
  ) {
    return this.conversion.convert(u, w, i, dto.task, dto.confirmShare);
  }

  @Put(':ideaId/conversion')
  schedule(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
    @Body() dto: ConversionSettingsDto,
  ) {
    return this.conversion.schedule(u, w, i, dto);
  }

  @Delete(':ideaId/conversion')
  cancel(
    @CurrentUser('id') u: string,
    @Param('workspaceId') w: string,
    @Param('ideaId') i: string,
  ) {
    return this.conversion.cancel(u, w, i);
  }

  @Post(':ideaId/conversion/retry')
  @HttpCode(HttpStatus.OK)
  retry(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('ideaId') i: string) {
    return this.conversion.retry(u, w, i);
  }
}
