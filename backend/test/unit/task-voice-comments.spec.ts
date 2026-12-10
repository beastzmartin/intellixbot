import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTaskCommentDto } from '../../src/modules/tasks/dto/task.dto';
import { AiException } from '../../src/modules/ai/core/ai-errors';
import {
  COMMENT_TRANSCRIBE_FEATURE,
  TaskVoiceCommentService,
} from '../../src/modules/tasks/services/task-voice-comment.service';
import { AI_FEATURE_GROUPS } from '../../src/modules/ai/core/ai.constants';

function setup(opts: { attachment?: Record<string, unknown>; transcribe?: jest.Mock } = {}) {
  const attachment = { id: 'att-1', taskId: 'task-1', workspaceId: 'ws-1', mimeType: 'audio/webm', ...opts.attachment };
  const tasks = {
    getTaskAttachmentForDownload: jest.fn().mockResolvedValue({ attachment, buffer: Buffer.from([1, 2, 3]) }),
    createTaskComment: jest.fn().mockImplementation(async (_u: string, taskId: string, dto: any) => ({
      id: 'c-1',
      taskId,
      workspaceId: 'ws-1',
      content: dto.content,
    })),
  };
  const prisma = { taskComment: { update: jest.fn().mockResolvedValue({}) } };
  const ai = {
    transcribe:
      opts.transcribe ||
      jest.fn().mockResolvedValue({ text: ' Pump replaced, testing tomorrow ', language: 'en', durationSeconds: 7.4, meta: {} }),
  };
  const svc = new TaskVoiceCommentService(prisma as any, tasks as any, ai as any);
  return { svc, tasks, prisma, ai };
}

describe('TaskVoiceCommentService', () => {
  it('registers its own AI feature key so it can be switched off separately', () => {
    expect(AI_FEATURE_GROUPS.tasks.features[COMMENT_TRANSCRIBE_FEATURE]).toBeDefined();
  });

  it('passes plain comments straight through', async () => {
    const { svc, tasks } = setup();
    await svc.create('u1', 'task-1', { content: 'hello' } as any);
    expect(tasks.getTaskAttachmentForDownload).not.toHaveBeenCalled();
    expect(tasks.createTaskComment).toHaveBeenCalledWith('u1', 'task-1', { content: 'hello' });
  });

  it('refuses audio from another task and non-audio files, before creating anything', async () => {
    const other = setup({ attachment: { taskId: 'task-2' } });
    await expect(other.svc.create('u1', 'task-1', { content: '', voiceAttachmentId: 'att-1' } as any)).rejects.toThrow(BadRequestException);
    expect(other.tasks.createTaskComment).not.toHaveBeenCalled();
    const pdf = setup({ attachment: { mimeType: 'application/pdf' } });
    await expect(pdf.svc.create('u1', 'task-1', { content: '', voiceAttachmentId: 'att-1' } as any)).rejects.toThrow(BadRequestException);
  });

  it('transcribes through the AI Engine with the comment feature key and stores the result', async () => {
    const { svc, ai, prisma } = setup();
    const c = await svc.create('u1', 'task-1', { content: '', voiceAttachmentId: 'att-1', transcribe: true } as any);
    expect(ai.transcribe).toHaveBeenCalledWith(
      expect.objectContaining({ feature: COMMENT_TRANSCRIBE_FEATURE, actor: { userId: 'u1', workspaceId: 'ws-1' } }),
    );
    expect(c).toMatchObject({
      voiceAttachmentId: 'att-1',
      transcript: 'Pump replaced, testing tomorrow',
      transcriptStatus: 'DONE',
      voiceDurationSeconds: 7,
    });
    expect(prisma.taskComment.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: expect.objectContaining({ transcriptStatus: 'DONE' }),
    });
  });

  it('keeps the comment when AI is off (UNAVAILABLE) or the attempt fails (FAILED)', async () => {
    const off = setup({ transcribe: jest.fn().mockRejectedValue(new AiException('AI_CREDITS_EXHAUSTED', 'No credits')) });
    expect(await off.svc.create('u1', 'task-1', { content: 'see audio', voiceAttachmentId: 'att-1', transcribe: true } as any)).toMatchObject({
      transcriptStatus: 'UNAVAILABLE',
      transcript: null,
      content: 'see audio',
    });
    const boom = setup({ transcribe: jest.fn().mockRejectedValue(new AiException('AI_TIMEOUT', 'slow')) });
    expect(await boom.svc.create('u1', 'task-1', { content: '', voiceAttachmentId: 'att-1', transcribe: true } as any)).toMatchObject({
      transcriptStatus: 'FAILED',
    });
  });

  it('does not call the AI when transcription was not asked for', async () => {
    const { svc, ai } = setup();
    const c = await svc.create('u1', 'task-1', { content: '', voiceAttachmentId: 'att-1', voiceDurationSeconds: 12 } as any);
    expect(ai.transcribe).not.toHaveBeenCalled();
    expect(c).toMatchObject({ transcriptStatus: 'NONE', voiceDurationSeconds: 12 });
  });

  it('allows an empty text only for voice comments', async () => {
    const errs = async (body: object) => (await validate(plainToInstance(CreateTaskCommentDto, body))).map((e) => e.property);
    expect(await errs({ content: '' })).toContain('content');
    expect(await errs({ voiceAttachmentId: '7d1f6f0e-1c2b-4a5e-9f00-2b3c4d5e6f70', voiceDurationSeconds: 9, transcribe: true })).toEqual([]);
    expect(await errs({ content: 'x', voiceDurationSeconds: 99999 })).toContain('voiceDurationSeconds');
  });
});
