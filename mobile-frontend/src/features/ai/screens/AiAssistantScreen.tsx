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
import {ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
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
  const [creditsOpen, setCreditsOpen] = useState(false);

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
          <View style={styles.statusActions}>
            {billing.data != null && (
              <IconButton
                icon="sliders"
                label="AI usage and credits"
                onPress={() => setCreditsOpen(true)}
              />
            )}
            <StatusTag
              label={aiAvailable ? 'Available' : 'Unavailable'}
              semantic={aiAvailable ? 'success' : 'warning'}
            />
          </View>
        </View>
        {overview.data?.reason != null && (
          <Text variant="bodySm" color="secondary">
            {overview.data.reason}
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
          <Text variant="headingSm">Quick AI writing assistant</Text>
          <View style={styles.modeRow}>
            {(['generate', 'summarize', 'rewrite', 'translate'] as const).map(m => (
              <Chip
                key={m}
                label={m.charAt(0).toUpperCase() + m.slice(1)}
                role="radio"
                selected={m === mode}
                onPress={() => setMode(m)}
              />
            ))}
          </View>

          {mode === 'translate' && (
            <TextField
              label="Target language"
              value={targetLanguage}
              onChangeText={setTargetLanguage}
              placeholder="e.g. hinglish, Hindi, Spanish"
            />
          )}

          <TextField
            value={input}
            onChangeText={setInput}
            placeholder="Enter prompt or text..."
            multiline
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

      {creditsOpen && billing.data != null && (
        <Sheet title="AI usage & credits" onClose={() => setCreditsOpen(false)}>
          <View style={styles.sheetBody}>
            <View style={styles.rowBetween}>
              <Text variant="bodyMd" color="secondary">
                Plan mode
              </Text>
              <Text variant="labelMd">
                {billing.data.billingMode ?? 'Managed'}
              </Text>
            </View>
            {billing.data.creditBalanceUsd != null && (
              <View style={styles.rowBetween}>
                <Text variant="bodyMd" color="secondary">
                  Credit balance
                </Text>
                <Text variant="numericTabular">
                  ${billing.data.creditBalanceUsd.toFixed(2)}
                </Text>
              </View>
            )}
            {billing.data.voiceMinutesRemaining != null && (
              <View style={styles.rowBetween}>
                <Text variant="bodyMd" color="secondary">
                  Voice transcription left
                </Text>
                <Text variant="numericTabular">
                  {billing.data.voiceMinutesRemaining} min
                </Text>
              </View>
            )}
          </View>
        </Sheet>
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
  statusActions: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  modeRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  outputBox: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  sheetBody: {padding: spacing.base, gap: spacing.base},
});
