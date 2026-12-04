import {
  FALLBACK_LANGUAGES,
  VoiceCapabilitiesSchema,
  languageChips,
  voiceAvailability,
  type VoiceCapabilities,
} from '../../../src/features/ai/voice/voiceCapabilities';

const caps = (patch: Partial<VoiceCapabilities['cloud']> & {processing?: 'CLOUD' | 'DEVICE_ONLY'}): VoiceCapabilities => ({
  processing: patch.processing ?? 'CLOUD',
  cloud: {
    allowed: true,
    streaming: false,
    models: [{id: 'openai/whisper-large-v3-turbo', free: false}],
    paidFallbackAllowed: true,
    maxAudioBytes: 25 * 1024 * 1024,
    maxAudioSeconds: 900,
    formats: ['wav', 'm4a'],
    ...patch,
  },
  languages: [
    {code: 'auto', label: 'Detect automatically', deviceTag: null, note: ''},
    {code: 'hinglish', label: 'Hinglish (mixed)', deviceTag: 'en-IN', note: ''},
    {code: 'as', label: 'Assamese', deviceTag: 'as-IN', note: ''},
  ],
  disclosure: 'Processed by a third-party speech model through OpenRouter.',
});

describe('Voice capabilities (mobile)', () => {
  it('parses the server contract and rejects a streaming claim', () => {
    expect(VoiceCapabilitiesSchema.safeParse(caps({})).success).toBe(true);
    const bad = {...caps({}), cloud: {...caps({}).cloud, streaming: true}};
    expect(VoiceCapabilitiesSchema.safeParse(bad).success).toBe(false);
  });

  it('never offers recording to a DEVICE_ONLY workspace', () => {
    const a = voiceAvailability(caps({allowed: false, models: [], processing: 'DEVICE_ONLY'}), true);
    expect(a.kind).toBe('device_only');
  });

  it('records with a disclosure when cloud is allowed, and while the server cannot be asked', () => {
    expect(voiceAvailability(caps({}), true)).toMatchObject({kind: 'cloud', maxAudioSeconds: 900});
    expect(voiceAvailability(null, true)).toEqual({kind: 'cloud', disclosure: null, maxAudioSeconds: null});
    expect(voiceAvailability(null, false)).toEqual({kind: 'loading'});
  });

  it('offers Assamese and short chip labels', () => {
    expect(languageChips(caps({})).map(l => l.label)).toEqual(['Auto', 'Hinglish', 'Assamese']);
    expect(languageChips(null)).toBe(FALLBACK_LANGUAGES);
  });
});
