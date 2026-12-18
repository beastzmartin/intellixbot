import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, type AppStateStatus} from 'react-native';

import {
  getAudioFilePicker,
  getAudioRecorder,
  validateAudioLimits,
  type RecordedAudioPayload,
} from '../../../infrastructure/audio';

export type RecordingState = 'idle' | 'recording' | 'paused' | 'recorded';

export interface VoiceRecorderControls {
  readonly state: RecordingState;
  readonly elapsedSeconds: number;
  readonly audio: RecordedAudioPayload | null;
  readonly error: string | null;
  readonly recorderAvailable: boolean;
  readonly pickerAvailable: boolean;
  start(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  pickFile(): Promise<void>;
  discard(): Promise<void>;
}

export function useVoiceRecorder(limits: {
  maxAudioBytes: number;
  maxAudioSeconds: number;
}): VoiceRecorderControls {
  const recorder = getAudioRecorder();
  const picker = getAudioFilePicker();
  const [state, setState] = useState<RecordingState>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audio, setAudio] = useState<RecordedAudioPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTimer = useCallback(() => {
    if (timerRef.current != null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => stopTimer, [stopTimer]);

  // Interruption / backgrounding safeguard: never keep microphone running in background
  useEffect(() => {
    const onAppStateChange = (nextState: AppStateStatus): void => {
      if (nextState !== 'active' && state === 'recording') {
        stopTimer();
        void recorder.pauseRecording().catch(() => undefined);
        setState('paused');
        setError('Recording paused because the application moved to background.');
      }
    };
    const sub = AppState.addEventListener('change', onAppStateChange);
    return () => {
      sub.remove();
    };
  }, [state, recorder, stopTimer]);

  useEffect(
    () => () => {
      void recorder.cancelRecording().catch(() => undefined);
    },
    [recorder],
  );

  const stop = useCallback(async () => {
    stopTimer();
    try {
      const captured = await recorder.stopRecording();
      const limitErr = validateAudioLimits(captured, limits);
      if (limitErr != null) {
        setError(limitErr);
        setAudio(null);
        setState('idle');
        return;
      }
      setAudio(captured);
      setState('recorded');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Recording failed.';
      setError(msg);
      setState('idle');
    }
  }, [recorder, limits, stopTimer]);

  const startTimer = useCallback(() => {
    stopTimer();
    timerRef.current = setInterval(() => {
      setElapsedSeconds(prev => {
        const next = prev + 1;
        if (next >= limits.maxAudioSeconds) {
          void stop();
        }
        return next;
      });
    }, 1000);
  }, [limits.maxAudioSeconds, stop, stopTimer]);

  const start = useCallback(async () => {
    setError(null);
    setAudio(null);
    setElapsedSeconds(0);
    try {
      await recorder.startRecording();
      setState('recording');
      startTimer();
    } catch (err: unknown) {
      setError(microphoneStartError(err));
      setState('idle');
    }
  }, [recorder, startTimer]);

  const pause = useCallback(async () => {
    stopTimer();
    await recorder.pauseRecording();
    setState('paused');
  }, [recorder, stopTimer]);

  const resume = useCallback(async () => {
    await recorder.resumeRecording();
    setState('recording');
    startTimer();
  }, [recorder, startTimer]);

  const pickFile = useCallback(async () => {
    setError(null);
    try {
      const picked = await picker.pickAudioFile();
      if (picked == null) {
        return;
      }
      const limitErr = validateAudioLimits(picked, limits);
      if (limitErr != null) {
        setError(limitErr);
        return;
      }
      setAudio(picked);
      setElapsedSeconds(picked.durationSeconds);
      setState('recorded');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Audio file picker is unavailable.');
    }
  }, [picker, limits]);

  const discard = useCallback(async () => {
    stopTimer();
    await recorder.cancelRecording().catch(() => undefined);
    setAudio(null);
    setElapsedSeconds(0);
    setError(null);
    setState('idle');
  }, [recorder, stopTimer]);

  return {
    state,
    elapsedSeconds,
    audio,
    error,
    recorderAvailable: recorder.isAvailable(),
    pickerAvailable: picker.isAvailable(),
    start,
    pause,
    resume,
    stop,
    pickFile,
    discard,
  };
}

/**
 * The message shown when recording cannot start. Permission refusals get guidance (the system prompt is only shown
 * after the person tapped record); other failures keep their own message.
 */
export function microphoneStartError(err: unknown): string {
  const kind = (err as {failureKind?: string} | null)?.failureKind;
  if (kind === 'permission-denied-permanent')
    {return 'Microphone access is turned off for this app. Allow it in Settings to record, or type instead.';}
  if (kind === 'permission-denied')
    {return 'Microphone access was not allowed. Tap record again to allow it, or type instead.';}
  return err instanceof Error && err.message ? err.message : 'Microphone recording is unavailable on this build.';
}
