/**
 * Groq integration, Part 02 (voice): multipart speech requests, translation, speech synthesis, media validation,
 * languages and Hinglish prompts, capabilities, pricing units and ambiguous spoken assignees. A local HTTP
 * stand-in speaks Groq's documented audio protocol; no real Groq key or recording leaves the machine.
 */
import * as http from 'http';
import { AddressInfo } from 'net';
import { AiException } from '../../src/modules/ai/core/ai-errors';
import {
  assertAudioUpload,
  isAllowedAudioMime,
  isPcmCompatibleWav,
  sniffAudioFormat,
  whisperLanguage,
} from '../../src/modules/ai/core/audio';
import { featureKind, featureMatches } from '../../src/modules/ai/core/ai.constants';
import { estimateAudioCostNanos, estimateSpeechCostNanos } from '../../src/modules/ai/core/pricing';
import { GroqClient, parseGroqTranscription } from '../../src/modules/ai/groq/groq.client';
import { groqDocumentedCapabilities, groqModelKind } from '../../src/modules/ai/groq/groq-models';
import { speechPrompt } from '../../src/modules/ai/services/ai-engine.service';
import { resolveAmbiguousAssignees } from '../../src/modules/tasks/ai/ai-task-drafting';
import { pcmWav } from '../fixtures/audio';

const KEY = 'gsk_voice_unit_key_0123456789';
type Seen = { path: string; type: string; raw: Buffer; json: any };
const seen: Seen[] = [];
let speechType = 'audio/wav';

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const type = String(req.headers['content-type'] || '');
    const json = type.includes('json') && raw.length ? JSON.parse(raw.toString()) : null;
    seen.push({ path: req.url!, type, raw, json });
    if (req.headers.authorization !== `Bearer ${KEY}`)
      return res
        .writeHead(401, { 'content-type': 'application/json' })
        .end('{"error":{"message":"bad key"}}');
    if (req.url === '/openai/v1/audio/speech') {
      if (speechType === 'application/json')
        return res.writeHead(200, { 'content-type': 'application/json' }).end('{"oops":true}');
      return res
        .writeHead(200, { 'content-type': speechType, 'x-request-id': 'req_tts_1' })
        .end(pcmWav(0.5));
    }
    const body = {
      text: req.url!.endsWith('translations')
        ? 'Call the client tomorrow'
        : 'kal client ko call karna',
      language: 'hindi',
      duration: 2.5,
      segments: [
        { id: 0, start: 0, end: 1.2, text: ' kal client ko' },
        { id: 1, start: 1.2, end: 2.5, text: ' call karna' },
        { id: 2, start: 'x', end: 3, text: 'bad' },
      ],
      x_groq: { id: 'req_stt_1' },
    };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
});

let client: GroqClient;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  client = new GroqClient({
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/openai/v1`,
    nodeEnv: 'test',
  });
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  seen.length = 0;
  speechType = 'audio/wav';
});

/** Reads one multipart part's value (simple parser good enough for assertions). */
function part(raw: Buffer, name: string): string | null {
  const text = raw.toString('latin1');
  const m = text.match(
    new RegExp(
      `name="${name.replace(/[[\]]/g, '\\$&')}"(?:; filename="[^"]*")?\\r\\n(?:Content-Type: [^\\r]*\\r\\n)?\\r\\n([\\s\\S]*?)\\r\\n--`,
    ),
  );
  return m ? m[1] : null;
}

