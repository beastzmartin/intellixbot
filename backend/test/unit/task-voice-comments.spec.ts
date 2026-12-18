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

/** A tiny in-memory stand-in for the task_comments rows the service reads and writes. */
function fakePrisma(authorId = 'u1') {
  const rows = new Map<string, any>();
  const matches = (row: any, where: any): boolean =>
    Object.entries(where || {}).every(([k, v]: [string, any]) => {
      if (k === 'OR') return (v as any[]).some((w) => matches(row, w));
      if (v && typeof v === 'object' && 'in' in v) return v.in.includes(row[k]);
      if (v && typeof v === 'object' && 'lt' in v) return row[k] !== null && row[k] < v.lt;
      return row[k] === v;
    });
  const apply = (row: any, data: any) => {
    for (const [k, v] of Object.entries(data) as Array<[string, any]>)
      row[k] = v && typeof v === 'object' && 'increment' in v ? (row[k] ?? 0) + v.increment : v;
  };
  const taskComment = {
    rows,
    seed: (id: string, extra: object = {}) =>
      rows.set(id, {
        id,
        taskId: 'task-1',
        workspaceId: 'ws-1',
        authorId,
        deletedAt: null,
        content: '',
        voiceAttachmentId: 'att-1',
        voiceDurationSeconds: null,
        transcript: null,
        transcriptStatus: 'NONE',
        transcriptSegments: null,
        transcriptLanguage: null,
        transcriptOriginal: null,
        transcriptEditedAt: null,
        transcriptEditedBy: null,
        transcriptAttempts: 0,
        transcriptUpdatedAt: null,
        ...extra,
      }),
    update: jest.fn(async ({ where, data }: any) => {
      const row = rows.get(where.id);
      apply(row, data);
      return row;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      let count = 0;
      for (const row of rows.values())
        if (matches(row, where)) {
          apply(row, data);
          count++;
        }
      return { count };
    }),
    findUnique: jest.fn(async ({ where }: any) => rows.get(where.id) ?? null),
    findUniqueOrThrow: jest.fn(async ({ where }: any) => ({ ...rows.get(where.id), author: { id: authorId } })),
    findFirst: jest.fn(async ({ where }: any) => [...rows.values()].find((r) => matches(r, where)) ?? null),
  };
  return { taskComment };
}

function setup(opts: { attachment?: Record<string, unknown>; transcribe?: jest.Mock; author?: string } = {}) {
  const attachment = { id: 'att-1', taskId: 'task-1', workspaceId: 'ws-1', mimeType: 'audio/webm', ...opts.attachment };
  const prisma = fakePrisma(opts.author ?? 'u1');
  const tasks = {
    getTaskAttachmentForDownload: jest.fn().mockResolvedValue({ attachment, buffer: Buffer.from([1, 2, 3]) }),
    createTaskComment: jest.fn().mockImplementation(async (_u: string, taskId: string, dto: any) => {
      prisma.taskComment.seed('c-1', { taskId, content: dto.content, voiceAttachmentId: null });
      return { id: 'c-1', taskId, workspaceId: 'ws-1', content: dto.content, mentions: [] };
    }),
  };
  const ai = {
    transcribe:
      opts.transcribe ||
      jest.fn().mockResolvedValue({
        text: ' Pump replaced, testing tomorrow ',
        language: 'en',
        durationSeconds: 7.4,
        segments: [{ start: 0, end: 7.4, text: 'Pump replaced, testing tomorrow' }],
        meta: {},
      }),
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
    expect(c).toMatchObject({
      mentions: [],
      transcriptOriginal: 'Pump replaced, testing tomorrow',
      transcriptSegments: [{ start: 0, end: 7.4, text: 'Pump replaced, testing tomorrow' }],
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

  it('transcribes long recordings in the background and returns the comment at once', async () => {
    let finish!: (v: unknown) => void;
    const transcribe = jest.fn().mockReturnValue(new Promise((r) => (finish = r)));
    const { svc, prisma } = setup({ transcribe });
    const c = await svc.create('u1', 'task-1', {
      content: '',
      voiceAttachmentId: 'att-1',
      voiceDurationSeconds: 240,
      transcribe: true,
    } as any);
    expect(c).toMatchObject({ transcriptStatus: 'PROCESSING', transcriptAttempts: 1 });
    finish({ text: 'long note', language: 'hi', durationSeconds: 240, segments: [], meta: {} });
    await svc.settled();
    expect(prisma.taskComment.rows.get('c-1')).toMatchObject({ transcriptStatus: 'DONE', transcript: 'long note' });
  });

  it('lets only the author retry a failed transcript, and runs one retry at a time', async () => {
    const transcribe = jest.fn().mockRejectedValueOnce(new AiException('AI_TIMEOUT', 'slow'));
    const { svc, prisma, ai } = setup({ transcribe });
    await svc.create('u1', 'task-1', { content: '', voiceAttachmentId: 'att-1', transcribe: true } as any);
    expect(prisma.taskComment.rows.get('c-1')).toMatchObject({ transcriptStatus: 'FAILED', voiceAttachmentId: 'att-1' });
    await expect(svc.retry('u2', 'task-1', 'c-1')).rejects.toMatchObject({ response: { code: 'VOICE_COMMENT_NOT_AUTHOR' } });
    let release!: (v: unknown) => void;
    transcribe.mockReturnValueOnce(new Promise((r) => (release = r)));
    const first = svc.retry('u1', 'task-1', 'c-1');
    await new Promise((r) => setImmediate(r));
    // A second tap while the first is running starts nothing and reports PROCESSING
    expect(await svc.retry('u1', 'task-1', 'c-1')).toMatchObject({ transcriptStatus: 'PROCESSING' });
    release({ text: 'second try', language: 'en', durationSeconds: 3, segments: [], meta: {} });
    expect(await first).toMatchObject({ transcriptStatus: 'DONE', transcript: 'second try' });
    expect(ai.transcribe).toHaveBeenCalledTimes(2);
    // Done: another retry is a no-op
    expect(await svc.retry('u1', 'task-1', 'c-1')).toMatchObject({ transcriptStatus: 'DONE' });
    expect(ai.transcribe).toHaveBeenCalledTimes(2);
  });

  it('lets the author correct a transcript and keeps the machine transcript', async () => {
    const { svc, prisma } = setup();
    await svc.create('u1', 'task-1', { content: '', voiceAttachmentId: 'att-1', transcribe: true } as any);
    await expect(svc.editTranscript('u2', 'task-1', 'c-1', 'x')).rejects.toMatchObject({
      response: { code: 'VOICE_COMMENT_NOT_AUTHOR' },
    });
    const edited = await svc.editTranscript('u1', 'task-1', 'c-1', ' Pump replaced; testing on Friday ');
    expect(edited).toMatchObject({
      transcript: 'Pump replaced; testing on Friday',
      transcriptOriginal: 'Pump replaced, testing tomorrow',
      transcriptEditedBy: 'u1',
      transcriptStatus: 'DONE',
    });
    await expect(svc.editTranscript('u1', 'task-1', 'c-1', '   ')).rejects.toMatchObject({
      response: { code: 'VOICE_TRANSCRIPT_EMPTY' },
    });
    expect(prisma.taskComment.rows.get('c-1').voiceAttachmentId).toBe('att-1');
  });
});
