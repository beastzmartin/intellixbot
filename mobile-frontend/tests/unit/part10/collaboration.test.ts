/**
 * Repo unit 10: mentions, upload validation, previews, reorder maths,
 * activity text, runtime schemas and the fail-closed file picker.
 */
import {
  CreatedCommentSchema,
  FileAssetSchema,
  TaskAttachmentSchema,
  TaskCommentsSchema,
  WatchersSchema,
} from '../../../src/features/tasks/api/collabSchemas';
import {describeActivity} from '../../../src/features/tasks/collab/activityText';
import {activeMentionQuery, encodeMentions, filterCandidates, insertMention, renderMentions} from '../../../src/features/tasks/collab/mentions';
import {sortOrderBetween, sortOrderForMove} from '../../../src/features/tasks/collab/structureOps';
import {
  TASK_ATTACHMENT_MAX_BYTES,
  WORKSPACE_FILE_MAX_BYTES,
  fileExtension,
  previewKind,
  responseTypeMatches,
  validateUpload,
} from '../../../src/features/tasks/collab/uploadRules';
import {getAudioPlayer, resetAudioPlayerAdapter} from '../../../src/infrastructure/audio/audioPlayer';
import {
  FILE_PICKER_UNAVAILABLE,
  getFilePicker,
  normalisePickedFile,
  setFilePickerAdapter,
} from '../../../src/infrastructure/files/filePicker';

const ANA = '11111111-2222-4333-8444-555555555555';
const ANA_MARIA = '66666666-7777-4888-9999-aaaaaaaaaaaa';

describe('mentions', () => {
  it('finds the active @query only at a word start', () => {
    expect(activeMentionQuery('Hi @An', 6)).toEqual({start: 3, query: 'An'});
    expect(activeMentionQuery('mail a@b', 8)).toBeNull();
    expect(activeMentionQuery('@Ana done', 9)).toBeNull();
  });

  it('inserts the chosen name and moves the cursor after it', () => {
    expect(insertMention('Hi @An', 6, {userId: ANA, displayName: 'Ana'})).toEqual({text: 'Hi @Ana ', cursor: 8});
  });

  it('encodes longer names first and drops names the person deleted', () => {
    const chosen = [
      {userId: ANA, displayName: 'Ana'},
      {userId: ANA_MARIA, displayName: 'Ana Maria'},
    ];
    expect(encodeMentions('@Ana Maria and @Ana', chosen)).toEqual({
      content: `@${ANA_MARIA} and @${ANA}`,
      mentionedUserIds: [ANA_MARIA, ANA],
    });
    expect(encodeMentions('no mentions left', chosen).mentionedUserIds).toEqual([]);
  });

  it('renders id tokens back to names, never showing a raw id', () => {
    const names = new Map([[ANA, 'Ana']]);
    expect(renderMentions(`Ping @${ANA} and @${ANA_MARIA}!`, names)).toEqual([
      {kind: 'text', text: 'Ping '},
      {kind: 'mention', text: '@Ana', userId: ANA},
      {kind: 'text', text: ' and '},
      {kind: 'mention', text: '@someone', userId: ANA_MARIA},
      {kind: 'text', text: '!'},
    ]);
  });

  it('filters candidates case-insensitively with a limit', () => {
    const c = Array.from({length: 20}, (_, i) => ({userId: `u${i}`, displayName: `Member ${i}`}));
    expect(filterCandidates(c, 'member 1').length).toBe(8);
    expect(filterCandidates(c, 'MEMBER 19').map(x => x.userId)).toEqual(['u19']);
  });
});

describe('upload validation', () => {
  const okFile = {name: 'brief.pdf', mimeType: 'application/pdf', sizeBytes: 1024};
  it('accepts a normal file', () => {
    expect(validateUpload(okFile)).toBeNull();
  });
  it('rejects empty, oversize, blocked and malformed files with the server codes', () => {
    expect(validateUpload({...okFile, sizeBytes: 0})?.code).toBe('EMPTY_UPLOAD_FILE');
    expect(validateUpload({...okFile, sizeBytes: TASK_ATTACHMENT_MAX_BYTES + 1})?.code).toBe('ATTACHMENT_TOO_LARGE');
    expect(validateUpload({...okFile, sizeBytes: TASK_ATTACHMENT_MAX_BYTES + 1}, WORKSPACE_FILE_MAX_BYTES)).toBeNull();
    expect(validateUpload({...okFile, name: 'setup.EXE'})?.code).toBe('DISALLOWED_FILE_TYPE');
    expect(validateUpload({...okFile, mimeType: 'pdf'})?.code).toBe('INVALID_MIME_TYPE');
    expect(validateUpload({...okFile, name: '  '})?.code).toBe('INVALID_FILE_NAME');
  });
  it('reads extensions from the last path segment only', () => {
    expect(fileExtension('a/b.c/file')).toBe('');
    expect(fileExtension('.bashrc')).toBe('');
    expect(fileExtension('x.tar.SH')).toBe('.sh');
  });
});

describe('previews', () => {
  it('previews images and small text only', () => {
    expect(previewKind('image/png', 10)).toBe('image');
    expect(previewKind('text/plain; charset=utf-8', 10)).toBe('text');
    expect(previewKind('text/plain', 10 * 1024 * 1024)).toBe('none');
    expect(previewKind('application/pdf', 10)).toBe('none');
  });
  it('requires the response type to equal the attachment type', () => {
    expect(responseTypeMatches('image/png', 'image/png')).toBe(true);
    expect(responseTypeMatches('text/plain', 'text/html; charset=utf-8')).toBe(false);
    expect(responseTypeMatches('text/plain', null)).toBe(false);
  });
});

