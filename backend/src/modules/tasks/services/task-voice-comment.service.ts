import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AiEngineService } from '../../ai/services/ai-engine.service';
import { AiException } from '../../ai/core/ai-errors';
import { isAllowedAudioMime, wavDurationSeconds } from '../../ai/core/audio';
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

/** Recordings longer than this are transcribed in the background; the comment is returned at once. */
export const BACKGROUND_AFTER_SECONDS = 90;
/** A PROCESSING transcript older than this is treated as interrupted (restart) and may be retried. */
const STALE_PROCESSING_MS = 15 * 60_000;
const MAX_TRANSCRIPT = 20_000;
const MAX_ATTEMPTS = 5;

type Segment = { start: number; end: number; text: string };

/**
 * Voice comments: an audio file already uploaded to the task becomes a comment, optionally with an
 * AI transcript. The comment and its audio are saved first and never touched by a transcription failure;
 * the transcript status says what happened (NONE, PROCESSING, DONE, FAILED, UNAVAILABLE).
 * Transcription goes through the central AI Engine (provider-aware, permission-checked, DEVICE_ONLY-aware,
 * rate-limited and metered). Only the comment's author may retry or edit its transcript; an edit keeps the
 * machine transcript in `transcriptOriginal`.
 */
@Injectable()
export class TaskVoiceCommentService implements OnModuleDestroy {
  private readonly logger = new Logger(TaskVoiceCommentService.name);
  private readonly background = new Set<Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly ai: AiEngineService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  async onModuleDestroy() {
    await this.settled();
  }

  async create(userId: string, taskId: string, dto: CreateTaskCommentDto) {
    if (!dto.voiceAttachmentId) return this.tasks.createTaskComment(userId, taskId, dto);

    // Same access checks as downloading the file; also gives us the bytes for transcription.
    const { attachment, buffer } = await this.tasks.getTaskAttachmentForDownload(
      userId,
      dto.voiceAttachmentId,
    );
    if (attachment.taskId !== taskId) {
      throw new BadRequestException({
        code: 'VOICE_ATTACHMENT_MISMATCH',
        message: 'The voice note must be uploaded to this task.',
      });
    }
    if (!isAllowedAudioMime(attachment.mimeType)) {
      throw new BadRequestException({
        code: 'VOICE_NOT_AUDIO',
        message: 'The voice note must be an audio file.',
      });
    }

    // createTaskComment returns differently shaped rows (database or dev store); only id/workspaceId are read
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const comment: any = await this.tasks.createTaskComment(userId, taskId, {
      ...dto,
      content: (dto.content || '').trim(),
    });
    const workspaceId = attachment.workspaceId || comment.workspaceId;
    const duration = dto.voiceDurationSeconds ?? roundOrNull(wavDurationSeconds(buffer));
    const base = { voiceAttachmentId: attachment.id, voiceDurationSeconds: duration };

    if (this.devStore?.isDevModeActive() && this.devStore.tasks.has(taskId)) {
      const fields: Record<string, unknown> = {
        ...base,
        transcript: null,
        transcriptStatus: 'NONE',
      };
      if (dto.transcribe) {
        const r = await this.transcribeNow(userId, workspaceId, buffer);
        Object.assign(fields, { transcript: r.transcript, transcriptStatus: r.transcriptStatus });
      }
      Object.assign(comment, fields);
      return comment;
    }

    await this.prisma.taskComment.update({
      where: { id: comment.id },
      data: dto.transcribe
        ? {
            ...base,
            transcriptStatus: 'PROCESSING',
            transcriptAttempts: { increment: 1 },
            transcriptUpdatedAt: new Date(),
          }
        : { ...base, transcriptStatus: 'NONE' },
    });
    // The comment keeps the shape createTaskComment returns (mentions, author …) plus the voice fields
    const respond = async () => ({ ...comment, ...(await this.view(comment.id)) });
    if (!dto.transcribe) return respond();
    if ((duration ?? 0) > BACKGROUND_AFTER_SECONDS) {
      this.runInBackground(comment.id, userId, workspaceId, buffer);
      return respond();
    }
    await this.finish(comment.id, await this.transcribeNow(userId, workspaceId, buffer));
    return respond();
  }

