/**
 * Reusable Contextual AI Text Action Menu & Result Review Modal.
 *
 * Designed for use across Tasks, Comments, Ideas, and upcoming Part 9 modules
 * (Reports, Analytics, Dashboards). Calls server-authoritative /ai/rewrite,
 * /ai/summarize, and /ai/translate endpoints and requires explicit confirmation
 * before applying proposed edits to user text.
 */

import React, {useCallback, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, TextInput, View, } from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Modal} from '../../../design/components/Modal';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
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
            <Pressable
              key={op.key}
              disabled={busy || disabled}
              onPress={() => void executeOp(op.key)}
              style={[
                styles.chip,
                {
                  borderColor: tokens.borderDefault,
                  backgroundColor: tokens.surfaceElevated,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel={`AI ${op.label}`}
            >
              <Text variant="labelSm" color="brand">
                {isRunning ? 'Running...' : op.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {errorText != null && (
        <Text variant="bodySm" color="danger">
          {errorText}
        </Text>
      )}

      <Modal
        visible={reviewOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setReviewOpen(false)}
      >
        <View style={[styles.modalContainer, {backgroundColor: tokens.canvas}]}>
          <View style={[styles.modalHeader, {borderBottomColor: tokens.hairline}]}>
            <Pressable onPress={() => setReviewOpen(false)} accessibilityRole="button">
              <Text variant="bodyMd" color="secondary">
                Discard
              </Text>
            </Pressable>
            <Text variant="headingSm">Review AI suggestion</Text>
            <Pressable
              onPress={() => {
                onApply(proposedText);
                setReviewOpen(false);
              }}
              accessibilityRole="button"
            >
              <Text variant="labelMd" color="brand">
                Apply
              </Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.modalBody} keyboardShouldPersistTaps="handled">
            <Text variant="labelSm" color="secondary">
              Original text (preserved until applied)
            </Text>
            <View style={[styles.compareBox, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
              <Text variant="bodySm" color="secondary">
                {text}
              </Text>
            </View>

            <Text variant="labelSm" color="secondary">
              Proposed result (editable)
            </Text>
            <TextInput
              value={proposedText}
              onChangeText={setProposedText}
              multiline
              style={[
                styles.editor,
                {
                  color: tokens.textPrimary,
                  backgroundColor: tokens.surface,
                  borderColor: tokens.borderDefault,
                },
              ]}
            />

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
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {gap: spacing.xs, marginTop: spacing.xs},
  chipRow: {flexDirection: 'row', gap: spacing.xs},
  chip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  modalContainer: {flex: 1},
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
    borderBottomWidth: hairlineWidth,
  },
  modalBody: {padding: spacing.base, gap: spacing.md},
  compareBox: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  editor: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 140,
    textAlignVertical: 'top',
    fontFamily: fontFamilies.sansRegular,
    fontSize: 14,
  },
  modalActions: {gap: spacing.sm},
});
