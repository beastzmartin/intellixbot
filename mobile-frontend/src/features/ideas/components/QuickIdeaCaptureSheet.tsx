/**
 * Frictionless Quick Idea Capture Bottom Sheet.
 *
 * Supports:
 *  - Text capture (title + description, category, priority, space/visibility, tags)
 *  - Optional voice-to-text transcription via Ideas AI
 *  - Optional "Enhance with AI" structuring (preserves user text if AI fails)
 *  - Offline draft saving when disconnected
 */

import React, {useCallback, useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Sheet} from '../../../design/components/Sheet';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {spacing} from '../../../design/theme';
import {VoiceCaptureBar} from '../../ai/components/VoiceCaptureBar';
import type {ConfirmedScope} from '../../workspaces/types';
import {createIdea, fetchIdeasMeta, structureIdeaWithAi, transcribeIdeaAudio} from '../api/ideasApi';
import {deleteIdeaDraft, saveIdeaDraft, type OfflineIdeaDraft} from '../services/ideaDraftStore';
import type {IdeaPriority, IdeaVisibility} from '../types';

interface Props {
  scope: ConfirmedScope;
  visible: boolean;
  initialDraft?: OfflineIdeaDraft | null;
  categories?: ReadonlyArray<string> | undefined;
  onClose: () => void;
  onSaved: (ideaId: string | null, savedAsDraft: boolean) => void;
}

const VISIBILITIES: ReadonlyArray<{key: IdeaVisibility; label: string}> = [
  {key: 'PRIVATE', label: 'Only me'},
  {key: 'WORKSPACE', label: 'Open to workspace'},
  {key: 'DEPARTMENTS', label: 'Departments'},
];

const PRIORITIES: ReadonlyArray<IdeaPriority> = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

