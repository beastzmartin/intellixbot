import {
  ModelCircuitBreaker,
  VOICE_LANGUAGES,
  applyPaidFallbackPolicy,
  buildVoiceCapabilities,
  isFreeModel,
} from '../../src/modules/ai/core/voice-routing';
import { normalizePlatformConfig, normalizeWorkspaceConfig } from '../../src/modules/ai/services/ai-settings.service';
import { whisperLanguage } from '../../src/modules/ai/core/audio';

const row = (prices: Partial<Record<'promptPrice' | 'completionPrice' | 'requestPrice' | 'audioPrice', string>>) =>
  ({ promptPrice: '0', completionPrice: '0', requestPrice: '0', audioPrice: '0', ...prices }) as any;

describe('Voice routing: free and paid models', () => {
  it('treats only verified zero prices or :free ids as free', () => {
    expect(isFreeModel({ id: 'x/stt:free', row: null })).toBe(true);
    expect(isFreeModel({ id: 'x/stt', row: row({}) })).toBe(true);
    expect(isFreeModel({ id: 'x/stt', row: row({ audioPrice: '0.0001' }) })).toBe(false);
    // Unknown price is never assumed free
    expect(isFreeModel({ id: 'openai/whisper-large-v3-turbo', row: null })).toBe(false);
  });

  it('keeps free failures free unless paid fallback is authorised', () => {
    const chain = [
      { id: 'a/free:free', row: null },
      { id: 'openai/whisper-large-v3-turbo', row: row({ audioPrice: '0.0001' }) },
      { id: 'b/also:free', row: null },
    ];
    expect(applyPaidFallbackPolicy(chain, false).map((c) => c.id)).toEqual(['a/free:free', 'b/also:free']);
    expect(applyPaidFallbackPolicy(chain, true)).toHaveLength(3);
  });

  it('leaves a deliberately paid primary chain alone', () => {
    const chain = [
      { id: 'openai/whisper-large-v3-turbo', row: row({ audioPrice: '0.0001' }) },
      { id: 'openai/whisper-large-v3', row: row({ audioPrice: '0.0002' }) },
    ];
    expect(applyPaidFallbackPolicy(chain, false)).toEqual(chain);
  });
});

describe('Voice routing: circuit breaker', () => {
  const chain = [
    { id: 'm1', row: null },
    { id: 'm2', row: null },
  ];

  it('opens after the threshold, skips the model, then allows one trial', () => {
    const b = new ModelCircuitBreaker({ threshold: 2, cooldownMs: 1000 });
    b.failure('m1', 0);
    expect(b.isOpen('m1', 10)).toBe(false);
    b.failure('m1', 10);
    expect(b.isOpen('m1', 20)).toBe(true);
    expect(b.filter(chain, 20).map((c) => c.id)).toEqual(['m2']);
    expect(b.allow('m1', 500)).toBe(false);
    expect(b.allow('m1', 1100)).toBe(true); // trial
    expect(b.allow('m1', 1101)).toBe(false); // only one trial at a time
    b.success('m1');
    expect(b.isOpen('m1', 1102)).toBe(false);
    expect(b.allow('m1', 1102)).toBe(true);
  });

  it('re-opens when the trial fails, and frees the trial on a neutral error', () => {
    const b = new ModelCircuitBreaker({ threshold: 1, cooldownMs: 100 });
    b.failure('m1', 0);
    expect(b.allow('m1', 200)).toBe(true);
    b.failure('m1', 200);
    expect(b.isOpen('m1', 250)).toBe(true);
    expect(b.allow('m1', 400)).toBe(true);
    b.neutral('m1');
    expect(b.allow('m1', 401)).toBe(true);
  });

  it('keeps the chain when every model is open', () => {
    const b = new ModelCircuitBreaker({ threshold: 1, cooldownMs: 100 });
    b.failure('m1', 0);
    b.failure('m2', 0);
    expect(b.filter(chain, 10)).toHaveLength(2);
  });
});

