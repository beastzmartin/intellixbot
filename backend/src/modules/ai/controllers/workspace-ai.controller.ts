import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { assertAudioUpload } from '../core/audio';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AiException } from '../core/ai-errors';
import { managedByPlatform } from '../core/ai-managed';
import { RedactAiInternalsInterceptor } from '../core/redact-internals.interceptor';
import {
  ExtractDto,
  GenerateDto,
  ModelsQueryDto,
  RequestsQueryDto,
  RewriteDto,
  SummarizeDto,
  TranscribeFormDto,
  TranscribeJsonDto,
  TranslateDto,
  UsageQueryDto,
  SpeechDto,
  AskDto,
} from '../dto/ai.dto';
import { AiAdminService } from '../services/ai-admin.service';
import { AiEngineService } from '../services/ai-engine.service';
import { AiTextService } from '../services/ai-text.service';
import { AiAssistantService } from '../services/ai-assistant.service';
import { JsonSchema } from '../core/json-schema';

const MAX_UPLOAD = 25 * 1024 * 1024;

@ApiTags('AI Engine')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@UseInterceptors(RedactAiInternalsInterceptor)
@Controller('workspaces/:workspaceId/ai')
export class WorkspaceAiController {
  constructor(
    private readonly text: AiTextService,
    private readonly engine: AiEngineService,
    private readonly admin: AiAdminService,
    private readonly assistant: AiAssistantService,
  ) {}

  @Post('ask')
  @ApiOperation({
    summary:
      'Answer a question about your own work with read-only lookups run as you (opt-in: tool calling must be switched on)',
  })
  ask(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: AskDto,
  ) {
    return this.assistant.ask({ userId, workspaceId }, dto.question);
  }

  // ---- operations (ai.use) ---------------------------------------------------------------------------------