  /**
   * Transcribes again after a recoverable failure (or an interrupted background run). Only the author may
   * retry; concurrent retries are claimed atomically, so one recording is never paid for twice at once.
   */
  async retry(userId: string, taskId: string, commentId: string) {
    const c = await this.ownVoiceComment(userId, taskId, commentId);
    if (c.transcriptAttempts >= MAX_ATTEMPTS)
      throw new BadRequestException({
        code: 'VOICE_RETRY_LIMIT',
        message: 'This voice note has been tried too many times. Type the text instead.',
      });
    // Re-checks that the person can still read the task and its attachment
    const { attachment, buffer } = await this.tasks.getTaskAttachmentForDownload(
      userId,
      c.voiceAttachmentId!,
    );
    const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS);
    const claimed = await this.prisma.taskComment.updateMany({
      where: {
        id: commentId,
        transcriptEditedAt: null,
        OR: [
          { transcriptStatus: { in: ['FAILED', 'UNAVAILABLE', 'NONE'] } },
          {
            transcriptStatus: 'PROCESSING',
            OR: [{ transcriptUpdatedAt: null }, { transcriptUpdatedAt: { lt: staleBefore } }],
          },
        ],
      },
      data: {
        transcriptStatus: 'PROCESSING',
        transcriptAttempts: { increment: 1 },
        transcriptUpdatedAt: new Date(),
      },
    });
    // Already done, edited or running: answer with the current state instead of starting a second paid run
    if (!claimed.count) return this.view(commentId);
    const workspaceId = attachment.workspaceId || c.workspaceId;
    if ((c.voiceDurationSeconds ?? 0) > BACKGROUND_AFTER_SECONDS) {
      this.runInBackground(commentId, userId, workspaceId, buffer);
      return this.view(commentId);
    }
    await this.finish(commentId, await this.transcribeNow(userId, workspaceId, buffer));
    return this.view(commentId);
  }

  /** The author corrects the transcript; the first machine transcript is kept in `transcriptOriginal`. */
  async editTranscript(userId: string, taskId: string, commentId: string, text: string) {
    const c = await this.ownVoiceComment(userId, taskId, commentId);
    const value = (text || '').trim().slice(0, MAX_TRANSCRIPT);
    if (!value)
      throw new BadRequestException({
        code: 'VOICE_TRANSCRIPT_EMPTY',
        message: 'The transcript cannot be empty.',
      });
    if (c.transcriptStatus === 'PROCESSING')
      throw new BadRequestException({
        code: 'VOICE_TRANSCRIPT_BUSY',
        message: 'The transcript is still being made. Try again in a moment.',
      });
    await this.prisma.taskComment.update({
      where: { id: commentId },
      data: {
        transcript: value,
        transcriptOriginal: c.transcriptOriginal ?? c.transcript ?? null,
        transcriptStatus: 'DONE',
        transcriptEditedAt: new Date(),
        transcriptEditedBy: userId,
        transcriptUpdatedAt: new Date(),
      },
    });
    return this.view(commentId);
  }

  /** Waits for background transcriptions (tests and graceful shutdown). */
  async settled() {
    await Promise.allSettled([...this.background]);
  }

  // ---- internals ---------------------------------------------------------------------------------------------

  private async ownVoiceComment(userId: string, taskId: string, commentId: string) {
    const c = await this.prisma.taskComment.findFirst({
      where: { id: commentId, taskId, deletedAt: null },
    });
    if (!c || !c.voiceAttachmentId)
      throw new NotFoundException({
        code: 'VOICE_COMMENT_NOT_FOUND',
        message: 'Voice comment not found.',
      });
    if (c.authorId !== userId)
      throw new ForbiddenException({
        code: 'VOICE_COMMENT_NOT_AUTHOR',
        message: 'Only the person who recorded this voice note can change its transcript.',
      });
    return c;
  }

  private async transcribeNow(userId: string, workspaceId: string, buffer: Buffer) {
    try {
      const r = await this.ai.transcribe({
        actor: { userId, workspaceId },
        feature: COMMENT_TRANSCRIBE_FEATURE,
        audio: buffer,
        language: 'auto',
      });
      const transcript = (r.text || '').trim().slice(0, MAX_TRANSCRIPT) || null;
      return {
        transcript,
        transcriptStatus: transcript ? 'DONE' : 'FAILED',
        transcriptLanguage: r.language,
        transcriptSegments: r.segments?.length
          ? JSON.stringify(r.segments.slice(0, 500) as Segment[])
          : null,
        durationSeconds: roundOrNull(r.durationSeconds),
      };
    } catch (err) {
      const code = err instanceof AiException ? err.code : null;
      const status = code && UNAVAILABLE.has(code) ? 'UNAVAILABLE' : 'FAILED';
      this.logger.warn(
        `Voice comment transcription ${status} (${code || (err as Error)?.message})`,
      );
      return {
        transcript: null,
        transcriptStatus: status,
        transcriptLanguage: null,
        transcriptSegments: null,
        durationSeconds: null,
      };
    }
  }

  /** Writes the outcome; never deletes the comment or its audio, and keeps an author's edit if one landed. */
  private async finish(
    commentId: string,
    r: Awaited<ReturnType<TaskVoiceCommentService['transcribeNow']>>,
  ) {
    const current = await this.prisma.taskComment.findUnique({
      where: { id: commentId },
      select: { transcriptEditedAt: true, voiceDurationSeconds: true },
    });
    if (!current || current.transcriptEditedAt) return;
    await this.prisma.taskComment.update({
      where: { id: commentId },
      data: {
        transcript: r.transcript,
        transcriptOriginal: r.transcript,
        transcriptStatus: r.transcriptStatus,
        transcriptLanguage: r.transcriptLanguage,
        transcriptSegments: r.transcriptSegments,
        transcriptUpdatedAt: new Date(),
        ...(current.voiceDurationSeconds ? {} : { voiceDurationSeconds: r.durationSeconds }),
      },
    });
  }

  private runInBackground(commentId: string, userId: string, workspaceId: string, buffer: Buffer) {
    const job = (async () => {
      try {
        await this.finish(commentId, await this.transcribeNow(userId, workspaceId, buffer));
      } catch (err) {
        this.logger.warn(`Background voice transcription failed: ${(err as Error).message}`);
        await this.prisma.taskComment
          .updateMany({
            where: { id: commentId, transcriptStatus: 'PROCESSING' },
            data: { transcriptStatus: 'FAILED', transcriptUpdatedAt: new Date() },
          })
          .catch(() => undefined);
      }
    })();
    this.background.add(job);
    void job.finally(() => this.background.delete(job));
  }

  /** The comment as the API returns it, with segments parsed. */
  private async view(commentId: string) {
    const c = await this.prisma.taskComment.findUniqueOrThrow({
      where: { id: commentId },
      include: { author: { select: { id: true, displayName: true, avatarUrl: true } } },
    });
    return { ...c, transcriptSegments: parseSegments(c.transcriptSegments) };
  }
}

function roundOrNull(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null;
}

export function parseSegments(raw: string | null | undefined): Segment[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v)
      ? v.filter(
          (s) =>
            s &&
            typeof s.text === 'string' &&
            typeof s.start === 'number' &&
            typeof s.end === 'number',
        )
      : [];
  } catch {
    return [];
  }
}
