/**
 * AI Assistant Hub Screen.
 *
 * Provides access to:
 *  - Voice & Natural Language Task Creation
 *  - Workspace AI Text Assistant (Generate / Summarize / Rewrite / Translate)
 *  - Read-only AI Usage & Credit Allowance telemetry (no provider costs or secrets)
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  fetchWorkspaceAiBilling,
  fetchWorkspaceAiOverview,
  runAiGenerate,
  runAiRewrite,
  runAiSummarize,
  runAiTranslate,
} from '../api/aiApi';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'AiAssistant'>;

type ToolMode = 'generate' | 'summarize' | 'rewrite' | 'translate';

export function AiAssistantScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canUse = useCapability('ai.use', scope) === 'allowed';
  const canRead = useCapability('ai.read', scope) === 'allowed';
  const canCreateTasks = useCapability('ai.tasks', scope) === 'allowed';

  const [mode, setMode] = useState<ToolMode>('generate');
  const [input, setInput] = useState('');
  const [targetLanguage, setTargetLanguage] = useState('hinglish');
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const overview = useScopedQuery({
    scope,
    key: ['ai', 'overview'],
    enabled: canUse || canRead,
    load: useCallback(signal => fetchWorkspaceAiOverview(scope, signal), [scope]),
  });

  const billing = useScopedQuery({
    scope,
    key: ['ai', 'billing'],
    enabled: canRead,
    load: useCallback(signal => fetchWorkspaceAiBilling(scope, signal), [scope]),
  });

  const handleRun = useCallback(async () => {
    const trimmed = input.trim();
    if (trimmed === '' || running) {
      return;
    }
    setRunning(true);
    setErrorText(null);
    setOutput(null);
    try {
      const write =
        mode === 'generate'
          ? await runAiGenerate(scope, {instruction: trimmed})
          : mode === 'summarize'
            ? await runAiSummarize(scope, {text: trimmed})
            : mode === 'rewrite'
              ? await runAiRewrite(scope, {text: trimmed, mode: 'improve'})
              : await runAiTranslate(scope, {text: trimmed, targetLanguage});

      if (!write.stillCurrent) {
        return;
      }
      if (write.result.ok) {
        const d = write.result.data;
        setOutput(d.text ?? d.summary ?? d.translation ?? '');
      } else {
        setErrorText(write.result.problem.detail ?? 'AI request failed.');
      }
    } finally {
      setRunning(false);
    }
  }, [input, running, mode, scope, targetLanguage]);

  if (!canUse && !canRead) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="Your role does not include AI Assistant access." />
      </View>
    );
  }

  const aiAvailable = overview.data?.available !== false && overview.data?.enabled !== false;

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
        <View style={styles.rowBetween}>
          <Text variant="headingSm">Workspace AI status</Text>
          <StatusTag
            label={aiAvailable ? 'Available' : 'Unavailable'}
            semantic={aiAvailable ? 'success' : 'warning'}
          />
        </View>
        {overview.data?.reason != null && (
          <Text variant="bodySm" color="secondary">
            {overview.data.reason}
          </Text>
        )}
        {billing.data != null && (
          <Text variant="bodySm" color="secondary" style={styles.mono}>
            Mode: {billing.data.billingMode ?? 'MANAGED'}
            {billing.data.creditBalanceUsd != null
              ? ` · Balance: $${billing.data.creditBalanceUsd.toFixed(2)}`
              : ''}
            {billing.data.voiceMinutesRemaining != null
              ? ` · Voice left: ${billing.data.voiceMinutesRemaining} min`
              : ''}
          </Text>
        )}
      </View>

      {canCreateTasks && (
        <Button
          label="Open Voice & AI Task Creator"
          size="lg"
          disabled={!aiAvailable}
          onPress={() => navigation.navigate('AiTaskCreator')}
        />
      )}

      {canUse && (
        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          <Text variant="headingSm">Quick AI Writing Assistant</Text>
          <View style={styles.modeRow}>
            {(['generate', 'summarize', 'rewrite', 'translate'] as const).map(m => {
              const active = m === mode;
              return (
                <Pressable
                  key={m}
                  onPress={() => setMode(m)}
                  style={[
                    styles.modeChip,
                    {
                      borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                      backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                    },
                  ]}
                >
                  <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                    {m.charAt(0).toUpperCase() + m.slice(1)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {mode === 'translate' && (
            <TextInput
              value={targetLanguage}
              onChangeText={setTargetLanguage}
              placeholder="Target language (e.g. hinglish, Hindi, Spanish)"
              placeholderTextColor={tokens.textMuted}
              style={[
                styles.langInput,
                {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
              ]}
            />
          )}

          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Enter prompt or text..."
            placeholderTextColor={tokens.textMuted}
            multiline
            style={[
              styles.textArea,
              {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
            ]}
          />

          <Button
            label="Run AI assistant"
            loading={running}
            disabled={!aiAvailable || input.trim() === ''}
            onPress={() => void handleRun()}
          />

          {errorText != null && (
            <Text variant="bodySm" color="danger">
              {errorText}
            </Text>
          )}

          {output != null && (
            <View style={[styles.outputBox, {borderColor: tokens.borderDefault, backgroundColor: tokens.canvas}]}>
              <Text variant="labelSm" color="secondary">
                Result
              </Text>
              <Text variant="bodyMd" selectable>
                {output}
              </Text>
            </View>
          )}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl']},
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.sm,
  },
  rowBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  mono: {fontFamily: fontFamilies.monoRegular, fontSize: 12},
  modeRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  modeChip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
  },
  langInput: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    height: 36,
    fontFamily: fontFamilies.sansRegular,
    fontSize: 13,
  },
  textArea: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 96,
    textAlignVertical: 'top',
    fontFamily: fontFamilies.sansRegular,
    fontSize: 14,
  },
  outputBox: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
});