export function QuickIdeaCaptureSheet({
  scope,
  visible,
  initialDraft,
  categories = ['GENERAL'],
  onClose,
  onSaved,
}: Props): React.JSX.Element | null {
  const canUseAi = useCapability('ai.ideas', scope) === 'allowed';

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('GENERAL');
  const [priority, setPriority] = useState<IdeaPriority>('MEDIUM');
  const [visibility, setVisibility] = useState<IdeaVisibility>('PRIVATE');
  const [tagsRaw, setTagsRaw] = useState('');
  const [enhancing, setEnhancing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [departmentIds, setDepartmentIds] = useState<string[]>([]);
  const [showMore, setShowMore] = useState(false);
  const meta = useScopedQuery({
    scope,
    key: ['ideas', 'meta'],
    enabled: visible,
    load: useCallback(signal => fetchIdeasMeta(scope, signal), [scope]),
  });
  const shareable = meta.data?.departments.filter(d => d.canShare) ?? [];

  useEffect(() => {
    if (visible) {
      setTitle(initialDraft?.title ?? '');
      setDescription(initialDraft?.description ?? '');
      setCategory(initialDraft?.category ?? 'GENERAL');
      setPriority(initialDraft?.priority ?? 'MEDIUM');
      setVisibility(initialDraft?.visibility ?? 'PRIVATE');
      setTagsRaw(initialDraft?.tags.join(', ') ?? '');
      setErrorText(null);
      setDepartmentIds([]);
      setEnhancing(false);
      setSaving(false);
    }
  }, [visible, initialDraft]);

  const parsedTags = tagsRaw
    .split(',')
    .map(t => t.trim())
    .filter(Boolean)
    .slice(0, 20);

  const handleEnhanceWithAi = useCallback(async () => {
    const sourceText = [title.trim(), description.trim()].filter(Boolean).join('\n\n');
    if (sourceText === '' || enhancing) {
      setErrorText('Write a thought or record a voice note before enhancing with AI.');
      return;
    }
    setEnhancing(true);
    setErrorText(null);
    try {
      const write = await structureIdeaWithAi(scope, {text: sourceText});
      if (!write.stillCurrent) {
        return;
      }
      if (write.result.ok) {
        const structured = write.result.data;
        setTitle(structured.idea.title);
        setDescription(structured.description);
        if (structured.idea.category) {
          setCategory(structured.idea.category);
        }
        setPriority(structured.idea.priority);
        if (structured.idea.tags.length > 0) {
          setTagsRaw(structured.idea.tags.join(', '));
        }
      } else {
        // Preserve user-entered text on AI failure
        setErrorText(write.result.problem.detail ?? 'AI enhancement failed. Your text is preserved.');
      }
    } finally {
      setEnhancing(false);
    }
  }, [title, description, enhancing, scope]);

  const handleSave = useCallback(async () => {
    const cleanTitle = title.trim() || description.trim().slice(0, 80);
    if (cleanTitle === '' || saving) {
      setErrorText('Enter an idea title or note.');
      return;
    }
    if (visibility === 'DEPARTMENTS' && departmentIds.length === 0) {
      setErrorText('Choose at least one department.');
      return;
    }
    setSaving(true);
    setErrorText(null);
    try {
      const write = await createIdea(scope, {
        title: cleanTitle,
        description: description.trim() || undefined,
        category,
        priority,
        tags: parsedTags,
        visibility,
        ...(visibility === 'DEPARTMENTS' ? {departmentIds} : {}),
      });
      if (!write.stillCurrent) {
        onClose();
        return;
      }
      if (write.result.ok) {
        if (initialDraft?.id != null) {
          await deleteIdeaDraft(scope, initialDraft.id);
        }
        onSaved(write.result.data.id, false);
        onClose();
        return;
      }

      if (write.result.isNetworkError) {
        await saveIdeaDraft(scope, {
          id: initialDraft?.id,
          title: cleanTitle,
          description: description.trim(),
          category,
          priority,
          visibility,
          tags: parsedTags,
        });
        onSaved(null, true);
        onClose();
        return;
      }

      setErrorText(write.result.problem.detail ?? 'Could not save idea.');
    } finally {
      setSaving(false);
    }
  }, [
    title,
    description,
    saving,
    scope,
    category,
    priority,
    parsedTags,
    visibility,
    departmentIds,
    initialDraft?.id,
    onClose,
    onSaved,
  ]);

  const handleSaveDraft = useCallback(async () => {
    const cleanTitle = title.trim() || description.trim().slice(0, 80) || 'Untitled idea draft';
    await saveIdeaDraft(scope, {
      id: initialDraft?.id,
      title: cleanTitle,
      description: description.trim(),
      category,
      priority,
      visibility,
      tags: parsedTags,
    });
    onSaved(null, true);
    onClose();
  }, [title, description, scope, initialDraft?.id, category, priority, visibility, parsedTags, onSaved, onClose]);

  if (!visible) {
    return null;
  }

  const visLabel = VISIBILITIES.find(v => v.key === visibility)?.label ?? visibility;
  const moreSummary = `${visLabel} · ${priority} · ${category}`;

  return (
    <Sheet
      title="Capture idea"
      onClose={onClose}
      maxHeight="90%"
      footer={
        <View style={styles.footer}>
          {errorText != null && (
            <Text variant="bodySm" color="danger">
              {errorText}
            </Text>
          )}
          <Button label="Save idea" size="lg" loading={saving} onPress={() => void handleSave()} />
          <Button label="Save offline draft" size="sm" variant="ghost" onPress={() => void handleSaveDraft()} />
        </View>
      }
    >
      <View style={styles.body}>
        <TextField
          label="Title"
          value={title}
          onChangeText={setTitle}
          placeholder="What's on your mind?"
        />

        <TextField
          label="Notes"
          value={description}
          onChangeText={setDescription}
          placeholder="Write or speak your idea..."
          multiline
        />

        {canUseAi && (
          <>
            <VoiceCaptureBar
              scope={scope}
              limits={{maxAudioBytes: 25 * 1024 * 1024, maxAudioSeconds: 900}}
              onTranscribed={text =>
                setDescription(prev => (prev.trim() === '' ? text : `${prev}\n${text}`))
              }
              transcribeOverride={async (s, audio, lang) => {
                const res = await transcribeIdeaAudio(s, audio, lang);
                if (!res.stillCurrent) {
                  return {ok: false, error: 'Workspace changed.'};
                }
                if (res.result.ok) {
                  return {ok: true, text: res.result.data.text};
                }
                return {ok: false, error: res.result.problem.detail ?? 'Transcription failed.'};
              }}
            />
            <Button
              label="Enhance with AI"
              size="sm"
              variant="secondary"
              loading={enhancing}
              onPress={() => void handleEnhanceWithAi()}
            />
          </>
        )}

        <MoreOptionsToggle
          label="More options"
          summary={moreSummary}
          expanded={showMore}
          onToggle={() => setShowMore(v => !v)}
        >
          <View style={styles.moreStack}>
            <Text variant="labelSm" color="secondary">
              Space
            </Text>
            <View style={styles.chipRow}>
              {VISIBILITIES.map(v => (
                <Chip
                  key={v.key}
                  label={v.label}
                  role="radio"
                  selected={v.key === visibility}
                  onPress={() => setVisibility(v.key)}
                />
              ))}
            </View>

            {visibility === 'DEPARTMENTS' && (
              <View style={styles.chipRow}>
                {shareable.map(d => {
                  const active = departmentIds.includes(d.id);
                  return (
                    <Chip
                      key={d.id}
                      label={d.name}
                      role="checkbox"
                      selected={active}
                      onPress={() =>
                        setDepartmentIds(
                          active ? departmentIds.filter(x => x !== d.id) : [...departmentIds, d.id],
                        )
                      }
                    />
                  );
                })}
                {shareable.length === 0 && (
                  <Text variant="bodySm" color="secondary">
                    You are not in a department you can share with.
                  </Text>
                )}
              </View>
            )}

            <Text variant="labelSm" color="secondary">
              Priority & category
            </Text>
            <View style={styles.chipRow}>
              {PRIORITIES.map(p => (
                <Chip
                  key={p}
                  label={p}
                  role="radio"
                  selected={p === priority}
                  onPress={() => setPriority(p)}
                />
              ))}
              {categories.slice(0, 6).map(cat => (
                <Chip
                  key={cat}
                  label={cat}
                  role="radio"
                  selected={cat === category}
                  onPress={() => setCategory(cat)}
                />
              ))}
            </View>

            <TextField
              label="Tags (comma separated)"
              value={tagsRaw}
              onChangeText={setTagsRaw}
              placeholder="onboarding, product, q4"
            />

            <Text variant="bodySm" color="muted">
              Workspace: {scope.workspaceName}
            </Text>
          </View>
        </MoreOptionsToggle>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {paddingHorizontal: spacing.base, gap: spacing.sm, paddingBottom: spacing.lg},
  moreStack: {gap: spacing.sm},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  footer: {gap: spacing.xs},
});
