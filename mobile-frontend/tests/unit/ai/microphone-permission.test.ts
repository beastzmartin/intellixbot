import {microphoneStartError} from '../../../src/features/ai/recording/useVoiceRecorder';

describe('microphone permission refusal', () => {
  const nativeError = (failureKind: string, message = 'native'): Error =>
    Object.assign(new Error(message), {failureKind});

  it('explains a refusal and offers typing instead, without asking again on its own', () => {
    expect(microphoneStartError(nativeError('permission-denied'))).toMatch(/not allowed.*Tap record again.*type instead/);
  });

  it('points to Settings when the refusal is permanent', () => {
    expect(microphoneStartError(nativeError('permission-denied-permanent'))).toMatch(/Allow it in Settings/);
  });

  it('keeps other failures as they are, and never fabricates a recording', () => {
    expect(microphoneStartError(new Error('AUDIO_RECORDER_UNAVAILABLE: native module missing'))).toMatch(
      /AUDIO_RECORDER_UNAVAILABLE/,
    );
    expect(microphoneStartError(undefined)).toBe('Microphone recording is unavailable on this build.');
  });
});
