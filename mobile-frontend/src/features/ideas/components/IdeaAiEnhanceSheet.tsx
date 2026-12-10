/**
 * AI-Powered Idea Enhancement Sheet.
 *
 * Supports Improve, Expand, Summarize, Alternatives, Feasibility, Action Plan,
 * Discussion Summary, and Similar Ideas.
 * Enforces explicit confirmation before overwriting an idea, lets users compare
 * original vs enhanced text, edit manually, regenerate, or discard.
 */

import React, {useCallback, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {Sheet} from '../../../design/components/Sheet';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  fetchIdeaDiscussionSummary,
  findSimilarIdeas,
  runIdeaAiAction,
  updateIdea,
} from '../api/ideasApi';
import type {IdeaAiAction, IdeaItem} from '../types';

interface Props {
  scope: ConfirmedScope;
  visible: boolean;
  idea: IdeaItem;
  onClose: () => void;
  onApplied: () => void;
}

const ACTIONS: ReadonlyArray<{key: IdeaAiAction; label: string}> = [
  {key: 'improve', label: 'Improve'},
  {key: 'expand', label: 'Expand'},
  {key: 'summarize', label: 'Summarize'},
  {key: 'alternatives', label: 'Alternatives'},
  {key: 'feasibility', label: 'Feasibility'},
  {key: 'action_plan', label: 'Action plan'},
];