describe('reorder without drag', () => {
  const items = [
    {id: 'a', sortOrder: 1000},
    {id: 'b', sortOrder: 2000},
    {id: 'c', sortOrder: 3000},
  ];
  it('moves between new neighbours', () => {
    expect(sortOrderForMove(items, 'c', 'up')).toBe(1500);
    expect(sortOrderForMove(items, 'a', 'down')).toBe(2500);
    expect(sortOrderForMove(items, 'b', 'up')).toBeLessThan(1000); // before the first item
  });
  it('refuses moves past the ends', () => {
    expect(sortOrderForMove(items, 'a', 'up')).toBeNull();
    expect(sortOrderForMove(items, 'c', 'down')).toBeNull();
    expect(sortOrderForMove(items, 'zz', 'down')).toBeNull();
  });
  it('handles missing sort orders by list position', () => {
    expect(sortOrderBetween(null, null)).toBe(1024);
    expect(sortOrderForMove([{id: 'x'}, {id: 'y'}], 'y', 'up')).toBe(0);
  });
});

describe('activity text', () => {
  it('names known events and changed fields without raw codes', () => {
    expect(describeActivity({activityType: 'comment.created', actor: {id: 'u', displayName: 'Ana'}})).toBe('Ana commented');
    expect(describeActivity({activityType: 'task.field.changed', changedField: 'priority', previousValue: 'LOW', newValue: 'HIGH', actor: null})).toBe(
      'Someone changed the priority from “LOW” to “HIGH”',
    );
    expect(describeActivity({activityType: 'x.y', changedField: 'dueDate', newValue: null, previousValue: '2026', actor: null})).toBe('Someone cleared the due date');
    expect(describeActivity({activityType: 'x.unknown', actor: null})).toBe('Someone updated the task');
  });
});

describe('runtime schemas strip private fields', () => {
  it('drops phone numbers and storage internals', () => {
    const comments = TaskCommentsSchema.parse([
      {
        id: 'c1',
        authorId: 'u1',
        author: {id: 'u1', displayName: 'Ana', phoneNumber: '+910000000000'},
        content: 'hi',
        createdAt: '2026-12-03T10:00:00.000Z',
        replies: [],
      },
    ]);
    expect(JSON.stringify(comments)).not.toContain('phoneNumber');
    const att = TaskAttachmentSchema.parse({
      id: 'a1',
      uploadedBy: 'u1',
      originalFileName: 'f.png',
      mimeType: 'image/png',
      sizeBytes: 5,
      storageKey: 'secret/key',
      storageBucket: 'bucket',
      checksum: 'abc',
      createdAt: '2026-12-03T10:00:00.000Z',
    });
    expect(JSON.stringify(att)).not.toMatch(/storageKey|bucket|checksum/);
    expect(JSON.stringify(WatchersSchema.parse([{userId: 'u', user: {id: 'u', phoneNumber: '+91'}}]))).not.toContain('phoneNumber');
    expect(CreatedCommentSchema.safeParse({id: 'c', authorId: 'u', content: 'x'}).success).toBe(false);
    expect(FileAssetSchema.parse({id: 'f', providerKey: 'LOCAL', storageKey: 'k', originalFileName: 'a', mimeType: 'text/plain', sizeBytes: 1, bucketName: 'b'})).not.toHaveProperty('bucketName');
  });
});

describe('file picker adapter', () => {
  afterEach(() => setFilePickerAdapter(null));

  it('fails closed when the native module is not linked', async () => {
    expect(getFilePicker().isAvailable()).toBe(false);
    await expect(getFilePicker().pickFile()).rejects.toThrow(FILE_PICKER_UNAVAILABLE);
  });

  it('accepts only a complete native answer', () => {
    expect(normalisePickedFile({uri: 'file:///x', name: 'a.txt', type: 'text/plain', size: 3})).toEqual({
      uri: 'file:///x',
      name: 'a.txt',
      mimeType: 'text/plain',
      sizeBytes: 3,
    });
    expect(normalisePickedFile({uri: 'file:///x', name: 'a.txt'})).toBeNull();
    expect(normalisePickedFile(null)).toBeNull();
  });
});

describe('voice comments schema and fail-closed audio playback', () => {
  afterEach(() => resetAudioPlayerAdapter());

  it('parses voice comment attachment metadata and transcript status while stripping author phone', () => {
    const parsed = TaskCommentsSchema.parse([
      {
        id: 'vc1',
        authorId: 'u1',
        author: {id: 'u1', displayName: 'Ana', phoneNumber: '+910000000000'},
        content: '',
        voiceAttachmentId: 'att_voice_1',
        voiceDurationSeconds: 42,
        transcript: 'We verified site framing today.',
        transcriptStatus: 'DONE',
        createdAt: '2026-12-10T10:00:00.000Z',
        replies: [],
      },
    ]);
    expect(parsed[0]?.voiceAttachmentId).toBe('att_voice_1');
    expect(parsed[0]?.voiceDurationSeconds).toBe(42);
    expect(parsed[0]?.transcript).toBe('We verified site framing today.');
    expect(parsed[0]?.transcriptStatus).toBe('DONE');
    expect(JSON.stringify(parsed)).not.toContain('phoneNumber');
  });

  it('reports unavailable on native audio player without simulating playback when unlinked', async () => {
    const updates: Array<{status: string; positionSeconds: number}> = [];
    expect(getAudioPlayer().isSupported()).toBe(false);
    const session = getAudioPlayer().createSession('att_voice_1', 15, s => updates.push(s));
    await session.play();
    expect(updates[0]).toMatchObject({status: 'unavailable', positionSeconds: 0});
    session.dispose();
  });
});