  @Post('generate')
  @ApiOperation({
    summary: 'Write new text from an instruction (English, Hindi, Hinglish and other languages)',
  })
  generate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: GenerateDto,
  ) {
    return this.text.generate({ userId, workspaceId }, dto, { model: dto.model });
  }

  @Post('rewrite')
  @ApiOperation({
    summary: 'Improve, expand, shorten, fix grammar, change tone, simplify or bulletize a text',
  })
  rewrite(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: RewriteDto,
  ) {
    return this.text.rewrite({ userId, workspaceId }, dto, { model: dto.model });
  }

  @Post('summarize')
  @ApiOperation({ summary: 'Summary and key points' })
  summarize(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: SummarizeDto,
  ) {
    return this.text.summarize({ userId, workspaceId }, dto, { model: dto.model });
  }

  @Post('translate')
  @ApiOperation({ summary: 'Translate, including to and from Hinglish' })
  translate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: TranslateDto,
  ) {
    return this.text.translate({ userId, workspaceId }, dto, { model: dto.model });
  }

  @Post('extract')
  @ApiOperation({ summary: 'Structured data that matches a JSON Schema (validated)' })
  extract(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: ExtractDto,
  ) {
    return this.text.extract(
      { userId, workspaceId },
      { ...dto, schema: dto.schema as JsonSchema },
      { model: dto.model },
    );
  }

  @Get('voice/capabilities')
  @ApiOperation({
    summary:
      'Voice input this workspace may use: on-device dictation first; cloud transcription (a file endpoint, not a live stream) only when allowed',
  })
  voiceCapabilities(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.engine.voiceCapabilities({ userId, workspaceId });
  }

  @Post('transcribe')
  @ApiOperation({
    summary: 'Speech to text from base64 audio (wav, mp3, flac, m4a, ogg, webm, aac)',
  })
  transcribeJson(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: TranscribeJsonDto,
  ) {
    const audio = Buffer.from(dto.audioBase64.replace(/^data:[^,]*,/, ''), 'base64');
    return this.engine.transcribe({
      actor: { userId, workspaceId },
      audio,
      language: dto.language,
      vocabulary: dto.vocabulary,
      model: dto.model,
    });
  }

  @Post('transcribe/upload')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Speech to text from an uploaded audio file (multipart field "file")' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD, files: 1 } }))
  transcribeUpload(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @UploadedFile() file: { buffer: Buffer; size: number; mimetype?: string } | undefined,
    @Body() dto: TranscribeFormDto,
  ) {
    if (!file?.buffer?.length)
      throw new AiException('AI_INVALID_INPUT', 'Attach an audio file in the "file" field.');
    assertAudioUpload(file.mimetype);
    return this.engine.transcribe({
      actor: { userId, workspaceId },
      audio: file.buffer,
      language: dto.language,
      vocabulary: dto.vocabulary,
      model: dto.model,
    });
  }

  @Post('translate-audio')
  @ApiOperation({
    summary:
      'Explicit speech translation to English from base64 audio (only on models that offer translation; the original transcript is not returned)',
  })
  translateJson(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: TranscribeJsonDto,
  ) {
    const audio = Buffer.from(dto.audioBase64.replace(/^data:[^,]*,/, ''), 'base64');
    return this.engine.translateAudio({
      actor: { userId, workspaceId },
      audio,
      vocabulary: dto.vocabulary,
      model: dto.model,
    });
  }

  @Post('translate-audio/upload')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD, files: 1 } }))
  translateUpload(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @UploadedFile() file: { buffer: Buffer; size: number; mimetype?: string } | undefined,
    @Body() dto: TranscribeFormDto,
  ) {
    if (!file?.buffer?.length)
      throw new AiException('AI_INVALID_INPUT', 'Attach an audio file in the "file" field.');
    assertAudioUpload(file.mimetype);
    return this.engine.translateAudio({
      actor: { userId, workspaceId },
      audio: file.buffer,
      vocabulary: dto.vocabulary,
      model: dto.model,
    });
  }

  @Post('speech')
  @ApiOperation({
    summary:
      'Text to speech (opt-in, platform-enabled). Returns audio bytes, never cached; refuses languages no speech model documents',
  })
  async speech(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: SpeechDto,
    @Res() res: Response,
  ) {
    const r = await this.engine.synthesizeSpeech({
      actor: { userId, workspaceId },
      text: dto.text,
      voice: dto.voice,
      language: dto.language,
    });
    res.setHeader('Content-Type', r.contentType);
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Content-Disposition', 'inline; filename="speech.wav"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-AI-Request-Id', r.meta.requestId);
    res.setHeader('X-AI-Voice', r.voice);
    return res.send(r.audio);
  }

  @Get('models')
  @ApiOperation({ summary: 'Models this workspace may use, with current OpenRouter prices' })
  models(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() q: ModelsQueryDto,
  ) {
    return this.admin.workspaceModels(userId, workspaceId, q.kind, q.search);
  }

  // ---- overview, usage (ai.read; members see their own) -----------------------------------------------------

  @Get()
  @ApiOperation({
    summary: 'AI availability, your rights, settings, defaults and budget for this workspace',
  })
  overview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.admin.workspaceOverview(userId, workspaceId);
  }

  @Get('usage')
  @ApiOperation({
    summary: 'Requests, tokens, audio seconds, actual cost and latency by day, feature and model',
  })
  usage(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() q: UsageQueryDto,
  ) {
    return this.admin.workspaceUsage(userId, workspaceId, q.days || 30);
  }

  @Get('requests')
  @ApiOperation({ summary: 'AI request log (no prompt or output text is stored)' })
  requests(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() q: RequestsQueryDto,
  ) {
    return this.admin.workspaceRequests(userId, workspaceId, q);
  }

  // ---- settings and keys: platform administrators only (Super Admin → AI Management → Workspaces) -----------

  @Put('settings')
  @ApiOperation({
    summary: 'Refused: workspace AI settings are managed by platform administrators',
  })
  updateSettings() {
    throw managedByPlatform();
  }

  @Put('key')
  @ApiOperation({ summary: 'Refused: OpenRouter keys are managed by platform administrators' })
  setKey() {
    throw managedByPlatform();
  }

  @Post('key/test')
  @ApiOperation({ summary: 'Refused: OpenRouter keys are managed by platform administrators' })
  testKey() {
    throw managedByPlatform();
  }

  @Delete('key')
  @ApiOperation({ summary: 'Refused: OpenRouter keys are managed by platform administrators' })
  removeKey() {
    throw managedByPlatform();
  }
}
