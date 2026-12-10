/**
 * Reusable Contextual AI Text Action Menu & Result Review Modal.
 *
 * Designed for use across Tasks, Comments, Ideas, and upcoming Part 9 modules
 * (Reports, Analytics, Dashboards). Calls server-authoritative /ai/rewrite,
 * /ai/summarize, and /ai/translate endpoints and requires explicit confirmation
 * before applying proposed edits to user text.
 */

import React, {useCallback, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {Sheet} from '../../../design/components/Sheet';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {runAiRewrite, runAiSummarize, runAiTranslate} from '../api/aiApi';

export type ContextualAiOperation =
  | 'improve'
  | 'shorten'
  | 'expand'
  | 'fix_grammar'
  | 'summarize'
  | 'translate_hi';

const OPERATIONS: ReadonlyArray<{key: ContextualAiOperation; label: string}> = [
  {key: 'improve', label: 'Improve'},
  {key: 'shorten', label: 'Shorten'},
  {key: 'expand', label: 'Expand'},
  {key: 'fix_grammar', label: 'Grammar'},
  {key: 'summarize', label: 'Summarize'},
  {key: 'translate_hi', label: 'Translate (Hinglish)'},
];

interface Props {
  scope: ConfirmedScope;
  text: string;
  disabled?: boolean | undefined;
  onApply: (nextText: string) => void;
}

export function AiTextActionMenu({
  scope,
  text,
  disabled = false,
  onApply,
}: Props): React.JSX.Element | null {
  const tokens = useTheme();
  const canUseAi = useCapability('ai.use', scope) === 'allowed';
  const [activeOp, setActiveOp] = useState<ContextualAiOperation | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [proposedText, setProposedText] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);

  const executeOp = useCallback(
    async (op: ContextualAiOperation) => {
      const trimmed = text.trim();
      if (trimmed === '' || busy || disabled) {
        return;
      }
      setActiveOp(op);
      setBusy(true);
      setErrorText(null);
      try {
        const write =
          op === 'summarize'
            ? await runAiSummarize(scope, {text: trimmed})
            : op === 'translate_hi'
              ? await runAiTranslate(scope, {text: trimmed, targetLanguage: 'hinglish'})
              : await runAiRewrite(scope, {text: trimmed, mode: op});

        if (!write.stillCurrent) {
          return;
        }
        if (write.result.ok) {
          const d = write.result.data;
          const resultStr = d.text ?? d.summary ?? d.translation ?? '';
          if (resultStr.trim() === '') {
            setErrorText('AI returned an empty response. Your original text was preserved.');
            return;
          }
          setProposedText(resultStr);
          setReviewOpen(true);
        } else {
          setErrorText(write.result.problem.detail ?? 'AI request failed.');
        }
      } finally {
        setBusy(false);
      }
    },
    [text, busy, disabled, scope],
  );

  if (!canUseAi || text.trim() === '') {
    return null;
  }

  return (
    <View style={styles.wrapper}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {OPERATIONS.map(op => {
          const isRunning = busy && activeOp === op.key;
          return (
            <Chip
              key={op.key}
              label={isRunning ? 'Running...' : op.label}
              disabled={busy || disabled}
              accessibilityLabel={`AI ${op.label}`}
              onPress={() => void executeOp(op.key)}
            />
          );
        })}
      </ScrollView>

      {errorText != null && (
        <Text variant="bodySm" color="danger">
          {errorText}
        </Text>
      )}

      {reviewOpen && (
        <Sheet
          title="Review AI suggestion"
          onClose={() => setReviewOpen(false)}
          maxHeight="90%"
          footer={
            <View style={styles.modalActions}>
              <Button
                label="Regenerate"
                variant="secondary"
                loading={busy}
                onPress={() => {
                  if (activeOp != null) {
                    void executeOp(activeOp);
                  }
                }}
              />
              <Button
                label="Apply to field"
                variant="primary"
                onPress={() => {
                  onApply(proposedText);
                  setReviewOpen(false);
                }}
              />
            </View>
          }
        >
          <View style={styles.modalBody}>
            <Text variant="labelSm" color="secondary">
              Original text (preserved until applied)
            </Text>
            <View style={[styles.compareBox, {backgroundColor: tokens.canvas, borderColor: tokens.hairline}]}>
              <Text variant="bodySm" color="secondary">
                {text}
              </Text>
            </View>

            <TextField
              label="Proposed result (editable)"
              value={proposedText}
              onChangeText={setProposedText}
              multiline
            />
          </View>
        </Sheet>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {gap: spacing.xs, marginTop: spacing.xs},
  chipRow: {flexDirection: 'row', gap: spacing.xs, paddingVertical: 2},
  modalBody: {padding: spacing.base, gap: spacing.md},
  compareBox: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  modalActions: {gap: spacing.sm},
});
