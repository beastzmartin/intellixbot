/**
 * AI Assistant hub (Mobile Part 13).
 *
 *  - Ask about my work (read-only lookups as the caller; AiAskScreen)
 *  - Voice & AI Task Creator
 *  - Writing assistant: generate, summarise, rewrite (the server's eight modes) and translate, with the
 *    original next to the result; the person accepts by copying/sharing, nothing is saved anywhere
 *  - AI usage, credits, limits and unavailable features, exactly as GET /ai/billing returns them
 *    (no provider costs, keys or local prices)
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useState} from 'react';
import {ScrollView, Share, StyleSheet, View} from 'react-native';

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
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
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
import {aiBillingRows, limitText, unavailableFeatures} from '../services/aiBillingSummary';
import {aiErrorView} from '../services/aiErrors';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'AiAssistant'>;

type ToolMode = 'generate' | 'summarize' | 'rewrite' | 'translate';
export type RewriteMode = 'improve' | 'expand' | 'shorten' | 'fix_grammar' | 'formal' | 'friendly' | 'simplify' | 'bulletize';

export const REWRITE_OPTIONS: ReadonlyArray<{mode: RewriteMode; label: string}> = [
  {mode: 'improve', label: 'Improve'},
  {mode: 'shorten', label: 'Shorten'},
  {mode: 'expand', label: 'Expand'},
  {mode: 'fix_grammar', label: 'Fix grammar'},
  {mode: 'formal', label: 'Professional'},
  {mode: 'friendly', label: 'Friendly'},
  {mode: 'simplify', label: 'Simplify'},
  {mode: 'bulletize', label: 'Bullet points'},
];

const TOOL_LABEL: Record<ToolMode, string> = {generate: 'Write', summarize: 'Summarise', rewrite: 'Rewrite', translate: 'Translate'};
const TOOL_PLACEHOLDER: Record<ToolMode, string> = {
  generate: 'Describe what to write, e.g. an announcement about Friday’s early close',
  summarize: 'Paste the text to summarise',
  rewrite: 'Paste the text to rewrite. Facts you give are kept.',
  translate: 'Paste the text to translate',
};
const LANGUAGES = ['English', 'Hindi', 'Hinglish', 'Bengali'];

export function AiAssistantScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canUse = useCapability('ai.use', scope) === 'allowed';
  const canRead = useCapability('ai.read', scope) === 'allowed';
  const canCreateTasks = useCapability('ai.tasks', scope) === 'allowed';

  const [mode, setMode] = useState<ToolMode>('rewrite');
  const [rewriteMode, setRewriteMode] = useState<RewriteMode>('improve');
  const [input, setInput] = useState('');
  const [targetLanguage, setTargetLanguage] = useState('Hindi');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{original: string; text: string; keyPoints: ReadonlyArray<string>} | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [creditsOpen, setCreditsOpen] = useState(false);

  const overview = useScopedQuery({
    scope,
    key: ['ai', 'overview'],
    enabled: canUse || canRead,
    load: useCallback((signal: AbortSignal) => fetchWorkspaceAiOverview(scope, signal), [scope]),
  });

  // Readable by members with AI access; the server decides and may refuse.
  const billing = useScopedQuery({
    scope,
    key: ['ai', 'billing'],
    enabled: canUse || canRead,
    load: useCallback((signal: AbortSignal) => fetchWorkspaceAiBilling(scope, signal), [scope]),
  });

  const maxChars = overview.data?.limits?.maxInputChars ?? null;

  const handleRun = useCallback(async () => {
    const trimmed = input.trim();
    if (trimmed === '' || running) {
      return;
    }
    setRunning(true);
    setErrorText(null);
    setResult(null);
    try {
      const write =
        mode === 'generate'
          ? await runAiGenerate(scope, {instruction: trimmed})
          : mode === 'summarize'
            ? await runAiSummarize(scope, {text: trimmed})
            : mode === 'rewrite'
              ? await runAiRewrite(scope, {text: trimmed, mode: rewriteMode})
              : await runAiTranslate(scope, {text: trimmed, targetLanguage});

      if (!write.stillCurrent) {
        return;
      }
      if (write.result.ok) {
        const d = write.result.data;
        setResult({original: trimmed, text: d.text ?? d.summary ?? d.translation ?? '', keyPoints: d.keyPoints ?? []});
        billing.refresh();
      } else {
        setErrorText(aiErrorView(write.result.problem).message);
      }
    } finally {
      setRunning(false);
    }
  }, [input, running, mode, scope, rewriteMode, targetLanguage, billing]);

  if (!canUse && !canRead) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="Your role does not include AI Assistant access." />
      </View>
    );
  }

  const aiAvailable = overview.data?.available !== false;
  const tooLong = maxChars != null && input.trim().length > maxChars;
  const blocked = unavailableFeatures(billing.data);

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
        <View style={styles.rowBetween}>
          <Text variant="headingSm" style={styles.flexText} numberOfLines={1}>
            {`AI in ${scope.workspaceName}`}
          </Text>
          <View style={styles.statusActions}>
            {billing.data != null && <IconButton icon="sliders" label="AI usage, credits and limits" onPress={() => setCreditsOpen(true)} />}
            <StatusTag label={aiAvailable ? 'Available' : 'Unavailable'} semantic={aiAvailable ? 'success' : 'warning'} />
          </View>
        </View>
        {overview.data?.reason != null && (
          <Text variant="bodySm" color="secondary">
            {overview.data.reason}
          </Text>
        )}
        {!online && (
          <Text variant="bodySm" color="secondary">
            You are offline. AI needs a connection.
          </Text>
        )}
      </View>

      {canUse && (
        <Button label="Ask about my work" icon="message" size="lg" variant="secondary" disabled={!aiAvailable} onPress={() => navigation.navigate('AiAsk')} />
      )}
      {canCreateTasks && (
        <Button label="Voice & AI Task Creator" icon="mic" size="lg" disabled={!aiAvailable} onPress={() => navigation.navigate('AiTaskCreator')} />
      )}

      {canUse && (
        <View style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
          <Text variant="headingSm">Writing assistant</Text>
          <View style={styles.modeRow} accessibilityRole="radiogroup" accessibilityLabel="Writing tool">
            {(['rewrite', 'summarize', 'translate', 'generate'] as const).map(m => (
              <Chip key={m} label={TOOL_LABEL[m]} role="radio" selected={m === mode} onPress={() => setMode(m)} />
            ))}
          </View>

          {mode === 'rewrite' && (
            <View style={styles.modeRow} accessibilityRole="radiogroup" accessibilityLabel="Rewrite style">
              {REWRITE_OPTIONS.map(o => (
                <Chip key={o.mode} label={o.label} role="radio" selected={o.mode === rewriteMode} onPress={() => setRewriteMode(o.mode)} />
              ))}
            </View>
          )}

          {mode === 'translate' && (
            <>
              <View style={styles.modeRow} accessibilityRole="radiogroup" accessibilityLabel="Target language">
                {LANGUAGES.map(l => (
                  <Chip key={l} label={l} role="radio" selected={l === targetLanguage} onPress={() => setTargetLanguage(l)} />
                ))}
              </View>
              <TextField label="Or another language" value={targetLanguage} onChangeText={setTargetLanguage} placeholder="e.g. Tamil, Spanish" />
            </>
          )}

          <TextField
            value={input}
            onChangeText={setInput}
            placeholder={TOOL_PLACEHOLDER[mode]}
            multiline
            accessibilityLabel="Text for the writing assistant"
            error={tooLong ? `Keep it under ${maxChars ?? 0} characters.` : null}
          />

          <Button
            label={TOOL_LABEL[mode]}
            loading={running}
            disabled={!online || !aiAvailable || input.trim() === '' || tooLong || (mode === 'translate' && targetLanguage.trim() === '')}
            onPress={() => void handleRun()}
          />

          {errorText != null && (
            <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
              {errorText}
            </Text>
          )}

          {result != null && (
            <View style={styles.compare}>
              {mode !== 'generate' && (
                <View style={[styles.outputBox, {backgroundColor: tokens.canvas}]}>
                  <Text variant="labelSm" color="secondary">
                    Original
                  </Text>
                  <Text variant="bodySm" color="secondary" selectable>
                    {result.original}
                  </Text>
                </View>
              )}
              <View style={[styles.outputBox, {backgroundColor: tokens.canvas}]}>
                <View style={styles.rowBetween}>
                  <Text variant="labelSm" color="secondary">
                    AI result · review before using
                  </Text>
                  <IconButton icon="share" label="Copy or share result" onPress={() => void Share.share({message: result.text}).catch(() => undefined)} />
                </View>
                <Text variant="bodyMd" selectable>
                  {result.text}
                </Text>
                {result.keyPoints.map(k => (
                  <Text key={k} variant="bodySm" selectable>
                    {`• ${k}`}
                  </Text>
                ))}
              </View>
              <View style={styles.rowEnd}>
                <Button
                  label="Edit result"
                  variant="ghost"
                  size="sm"
                  onPress={() => {
                    setInput(result.text);
                    setResult(null);
                  }}
                />
                <Button label="Discard" variant="ghost" size="sm" onPress={() => setResult(null)} />
              </View>
            </View>
          )}
        </View>
      )}

      {creditsOpen && billing.data != null && (
        <Sheet title="AI usage & credits" subtitle="From this workspace’s AI billing" onClose={() => setCreditsOpen(false)}>
          <View style={styles.sheetBody}>
            {aiBillingRows(billing.data).map(r => (
              <View key={r.label} style={styles.rowBetween}>
                <Text variant="bodyMd" color="secondary">
                  {r.label}
                </Text>
                <Text variant="labelMd">{r.value}</Text>
              </View>
            ))}
            {(billing.data.limits ?? []).length > 0 && (
              <>
                <Text variant="labelSm" color="secondary">
                  Limits
                </Text>
                {(billing.data.limits ?? []).map(l => (
                  <View key={l.id} style={styles.rowBetween}>
                    <Text variant="bodySm" color="secondary" style={styles.flexText}>
                      {l.name ?? l.metric}
                    </Text>
                    <Text variant="bodySm">{limitText(l)}</Text>
                  </View>
                ))}
              </>
            )}
            {blocked.length > 0 && (
              <>
                <Text variant="labelSm" color="secondary">
                  Not available here
                </Text>
                {blocked.map(f => (
                  <Text key={f.label} variant="bodySm" color="secondary">
                    {`${f.label}: ${f.reason}`}
                  </Text>
                ))}
              </>
            )}
            <Text variant="caption" color="muted">
              Credits are added from Billing on the web. Prices are set by the platform, not this app.
            </Text>
          </View>
        </Sheet>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {
    padding: spacing.base,
    gap: spacing.md,
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  card: {borderRadius: radius.md, padding: spacing.base, gap: spacing.sm},
  rowBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm},
  rowEnd: {flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.xs},
  statusActions: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  modeRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  compare: {gap: spacing.sm},
  outputBox: {borderRadius: radius.md, padding: spacing.md, gap: spacing.xs},
  sheetBody: {padding: spacing.base, gap: spacing.md},
  flexText: {flex: 1},
});
