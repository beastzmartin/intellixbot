/**
 * Voice Capture Bar for AI Task Creator and Idea Capture.
 *
 * Uses native AudioRecorderAdapter / AudioFilePickerAdapter when linked,
 * surfaces explicit honest unavailability when native audio binaries are absent,
 * and sends audio solely through the backend transcription endpoint.
 */

import React, {useCallback, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {Icon} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import type {RecordedAudioPayload} from '../../../infrastructure/audio';
import type {ConfirmedScope} from '../../workspaces/types';
import {useVoiceRecorder} from '../recording/useVoiceRecorder';
import {transcribeRecordedAudio} from '../transcription/transcriptionService';
import {fetchVoiceCapabilities, languageChips, voiceAvailability, type VoiceCapabilities} from '../voice/voiceCapabilities';

interface Props {
  scope: ConfirmedScope;
  limits: {maxAudioBytes: number; maxAudioSeconds: number};
  disabled?: boolean;
  onTranscribed: (text: string) => void;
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
          onTranscribed(res.text);
          await recorder.discard();
        } else {
          setStatusError(res.error ?? 'Transcription failed.');
        }
        return;
      }

      const res = await transcribeRecordedAudio(scope, recorder.audio, language);
      if (res.ok && res.result != null) {
        onTranscribed(res.result.text);
        await recorder.discard();
      } else {
        setStatusError(res.error ?? 'Transcription failed.');
      }
    } finally {
      setTranscribing(false);
    }
  }, [recorder, transcribing, transcribeOverride, scope, language, onTranscribed]);

  return (
    <View style={[styles.container, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
      <View style={styles.topRow}>
        <Text variant="labelSm" color="secondary">
          Voice note
        </Text>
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
        <Text variant="bodySm" color="secondary">
          {availability.message}
        </Text>
      )}

      {availability.kind === 'cloud' && recorder.state === 'idle' && (
        <View style={styles.controlsRow}>
          <Button
            label={recorder.recorderAvailable ? 'Record voice' : 'Mic unavailable'}
            icon="mic"
            size="sm"
            variant="secondary"
            disabled={disabled || !recorder.recorderAvailable}
            onPress={() => void recorder.start()}
          />
          <Button
            label={recorder.pickerAvailable ? 'Upload audio' : 'File picker unavailable'}
            icon="upload"
            size="sm"
            variant="ghost"
            disabled={disabled || !recorder.pickerAvailable}
            onPress={() => void recorder.pickFile()}
          />
        </View>
      )}

      {(recorder.state === 'recording' || recorder.state === 'paused') && (
        <View style={styles.controlsRow}>
          <View style={styles.recStatus}>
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
          <Button label="Cancel" size="sm" variant="ghost" onPress={() => void recorder.discard()} />
        </View>
      )}

      {availability.kind === 'cloud' && recorder.state === 'idle' && (
        <Text variant="bodySm" color="secondary">
          Text appears after you stop recording.{availability.disclosure != null ? ` ${availability.disclosure}` : ''}
        </Text>
      )}

      {recorder.state === 'recorded' && recorder.audio != null && (
        <View style={styles.controlsRow}>
          <Text variant="bodySm" color="secondary" style={styles.flexOne} numberOfLines={1}>
            {recorder.audio.fileName} ({formatSeconds(recorder.audio.durationSeconds)})
          </Text>
          <Button
            label="Transcribe"
            size="sm"
            variant="primary"
            loading={transcribing}
            onPress={() => void handleTranscribe()}
          />
          <Button
            label="Discard"
            size="sm"
            variant="ghost"
            disabled={transcribing}
            onPress={() => void recorder.discard()}
          />
        </View>
      )}

      {(recorder.error ?? statusError) != null && (
        <Text variant="bodySm" color="danger">
          {recorder.error ?? statusError}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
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
  recStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  flexOne: {flex: 1},
});