function formatAiValue(value: unknown, depth = 0): string {
  if (value == null) {
    return '';
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value
      .map(item => {
        const text = formatAiValue(item, depth + 1);
        return text !== '' ? `• ${text}` : '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (typeof value === 'object') {
    const indent = '  '.repeat(depth);
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => {
        const formatted = formatAiValue(v, depth + 1);
        if (formatted === '') {
          return '';
        }
        const label = k.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()).trim();
        return formatted.includes('\n') ? `${indent}${label}:\n${formatted}` : `${indent}${label}: ${formatted}`;
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function formatActionResult(action: IdeaAiAction, result: Record<string, unknown>): string {
  if (action === 'improve') {
    const title = typeof result.title === 'string' ? result.title : '';
    const desc = typeof result.description === 'string' ? result.description : '';
    return `${title}\n\n${desc}`.trim();
  }
  if (action === 'expand' && typeof result.description === 'string') {
    return result.description;
  }
  if (action === 'summarize') {
    const sum = typeof result.summary === 'string' ? result.summary : '';
    const pts = Array.isArray(result.keyPoints)
      ? result.keyPoints.map(p => `• ${String(p)}`).join('\n')
      : '';
    return [sum, pts].filter(Boolean).join('\n\n');
  }
  return formatAiValue(result);
}

export function IdeaAiEnhanceSheet({
  scope,
  visible,
  idea,
  onClose,
  onApplied,
}: Props): React.JSX.Element | null {
  const tokens = useTheme();
  const [selectedAction, setSelectedAction] = useState<IdeaAiAction>('improve');
  const [note, setNote] = useState('');
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [proposedTitle, setProposedTitle] = useState<string | null>(null);
  const [proposedText, setProposedText] = useState<string | null>(null);
  const [sourceUpdatedAt, setSourceUpdatedAt] = useState<string | null>(null);
  const [canApply, setCanApply] = useState(false);
  const [extraInfo, setExtraInfo] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const runAction = useCallback(
    async (regenerate = false) => {
      if (running) {
        return;
      }
      setRunning(true);
      setErrorText(null);
      setExtraInfo(null);
      try {
        const trimmedNote = note.trim();
        const write = await runIdeaAiAction(scope, {
          action: selectedAction,
          ideaId: idea.id,
          ...(trimmedNote !== '' ? {note: trimmedNote} : {}),
          regenerate,
        });
        if (!write.stillCurrent) {
          return;
        }
        if (write.result.ok) {
          const data = write.result.data;
          setCanApply(data.canApply);
          setSourceUpdatedAt(data.source?.updatedAt ?? null);
          const formatted = formatActionResult(selectedAction, data.result);
          if (selectedAction === 'improve' && typeof data.result.title === 'string') {
            setProposedTitle(data.result.title);
            setProposedText(
              typeof data.result.description === 'string' ? data.result.description : formatted,
            );
          } else {
            setProposedTitle(null);
            setProposedText(formatted);
          }
        } else {
          setErrorText(write.result.problem.detail ?? 'AI enhancement failed.');
        }
      } finally {
        setRunning(false);
      }
    },
    [running, scope, selectedAction, idea.id, note],
  );

  const handleDiscussionSummary = useCallback(async () => {
    if (running) {
      return;
    }
    setRunning(true);
    setErrorText(null);
    setProposedText(null);
    try {
      const write = await fetchIdeaDiscussionSummary(scope, idea.id);
      if (write.stillCurrent && write.result.ok) {
        const d = write.result.data;
        if (d.summary == null) {
          setExtraInfo(`No comments yet (${d.counts.votes} votes).`);
        } else {
          setExtraInfo(
            `Sentiment: ${d.summary.sentiment}\n${d.summary.summary}\n(${d.counts.comments} comments, ${d.counts.participants} participants)`,
          );
        }
      } else if (write.stillCurrent && !write.result.ok) {
        setErrorText(write.result.problem.detail ?? 'Could not summarize discussion.');
      }
    } finally {
      setRunning(false);
    }
  }, [running, scope, idea.id]);

  const handleSimilar = useCallback(async () => {
    if (running) {
      return;
    }
    setRunning(true);
    setErrorText(null);
    setProposedText(null);
    try {
      const write = await findSimilarIdeas(scope, idea.id, true);
      if (write.stillCurrent && write.result.ok) {
        const items = write.result.data.items;
        setExtraInfo(
          items.length === 0
            ? 'No similar visible ideas found.'
            : items.map(x => `• ${x.title} (${x.relation ?? 'RELATED'}) — ${x.reason ?? ''}`).join('\n'),
        );
      } else if (write.stillCurrent && !write.result.ok) {
        setErrorText(write.result.problem.detail ?? 'Could not search similar ideas.');
      }
    } finally {
      setRunning(false);
    }
  }, [running, scope, idea.id]);

  const handleConfirmApply = useCallback(async () => {
    if (proposedText == null || applying) {
      return;
    }
    if (sourceUpdatedAt != null && idea.updatedAt != null && sourceUpdatedAt !== idea.updatedAt) {
      setErrorText('The idea changed on the server while AI was generating. Please reload before applying.');
      return;
    }
    setApplying(true);
    setErrorText(null);
    try {
      const nextDescription =
        selectedAction === 'improve' || selectedAction === 'expand'
          ? proposedText
          : [idea.description ?? '', `### AI ${selectedAction.replace(/_/g, ' ')}\n${proposedText}`]
              .filter(Boolean)
              .join('\n\n');

      const write = await updateIdea(scope, idea.id, {
        ...(proposedTitle != null ? {title: proposedTitle} : {}),
        description: nextDescription,
      });
      if (write.stillCurrent && write.result.ok) {
        onApplied();
        onClose();
      } else if (write.stillCurrent && !write.result.ok) {
        setErrorText(write.result.problem.detail ?? 'Could not apply enhancement.');
      }
    } finally {
      setApplying(false);
    }
  }, [
    proposedText,
    applying,
    sourceUpdatedAt,
    idea,
    selectedAction,
    scope,
    proposedTitle,
    onApplied,
    onClose,
  ]);

  if (!visible) {
    return null;
  }

  return (
    <Sheet title="AI Idea Studio" onClose={onClose} maxHeight="90%">
      <View style={styles.body}>
        <View style={styles.chipRow}>
          {ACTIONS.map(a => (
            <Chip
              key={a.key}
              label={a.label}
              role="radio"
              selected={a.key === selectedAction}
              onPress={() => setSelectedAction(a.key)}
            />
          ))}
        </View>

        <TextField
          value={note}
          onChangeText={setNote}
          placeholder="Optional focus note for AI..."
        />

        <View style={styles.row}>
          <Button label="Run AI action" loading={running} style={styles.flexOne} onPress={() => void runAction(false)} />
          <Button label="Discussion" size="sm" variant="secondary" disabled={running} onPress={() => void handleDiscussionSummary()} />
          <Button label="Similar" size="sm" variant="secondary" disabled={running} onPress={() => void handleSimilar()} />
        </View>

        {errorText != null && (
          <Text variant="bodySm" color="danger">
            {errorText}
          </Text>
        )}

        {extraInfo != null && (
          <View style={[styles.compareBox, {borderColor: tokens.borderDefault, backgroundColor: tokens.canvas}]}>
            <Text variant="bodySm">{extraInfo}</Text>
          </View>
        )}

        {proposedText != null && (
          <View style={styles.compareWrap}>
            <View style={[styles.compareBox, {borderColor: tokens.borderDefault, backgroundColor: tokens.canvas}]}>
              <Text variant="labelSm" color="muted">
                Original
              </Text>
              <Text variant="bodySm" color="secondary">
                {idea.title}
                {idea.description != null ? `\n${idea.description}` : ''}
              </Text>
            </View>

            <Text variant="labelSm" color="secondary">
              Proposed enhancement (editable)
            </Text>
            {proposedTitle != null && (
              <TextField
                value={proposedTitle}
                onChangeText={setProposedTitle}
              />
            )}
            <TextField
              value={proposedText}
              onChangeText={setProposedText}
              multiline
            />

            <View style={styles.row}>
              {canApply && (
                <Button
                  label="Apply to idea"
                  loading={applying}
                  style={styles.flexOne}
                  onPress={() => void handleConfirmApply()}
                />
              )}
              <Button label="Regenerate" size="sm" variant="secondary" onPress={() => void runAction(true)} />
              <Button
                label="Discard"
                size="sm"
                variant="ghost"
                onPress={() => {
                  setProposedTitle(null);
                  setProposedText(null);
                }}
              />
            </View>
          </View>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {paddingHorizontal: spacing.base, gap: spacing.sm, paddingBottom: spacing.lg},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  row: {flexDirection: 'row', gap: spacing.sm, alignItems: 'center'},
  flexOne: {flex: 1},
  compareWrap: {gap: spacing.sm, marginTop: spacing.xs},
  compareBox: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 4,
  },
});
