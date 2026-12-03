/**
 * Expandable AI Task Draft Card.
 *
 * Allows reviewing and editing title, description, priority, project, due date,
 * checklist, subtasks, and selective AI regeneration / assist with undo.
 */

import React, {useCallback, useState} from 'react';
import {Pressable, StyleSheet, TextInput, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {ConfirmedScope} from '../../workspaces/types';
import {regenerateAiTaskDraft, runAiTaskAssist} from '../api/aiApi';
import {summarizeDraft} from '../generation/taskDraftManager';
import type {AiTaskContext, DraftPriority, TaskDraft} from '../types';

interface Props {
  scope: ConfirmedScope;
  draft: TaskDraft;
  instruction: string;
  context: AiTaskContext;
  onChange: (updated: TaskDraft) => void;
  onRemove: () => void;
}

const PRIORITIES: ReadonlyArray<DraftPriority> = ['URGENT', 'HIGH', 'MEDIUM', 'LOW'];

export function AiDraftCard({
  scope,
  draft,
  instruction,
  context,
  onChange,
  onRemove,
}: Props): React.JSX.Element {
  const tokens = useTheme();
  const [expanded, setExpanded] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<TaskDraft | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const errorCount = draft.warnings.filter(w => w.severity === 'error').length;

  const runAssist = useCallback(
    async (action: 'improve' | 'expand' | 'shorten' | 'checklist' | 'subtasks') => {
      if (busyAction != null) {
        return;
      }
      setBusyAction(action);
      setActionError(null);
      setUndoStack(draft);
      try {
        const write = await runAiTaskAssist(scope, {
          action,
          title: draft.title,
          description: draft.description,
          text: draft.description || draft.title,
          existing: action === 'checklist' ? draft.checklist : undefined,
        });
        if (!write.stillCurrent) {
          return;
        }
        if (!write.result.ok) {
          setActionError(write.result.problem.detail ?? 'AI assist failed.');
          setUndoStack(null);
          return;
        }
        const data = write.result.data;
        if (action === 'checklist' && data.items != null) {
          onChange({...draft, checklist: [...draft.checklist, ...data.items]});
        } else if (action === 'subtasks' && data.subtasks != null) {
          onChange({
            ...draft,
            subtasks: [
              ...draft.subtasks,
              ...data.subtasks.map(s => ({
                title: s.title,
                assigneeId: null,
                dueDate: null,
                priority: s.priority,
              })),
            ],
          });
        } else if (data.text != null) {
          onChange({...draft, description: data.text});
        }
      } finally {
        setBusyAction(null);
      }
    },
    [busyAction, draft, scope, onChange],
  );

  const handleRegenerate = useCallback(async () => {
    if (busyAction != null) {
      return;
    }
    setBusyAction('regenerate');
    setActionError(null);
    setUndoStack(draft);
    try {
      const write = await regenerateAiTaskDraft(scope, {
        instruction,
        draft,
        sections: ['title', 'description', 'checklist', 'subtasks'],
      });
      if (!write.stillCurrent) {
        return;
      }
      if (write.result.ok) {
        onChange(write.result.data.draft);
      } else {
        setActionError(write.result.problem.detail ?? 'Could not regenerate draft.');
        setUndoStack(null);
      }
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, draft, instruction, scope, onChange]);

  const project = context.projects.find(p => p.id === draft.projectId);

  return (
    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
      <Pressable onPress={() => setExpanded(e => !e)} style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Text variant="labelSm" color="muted" style={styles.mono}>
            {draft.ref}
          </Text>
          <Text variant="labelMd" numberOfLines={2}>
            {draft.title || 'Untitled task draft'}
          </Text>
          <Text variant="bodySm" color="secondary" numberOfLines={1}>
            {summarizeDraft(draft, context.defaultDueTime)}
            {project != null ? ` · ${project.name}` : ''}
          </Text>
        </View>
        {errorCount > 0 && <StatusTag label={`${errorCount} issue(s)`} semantic="danger" />}
      </Pressable>

      {draft.warnings.length > 0 && (
        <View style={styles.warningList}>
          {draft.warnings.map((w, idx) => (
            <Text
              key={`${w.code}:${idx}`}
              variant="bodySm"
              color={w.severity === 'error' ? 'danger' : 'warning'}
            >
              • {w.message}
            </Text>
          ))}
        </View>
      )}

      {expanded && (
        <View style={styles.body}>
          <Text variant="labelSm" color="secondary">
            Title
          </Text>
          <TextInput
            value={draft.title}
            onChangeText={val => onChange({...draft, title: val})}
            placeholder="Task title"
            placeholderTextColor={tokens.textMuted}
            style={[
              styles.input,
              {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
            ]}
          />

          <Text variant="labelSm" color="secondary">
            Description
          </Text>
          <TextInput
            value={draft.description}
            onChangeText={val => onChange({...draft, description: val})}
            placeholder="Details, acceptance criteria..."
            placeholderTextColor={tokens.textMuted}
            multiline
            style={[
              styles.input,
              styles.multiline,
              {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
            ]}
          />

          <View style={styles.assistRow}>
            <Button
              label="Improve"
              size="sm"
              variant="secondary"
              loading={busyAction === 'improve'}
              onPress={() => void runAssist('improve')}
            />
            <Button
              label="+ Checklist"
              size="sm"
              variant="secondary"
              loading={busyAction === 'checklist'}
              onPress={() => void runAssist('checklist')}
            />
            <Button
              label="+ Subtasks"
              size="sm"
              variant="secondary"
              loading={busyAction === 'subtasks'}
              onPress={() => void runAssist('subtasks')}
            />
            <Button
              label="Regenerate"
              size="sm"
              variant="ghost"
              loading={busyAction === 'regenerate'}
              onPress={() => void handleRegenerate()}
            />
            {undoStack != null && (
              <Button
                label="Undo"
                size="sm"
                variant="ghost"
                onPress={() => {
                  onChange(undoStack);
                  setUndoStack(null);
                }}
              />
            )}
          </View>

          {actionError != null && (
            <Text variant="bodySm" color="danger">
              {actionError}
            </Text>
          )}

          <Text variant="labelSm" color="secondary">
            Priority
          </Text>
          <View style={styles.chipRow}>
            {PRIORITIES.map(p => {
              const active = draft.priority === p;
              return (
                <Pressable
                  key={p}
                  onPress={() => onChange({...draft, priority: p})}
                  style={[
                    styles.chip,
                    {
                      borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                      backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                    },
                  ]}
                >
                  <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                    {p}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {context.projects.length > 0 && (
            <>
              <Text variant="labelSm" color="secondary">
                Project
              </Text>
              <View style={styles.chipRow}>
                <Pressable
                  onPress={() => onChange({...draft, projectId: null})}
                  style={[
                    styles.chip,
                    {
                      borderColor: draft.projectId == null ? tokens.brandPrimary : tokens.borderDefault,
                      backgroundColor: draft.projectId == null ? tokens.surfaceElevated : tokens.canvas,
                    },
                  ]}
                >
                  <Text variant="labelSm" color={draft.projectId == null ? 'brand' : 'secondary'}>
                    No project
                  </Text>
                </Pressable>
                {context.projects.slice(0, 8).map(proj => {
                  const active = draft.projectId === proj.id;
                  return (
                    <Pressable
                      key={proj.id}
                      onPress={() => onChange({...draft, projectId: proj.id})}
                      style={[
                        styles.chip,
                        {
                          borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                          backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                        },
                      ]}
                    >
                      <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                        {proj.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}

          <Text variant="labelSm" color="secondary">
            Deadline ({context.timezone})
          </Text>
          <Text variant="bodySm" color="secondary">
            {draft.dueDate != null
              ? `Due ${draft.dueDate} at ${draft.dueTime ?? `${context.defaultDueTime} (workspace default)`}`
              : 'No deadline set'}
          </Text>
          {draft.warnings.some(w => /date|deadline|time|ambiguous/i.test(`${w.field} ${w.code} ${w.message}`)) && (
            <Text variant="bodySm" color="warning">
              Review resolved deadline before confirming.
            </Text>
          )}

          {context.capabilities.canAssign && context.members.length > 0 && (
            <>
              <Text variant="labelSm" color="secondary">
                Assignees
                {draft.warnings.some(w => /assignee|member|employee|unmatched|ambiguous/i.test(`${w.field} ${w.code} ${w.message}`))
                  ? ' (Explicit selection required)'
                  : ''}
              </Text>
              <View style={styles.chipRow}>
                {context.members.slice(0, 10).map(member => {
                  const active = draft.assigneeIds.includes(member.id);
                  return (
                    <Pressable
                      key={member.id}
                      onPress={() =>
                        onChange({
                          ...draft,
                          assigneeIds: active
                            ? draft.assigneeIds.filter(id => id !== member.id)
                            : [...draft.assigneeIds, member.id],
                        })
                      }
                      style={[
                        styles.chip,
                        {
                          borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                          backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                        },
                      ]}
                    >
                      <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                        {member.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}

          {draft.checklist.length > 0 && (
            <View style={styles.subList}>
              <Text variant="labelSm" color="secondary">
                Checklist ({draft.checklist.length})
              </Text>
              {draft.checklist.map((item, idx) => (
                <Text key={idx} variant="bodySm" color="secondary">
                  • {item}
                </Text>
              ))}
            </View>
          )}

          {draft.subtasks.length > 0 && (
            <View style={styles.subList}>
              <Text variant="labelSm" color="secondary">
                Subtasks ({draft.subtasks.length})
              </Text>
              {draft.subtasks.map((sub, idx) => (
                <Text key={idx} variant="bodySm" color="secondary">
                  • {sub.title} ({sub.priority})
                </Text>
              ))}
            </View>
          )}

          <Button label="Remove draft" size="sm" variant="destructive" onPress={onRemove} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  headerLeft: {flex: 1, gap: 2},
  mono: {fontFamily: fontFamilies.monoRegular, fontSize: 11},
  warningList: {gap: 2},
  body: {gap: spacing.sm, marginTop: spacing.xs},
  input: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontFamily: fontFamilies.sansRegular,
    fontSize: 14,
  },
  multiline: {minHeight: 72, textAlignVertical: 'top'},
  assistRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  subList: {gap: 2},
});