describe('Groq speech-to-text: multipart requests', () => {
  it('sends a real multipart body with file, model, verbose_json, language and segment timestamps', async () => {
    const audio = pcmWav(1);
    const r = await client.transcribeFile(
      KEY,
      {
        model: 'whisper-large-v3-turbo',
        audio,
        format: 'wav',
        language: 'hi',
        prompt: 'Rahul, Pump House',
      },
      5_000,
    );
    const s = seen[0];
    expect(s.path).toBe('/openai/v1/audio/transcriptions');
    expect(s.type).toMatch(/^multipart\/form-data; boundary=/);
    const text = s.raw.toString('latin1');
    expect(text).toMatch(/name="file"; filename="audio\.wav"\r\nContent-Type: audio\/wav/);
    expect(s.raw.includes(audio)).toBe(true);
    expect(part(s.raw, 'model')).toBe('whisper-large-v3-turbo');
    expect(part(s.raw, 'response_format')).toBe('verbose_json');
    expect(part(s.raw, 'language')).toBe('hi');
    expect(part(s.raw, 'prompt')).toBe('Rahul, Pump House');
    expect(part(s.raw, 'timestamp_granularities[]')).toBe('segment');
    expect(text).not.toMatch(/name="url"/);
    expect(r).toMatchObject({
      text: 'kal client ko call karna',
      durationSeconds: 2.5,
      providerRequestId: 'req_stt_1',
      segments: [
        { start: 0, end: 1.2, text: 'kal client ko' },
        { start: 1.2, end: 2.5, text: 'call karna' },
      ],
    });
  });

  it('translates through /audio/translations without a language or timestamp field', async () => {
    const r = await client.translateAudio(
      KEY,
      { model: 'whisper-large-v3', audio: pcmWav(1), format: 'wav' },
      5_000,
    );
    expect(seen[0].path).toBe('/openai/v1/audio/translations');
    expect(part(seen[0].raw, 'language')).toBeNull();
    expect(part(seen[0].raw, 'timestamp_granularities[]')).toBeNull();
    expect(r.text).toBe('Call the client tomorrow');
  });

  it('refuses audio types Groq does not accept, before sending anything', async () => {
    await expect(
      client.transcribeFile(
        KEY,
        { model: 'm', audio: Buffer.from([0xff, 0xf1, 0, 0]), format: 'aac' },
        5_000,
      ),
    ).rejects.toMatchObject({ code: 'AI_UNSUPPORTED_AUDIO', opts: { fallbackable: true } });
    expect(seen).toHaveLength(0);
  });

  it('rejects a transcription answer without text and drops malformed segments', () => {
    expect(() => parseGroqTranscription({ segments: [] })).toThrow();
    expect(
      parseGroqTranscription({ text: 'hi', segments: [{ start: -1, end: 2, text: 'x' }] }).segments,
    ).toEqual([]);
    expect(
      parseGroqTranscription({ text: 'hi', segments: [{ start: 0, end: 4, text: 'a' }] })
        .durationSeconds,
    ).toBe(4);
  });
});

describe('Groq text-to-speech', () => {
  it('posts JSON and returns the audio bytes', async () => {
    const r = await client.synthesize(
      KEY,
      { model: 'canopylabs/orpheus-v1-english', input: 'Hello team', voice: 'troy', format: 'wav' },
      5_000,
    );
    expect(seen[0].json).toEqual({
      model: 'canopylabs/orpheus-v1-english',
      input: 'Hello team',
      voice: 'troy',
      response_format: 'wav',
    });
    expect(sniffAudioFormat(r.audio)).toBe('wav');
    expect(r).toMatchObject({ contentType: 'audio/wav', providerRequestId: 'req_tts_1' });
  });

  it('treats a non-audio answer as invalid output', async () => {
    speechType = 'application/json';
    await expect(
      client.synthesize(KEY, { model: 'm', input: 'x', voice: 'troy', format: 'wav' }, 5_000),
    ).rejects.toMatchObject({ code: 'AI_INVALID_OUTPUT' });
  });

  it('documents English and Arabic voices only, 200 characters, WAV, priced per character', () => {
    const en = groqDocumentedCapabilities('canopylabs/orpheus-v1-english');
    expect(en).toMatchObject({
      languages: ['en'],
      maxInputChars: 200,
      outputFormats: ['wav'],
      pricingUnit: 'CHARACTER',
      preview: true,
    });
    expect(en.voices).toEqual(['autumn', 'diana', 'hannah', 'austin', 'daniel', 'troy']);
    expect(groqDocumentedCapabilities('canopylabs/orpheus-arabic-saudi').languages).toEqual(['ar']);
    // No Hindi or Hinglish speech is promised
    for (const id of ['canopylabs/orpheus-v1-english', 'canopylabs/orpheus-arabic-saudi'])
      expect(groqDocumentedCapabilities(id).languages).not.toContain('hi');
    expect(groqModelKind('canopylabs/orpheus-v1-english')).toBe('SPEECH');
    expect(groqDocumentedCapabilities('whisper-large-v3')).toMatchObject({
      translation: true,
      minBilledSeconds: 10,
    });
    expect(groqDocumentedCapabilities('whisper-large-v3-turbo')).toMatchObject({
      translation: false,
      minBilledSeconds: 10,
    });
  });
});