describe('Voice routing: capabilities, languages, settings', () => {
  it('never offers cloud audio to a DEVICE_ONLY workspace and never claims streaming', () => {
    const caps = buildVoiceCapabilities({
      processing: 'DEVICE_ONLY',
      chain: [{ id: 'openai/whisper-large-v3-turbo', row: null }],
      paidFallbackAllowed: true,
      maxAudioBytes: 1,
      maxAudioSeconds: 1,
      formats: ['wav'],
    });
    expect(caps.cloud.allowed).toBe(false);
    expect(caps.cloud.models).toEqual([]);
    expect(caps.cloud.streaming).toBe(false);
    expect(caps.disclosure).toBeNull();
  });

  it('lists cloud models with a disclosure when allowed', () => {
    const caps = buildVoiceCapabilities({
      processing: 'CLOUD',
      chain: [{ id: 'openai/whisper-large-v3-turbo', row: row({ audioPrice: '0.0001' }) }],
      paidFallbackAllowed: false,
      maxAudioBytes: 25,
      maxAudioSeconds: 900,
      formats: ['wav', 'webm'],
    });
    expect(caps.cloud.models).toEqual([{ id: 'openai/whisper-large-v3-turbo', free: false }]);
    expect(caps.disclosure).toMatch(/OpenRouter/);
  });

  it('maps priority languages; Hinglish stays code-switched (auto)', () => {
    expect(VOICE_LANGUAGES.map((l) => l.code)).toEqual(['auto', 'en', 'hi', 'bn', 'hinglish', 'as']);
    expect(whisperLanguage('hinglish')).toBeUndefined();
    expect(whisperLanguage('as')).toBe('as');
    expect(whisperLanguage('hi')).toBe('hi');
  });

  it('normalises the new settings with safe defaults', () => {
    expect(normalizePlatformConfig({}).transcriptionPaidFallback).toBe(true);
    expect(normalizePlatformConfig({ transcriptionPaidFallback: false }).transcriptionPaidFallback).toBe(false);
    expect(normalizeWorkspaceConfig({}).voiceProcessing).toBe('CLOUD');
    expect(normalizeWorkspaceConfig({ voiceProcessing: 'DEVICE_ONLY' }).voiceProcessing).toBe('DEVICE_ONLY');
    expect(normalizeWorkspaceConfig({ voiceProcessing: 'nonsense' }).voiceProcessing).toBe('CLOUD');
  });
});

describe('Voice routing: Part 04 platform controls', () => {
  it('bounds concurrent transcriptions and refuses when the queue is full', async () => {
    const { TranscriptionGate, TranscriptionBusyError } = await import('../../src/modules/ai/core/voice-routing');
    const gate = new TranscriptionGate();
    const limits = { concurrency: 1, queue: 1 };
    const r1 = await gate.acquire(limits);
    const waiting = gate.acquire(limits);
    expect(gate.stats).toEqual({ running: 1, waiting: 1 });
    await expect(gate.acquire(limits)).rejects.toBeInstanceOf(TranscriptionBusyError);
    r1();
    const r2 = await waiting; // the slot is handed over, not freed
    expect(gate.stats).toEqual({ running: 1, waiting: 0 });
    r2();
    r2(); // releasing twice is harmless
    expect(gate.stats).toEqual({ running: 0, waiting: 0 });
  });

  it('respects the platform transcription and dictation switches and language list', () => {
    const caps = buildVoiceCapabilities({
      processing: 'CLOUD',
      transcriptionEnabled: false,
      deviceDictationEnabled: false,
      languageCodes: ['en', 'hi'],
      chain: [{ id: 'openai/whisper-large-v3-turbo', row: null }],
      paidFallbackAllowed: true,
      maxAudioBytes: 1,
      maxAudioSeconds: 1,
      formats: ['wav'],
    });
    expect(caps.cloud.allowed).toBe(false);
    expect(caps.device.allowed).toBe(false);
    expect(caps.languages.map((l) => l.code)).toEqual(['en', 'hi']);
  });

  it('keeps only known voice languages in settings', () => {
    const cfg = normalizePlatformConfig({ voiceLanguages: ['en', 'xx', 'as', 'en'], maxConcurrentTranscriptions: 999 });
    expect(cfg.voiceLanguages).toEqual(['en', 'as']);
    expect(cfg.maxConcurrentTranscriptions).toBe(64);
    expect(normalizePlatformConfig({ voiceLanguages: [] }).voiceLanguages).toHaveLength(5);
    expect(normalizePlatformConfig({}).transcriptionEnabled).toBe(true);
  });
});
