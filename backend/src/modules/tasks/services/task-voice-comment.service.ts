import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AiEngineService } from '../../ai/services/ai-engine.service';
import { AiException } from '../../ai/core/ai-errors';
import { CreateTaskCommentDto } from '../dto/task.dto';
import { TasksService } from './tasks.service';

/** AI feature key for comment transcription; Super Admin and workspace owners can switch it off on its own. */
export const COMMENT_TRANSCRIBE_FEATURE = 'tasks.ai_comment_transcribe';

/** Errors that mean "transcription is not available here", as opposed to a failed attempt. */
const UNAVAILABLE = new Set<string>([
  'AI_DISABLED',
  'AI_FORBIDDEN',
  'AI_NOT_CONFIGURED',
  'AI_NOT_IN_PLAN',
  'AI_BUDGET_EXCEEDED',
  'AI_DAILY_LIMIT_REACHED',
  'AI_QUOTA_EXCEEDED',
  'AI_CREDITS_EXHAUSTED',
  'AI_CLOUD_AUDIO_DISABLED',
]);

/**
 * Voice comments: an audio file already uploaded to the task becomes a comment, optionally with an
 * AI transcript. The comment is saved even when transcription is off or fails; the status says which.
 * Transcription goes through the central AI Engine, so it is permission-checked, rate-limited and
 * metered against the workspace's AI credits / Central Wallet like every other AI call.
 */
@Injectable()
export class TaskVoiceCommentService {
  private readonly logger = new Logger(TaskVoiceCommentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly ai: AiEngineService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  async create(userId: string, taskId: string, dto: CreateTaskCommentDto) {
    if (!dto.voiceAttachmentId) return this.tasks.createTaskComment(userId, taskId, dto);

    // Same access checks as downloading the file; also gives us the bytes for transcription.
    const { attachment, buffer } = await this.tasks.getTaskAttachmentForDownload(userId, dto.voiceAttachmentId);
    if (attachment.taskId !== taskId) {
      throw new BadRequestException({
        code: 'VOICE_ATTACHMENT_MISMATCH',
        message: 'The voice note must be uploaded to this task.',
      });
    }
    if (!String(attachment.mimeType || '').toLowerCase().startsWith('audio/')) {
      throw new BadRequestException({ code: 'VOICE_NOT_AUDIO', message: 'The voice note must be an audio file.' });
    }

    const comment: any = await this.tasks.createTaskComment(userId, taskId, {
      ...dto,
      content: (dto.content || '').trim(),
    });

    let transcript: string | null = null;
    let transcriptStatus = 'NONE';
    let duration = dto.voiceDurationSeconds ?? null;
    if (dto.transcribe) {
      try {
        const r = await this.ai.transcribe({
          actor: { userId, workspaceId: attachment.workspaceId || comment.workspaceId },
          feature: COMMENT_TRANSCRIBE_FEATURE,
          audio: buffer,
          language: 'auto',
        });
        transcript = (r.text || '').trim().slice(0, 20000) || null;
        transcriptStatus = transcript ? 'DONE' : 'FAILED';
        if (!duration && r.durationSeconds) duration = Math.round(r.durationSeconds);
      } catch (err) {
        const code = err instanceof AiException ? err.code : null;
        transcriptStatus = code && UNAVAILABLE.has(code) ? 'UNAVAILABLE' : 'FAILED';
        this.logger.warn(`Voice comment transcription ${transcriptStatus} (${code || (err as Error)?.message})`);
      }
    }

    const fields = {
      voiceAttachmentId: attachment.id,
      voiceDurationSeconds: duration,
      transcript,
      transcriptStatus,
    };
    if (this.devStore?.isDevModeActive() && this.devStore.tasks.has(taskId)) {
      Object.assign(comment, fields);
      return comment;
    }
    await this.prisma.taskComment.update({ where: { id: comment.id }, data: fields });
    return { ...comment, ...fields };
  }
}