describe('Audio intake validation', () => {
  it('identifies audio by its bytes and refuses other content', () => {
    expect(sniffAudioFormat(pcmWav(1))).toBe('wav');
    expect(sniffAudioFormat(Buffer.from('%PDF-1.7 not audio at all'))).toBeNull();
    expect(sniffAudioFormat(Buffer.from('<html><body>x</body></html>'))).toBeNull();
  });

  it('accepts PCM WAV and refuses compressed or malformed WAV encodings', () => {
    expect(isPcmCompatibleWav(pcmWav(1))).toBe(true);
    const adpcm = Buffer.from(pcmWav(1));
    adpcm.writeUInt16LE(0x11, 20); // IMA ADPCM format code
    expect(isPcmCompatibleWav(adpcm)).toBe(false);
    const mono96k = Buffer.from(pcmWav(1));
    mono96k.writeUInt16LE(6, 22); // 6 channels
    expect(isPcmCompatibleWav(mono96k)).toBe(false);
    expect(isPcmCompatibleWav(pcmWav(1).subarray(0, 20))).toBe(false);
  });

  it('accepts only audio MIME types at upload (the bytes are checked again later)', () => {
    for (const ok of [
      'audio/webm;codecs=opus',
      'video/webm',
      'audio/mp4',
      'audio/x-wav',
      'audio/mpeg',
      'application/octet-stream',
    ])
      expect([ok, isAllowedAudioMime(ok)]).toEqual([ok, true]);
    for (const bad of ['text/html', 'image/png', 'application/pdf', '', 'audio/../../etc'])
      expect([bad, isAllowedAudioMime(bad)]).toEqual([bad, false]);
    expect(() => assertAudioUpload('image/svg+xml')).toThrow(AiException);
  });
});

describe('Languages and Hinglish', () => {
  it('maps language names to ISO codes and leaves Hinglish and auto to detection', () => {
    expect(whisperLanguage('Bengali')).toBe('bn');
    expect(whisperLanguage('bangla')).toBe('bn');
    expect(whisperLanguage('assamese')).toBe('as');
    expect(whisperLanguage('hi')).toBe('hi');
    expect(whisperLanguage('hinglish')).toBeUndefined();
    expect(whisperLanguage('auto')).toBeUndefined();
    expect(whisperLanguage('klingon-ish')).toBeUndefined();
  });

  it('adds a romanised style example for Hinglish so the transcript stays in Latin script', () => {
    const p = speechPrompt('Names: Rahul Das, Pump House.', 'hinglish')!;
    expect(p).toMatch(/^Haan ji, kal subah client ko call karna hai/);
    expect(p).toContain('Rahul Das');
    expect(speechPrompt(null, 'en')).toBeUndefined();
    expect(speechPrompt('x'.repeat(5000), 'hi')!.length).toBe(800);
  });
});

describe('Features, kinds and pricing units', () => {
  it('keeps speech synthesis apart from the voice-transcription switch', () => {
    expect(featureKind('audio.synthesize')).toBe('SPEECH');
    expect(featureKind('assistant.whatsapp_voice_reply')).toBe('SPEECH');
    expect(featureKind('audio.translate')).toBe('TRANSCRIPTION');
    expect(featureKind('tasks.ai_voice')).toBe('TRANSCRIPTION');
    expect(featureMatches('voice', 'audio.transcribe')).toBe(true);
    expect(featureMatches('voice', 'audio.synthesize')).toBe(false);
  });

  it('prices speech per character and speech-to-text per audio second', () => {
    // $22 per million characters → 10 characters = $0.00022
    expect(estimateSpeechCostNanos({ promptPrice: '0.000022', requestPrice: '0' }, 10)).toBe(
      220_000n,
    );
    // $0.04 per hour, Groq bills at least 10 s
    const perSecond = String(0.04 / 3600);
    expect(
      estimateAudioCostNanos({ promptPrice: '0', audioPrice: perSecond, requestPrice: '0' }, 10),
    ).toBe(111_111n);
  });
});

describe('Voice-to-task: ambiguous spoken assignees', () => {
  const members = [
    { id: 'u1', name: 'Rahul Sharma', detail: 'Sales' },
    { id: 'u2', name: 'Rahul Das', detail: 'Field ops' },
    { id: 'u3', name: 'Priya Nath', detail: null },
  ];

  it('leaves a first-name-only assignee unassigned and lists every candidate', () => {
    const r = resolveAmbiguousAssignees(['u1'], members, 'Rahul ko kal tak pump check karne bolo');
    expect(r.keep).toEqual([]);
    expect(r.warnings[0]).toMatchObject({ code: 'AMBIGUOUS_ASSIGNEE', field: 'assigneeIds' });
    expect(r.warnings[0].message).toMatch(/Rahul Das \(Field ops\).*no one was assigned/);
  });

  it('keeps a member named in full and unique names', () => {
    expect(
      resolveAmbiguousAssignees(['u2'], members, 'assign to Rahul Das by Friday').keep,
    ).toEqual(['u2']);
    expect(resolveAmbiguousAssignees(['u3'], members, 'Priya should call the bank').keep).toEqual([
      'u3',
    ]);
  });
});
