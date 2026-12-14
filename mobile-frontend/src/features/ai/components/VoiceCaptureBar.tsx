/**
 * Voice Capture Bar for AI Task Creator and Idea Capture.
 *
 * Uses native AudioRecorderAdapter / AudioFilePickerAdapter when linked,
 * surfaces explicit honest unavailability when native audio binaries are absent,
 * and sends audio solely through the backend transcription endpoint.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';

import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {Icon} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {
  getSpeechRecognizer,
  type RecordedAudioPayload,
} from '../../../infrastructure/audio';
import type {ConfirmedScope} from '../../workspaces/types';
import {useVoiceRecorder} from '../recording/useVoiceRecorder';
import {transcribeRecordedAudio} from '../transcription/transcriptionService';
import {fetchVoiceCapabilities, languageChips, voiceAvailability, type VoiceCapabilities} from '../voice/voiceCapabilities';

export type VoiceCaptureUiState = 'idle' | 'recording' | 'paused' | 'recorded' | 'transcribing' | 'error';

interface Props {
  scope: ConfirmedScope;
  limits: {maxAudioBytes: number; maxAudioSeconds: number};
  disabled?: boolean;
  onTranscribed: (text: string) => void;
  onStateChange?: (state: VoiceCaptureUiState) => void;
  transcribeOverride?: (
    scope: ConfirmedScope,
    audio: RecordedAudioPayload,
    language?: string,
  ) => Promise<{ok: boolean; text?: string; error?: string}>;
}

function formatSeconds(total: number): string {
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function VoiceCaptureBar({
  scope,
  limits,
  disabled = false,
  onTranscribed,
  onStateChange,
  transcribeOverride,
}: Props): React.JSX.Element {
  const tokens = useTheme();
  const caps = useScopedQuery<VoiceCapabilities>({
    scope,
    key: ['ai-voice-capabilities'],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchVoiceCapabilities(scope, signal), [scope]),
  });
  const availability = voiceAvailability(caps.data, caps.status !== 'loading');
  const LANGUAGES = languageChips(caps.data);
  const recorder = useVoiceRecorder(limits);
  const [language, setLanguage] = useState('auto');
  const [transcribing, setTranscribing] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [liveSupported, setLiveSupported] = useState(false);
  const [liveListening, setLiveListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const justTranscribedRef = useRef(false);

  useEffect(() => {
    let active = true;
    const rec = typeof getSpeechRecognizer === 'function' ? getSpeechRecognizer() : null;
    if (rec == null) {
      setLiveSupported(false);
      return () => {
        active = false;
      };
    }
    void rec
      .isSupported()
      .then(ok => {
        if (active) {
          setLiveSupported(ok);
        }
      })
      .catch(() => {
        if (active) {
          setLiveSupported(false);
        }
      });
    return () => {
      active = false;
      void rec.cancelListening().catch(() => undefined);
    };
  }, []);

  const handleToggleLiveDictate = useCallback(async () => {
    if (typeof getSpeechRecognizer !== 'function') {
      return;
    }
    const recognizer = getSpeechRecognizer();
    if (liveListening) {
      setLiveListening(false);
      await recognizer.stopListening().catch(() => undefined);
      const trimmed = liveTranscript.trim();
      if (trimmed !== '') {
        justTranscribedRef.current = true;
        setLiveTranscript('');
        onTranscribed(trimmed);
      }
      return;
    }
    setStatusError(null);
    setLiveTranscript('');
    setLiveListening(true);
    try {
      await recognizer.startListening(language, ev => {
        if (ev.type === 'partial') {
          setLiveTranscript(ev.text);
        } else if (ev.type === 'final') {
          setLiveListening(false);
          setLiveTranscript('');
          if (ev.text.trim() !== '') {
            justTranscribedRef.current = true;
            onTranscribed(ev.text.trim());
          }
        } else if (ev.type === 'end') {
          setLiveListening(false);
        } else if (ev.type === 'error') {
          setLiveListening(false);
          setStatusError(ev.failure.message);
        }
      });
    } catch (err: unknown) {
      setLiveListening(false);
      setStatusError(
        err instanceof Error ? err.message : 'Live speech transcription is unavailable.',
      );
    }
  }, [language, liveListening, liveTranscript, onTranscribed]);

  const effectiveError = recorder.error ?? statusError;
  useEffect(() => {
    if (onStateChange == null) {
      return;
    }
    if (transcribing) {
      onStateChange('transcribing');
    } else if (effectiveError != null) {
      onStateChange('error');
    } else if (recorder.state === 'idle' && justTranscribedRef.current) {
      justTranscribedRef.current = false;
    } else {
      onStateChange(recorder.state);
    }
  }, [onStateChange, transcribing, effectiveError, recorder.state]);

  const handleTranscribe = useCallback(async () => {
    if (recorder.audio == null || transcribing) {
      return;
    }
    setTranscribing(true);
    setStatusError(null);
    try {
      if (transcribeOverride != null) {
        const res = await transcribeOverride(scope, recorder.audio, language);
        if (res.ok && res.text != null) {
          justTranscribedRef.current = true;
          await recorder.discard();
          setTranscribing(false);
          onTranscribed(res.text);
        } else {
          setStatusError(res.error ?? 'Transcription failed.');
        }
        return;
      }

      const res = await transcribeRecordedAudio(scope, recorder.audio, language);
      if (res.ok && res.result != null) {
        justTranscribedRef.current = true;
        await recorder.discard();
        setTranscribing(false);
        onTranscribed(res.result.text);
      } else {
        setStatusError(res.error ?? 'Transcription failed.');
      }
    } finally {
      setTranscribing(false);
    }
  }, [recorder, transcribing, transcribeOverride, scope, language, onTranscribed]);

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: tokens.surface,
          borderColor:
            recorder.state === 'recording'
              ? tokens.semanticDanger
              : recorder.state === 'paused'
                ? tokens.semanticWarning
                : tokens.hairline,
        },
      ]}
    >
      <View style={styles.topRow}>
        <View style={styles.titleRow}>
          <Icon name="mic" size={14} color={tokens.textSecondary} />
          <Text variant="labelSm" color="secondary">
            Voice note
          </Text>
        </View>
        <View style={styles.langRow}>
          {LANGUAGES.map(l => (
            <Chip
              key={l.code}
              label={l.label}
              role="radio"
              selected={l.code === language}
              onPress={() => setLanguage(l.code)}
            />
          ))}
        </View>
      </View>

      {availability.kind === 'device_only' && (
        <View style={styles.controlsRow}>
          <Text variant="bodySm" color="secondary" style={styles.flexOne}>
            {availability.message}
          </Text>
          {liveSupported && (
            <Button
              label={liveListening ? 'Finish dictation' : 'Live dictate'}
              icon={liveListening ? 'stop' : 'mic'}
              size="sm"
              variant={liveListening ? 'destructive' : 'secondary'}
              disabled={disabled}
              onPress={() => void handleToggleLiveDictate()}
            />
          )}
        </View>
      )}

      {availability.kind === 'cloud' && recorder.state === 'idle' && !transcribing && (
        <View style={styles.controlsRow}>
          <Button
            label={recorder.recorderAvailable ? 'Record voice' : 'Mic unavailable'}
            icon="mic"
            size="sm"
            variant="secondary"
            disabled={disabled || !recorder.recorderAvailable || liveListening}
            onPress={() => {
              setStatusError(null);
              void recorder.start();
            }}
          />
          {liveSupported && (
            <Button
              label={liveListening ? 'Finish dictation' : 'Live dictate'}
              icon={liveListening ? 'stop' : 'sparkles'}
              size="sm"
              variant={liveListening ? 'destructive' : 'secondary'}
              disabled={disabled}
              onPress={() => void handleToggleLiveDictate()}
            />
          )}
          <Button
            label={recorder.pickerAvailable ? 'Upload audio' : 'File picker unavailable'}
            icon="upload"
            size="sm"
            variant="ghost"
            disabled={disabled || !recorder.pickerAvailable || liveListening}
            onPress={() => {
              setStatusError(null);
              void recorder.pickFile();
            }}
          />
        </View>
      )}

      {liveListening && (
        <View style={styles.recStatus} accessibilityLiveRegion="polite">
          <Icon name="mic" size={14} color={tokens.brandPrimary} />
          <Text variant="bodySm" color="primary" style={styles.flexOne}>
            {liveTranscript !== '' ? liveTranscript : 'Listening for speech…'}
          </Text>
        </View>
      )}

      {(recorder.state === 'recording' || recorder.state === 'paused') && !transcribing && (
        <View style={styles.controlsRow}>
          <View style={styles.recStatus} accessibilityLiveRegion="polite">
            <Icon
              name={recorder.state === 'recording' ? 'mic' : 'pause'}
              size={14}
              color={recorder.state === 'recording' ? tokens.semanticDanger : tokens.semanticWarning}
            />
            <Text variant="labelMd" color={recorder.state === 'recording' ? 'danger' : 'warning'}>
              {recorder.state === 'recording' ? 'Recording' : 'Paused'}
            </Text>
            <Text variant="numericTabular" color={recorder.state === 'recording' ? 'danger' : 'warning'}>
              {formatSeconds(recorder.elapsedSeconds)}
            </Text>
          </View>
          {recorder.state === 'recording' ? (
            <Button label="Pause" icon="pause" size="sm" variant="secondary" onPress={() => void recorder.pause()} />
          ) : (
            <Button label="Resume" icon="play" size="sm" variant="secondary" onPress={() => void recorder.resume()} />
          )}
          <Button label="Stop" icon="stop" size="sm" variant="primary" onPress={() => void recorder.stop()} />
          <Button
            label="Cancel"
            icon="trash"
            size="sm"
            variant="ghost"
            onPress={() => {
              setStatusError(null);
              void recorder.discard();
            }}
          />
        </View>
      )}

      {availability.kind === 'cloud' && recorder.state === 'idle' && !transcribing && (
        <Text variant="bodySm" color="secondary">
          Text appears after you stop recording.{availability.disclosure != null ? ` ${availability.disclosure}` : ''}
        </Text>
      )}

      {transcribing && (
        <View style={styles.transcribingRow} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={tokens.brandPrimary} />
          <Text variant="labelMd" color="primary" style={styles.flexOne}>
            Transcribing voice note...
          </Text>
          <Text variant="monoSm" color="muted">
            {recorder.audio != null ? formatSeconds(recorder.audio.durationSeconds) : ''}
          </Text>
        </View>
      )}

      {recorder.state === 'recorded' && recorder.audio != null && !transcribing && (
        <View style={styles.controlsRow}>
          <Text variant="bodySm" color="secondary" style={styles.flexOne} numberOfLines={1}>
            {recorder.audio.fileName} ({formatSeconds(recorder.audio.durationSeconds)})
          </Text>
          {statusError == null ? (
            <Button
              label="Transcribe"
              icon="sparkles"
              size="sm"
              variant="primary"
              onPress={() => void handleTranscribe()}
            />
          ) : (
            <Button
              label="Retry"
              icon="refresh"
              size="sm"
              variant="secondary"
              onPress={() => void handleTranscribe()}
            />
          )}
          <Button
            label="Discard"
            icon="trash"
            size="sm"
            variant="ghost"
            onPress={() => {
              setStatusError(null);
              void recorder.discard();
            }}
          />
        </View>
      )}

      {effectiveError != null && (
        <View style={styles.errorRow} accessibilityLiveRegion="polite">
          <Icon name="alert" size={14} color={tokens.semanticDanger} />
          <Text variant="bodySm" color="danger" style={styles.flexOne}>
            {effectiveError}
          </Text>
          {recorder.error != null && recorder.state === 'idle' && recorder.recorderAvailable && (
            <Button
              label="Retry"
              icon="refresh"
              size="sm"
              variant="ghost"
              onPress={() => void recorder.start()}
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  langRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  transcribingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  recStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  flexOne: {flex: 1},
});
