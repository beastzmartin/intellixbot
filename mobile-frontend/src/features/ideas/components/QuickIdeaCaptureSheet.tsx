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
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View, } from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Modal} from '../../../design/components/Modal';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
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
}: Props): React.JSX.Element {
  const tokens = useTheme();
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

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.backdrop, {backgroundColor: tokens.overlay}]}
      >
        <View style={[styles.sheet, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          <View style={[styles.handle, {backgroundColor: tokens.borderDefault}]} />
          <View style={styles.header}>
            <Text variant="headingMd">Capture idea</Text>
            <Pressable onPress={onClose}>
              <Text variant="labelMd" color="secondary">
                Close
              </Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <Text variant="labelSm" color="secondary">
              Title
            </Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="What's on your mind?"
              placeholderTextColor={tokens.textMuted}
              style={[
                styles.input,
                {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
              ]}
            />

            <Text variant="labelSm" color="secondary">
              Notes
            </Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Write or speak your idea..."
              placeholderTextColor={tokens.textMuted}
              multiline
              style={[
                styles.input,
                styles.multiline,
                {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
              ]}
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

            <Text variant="labelSm" color="secondary">
              Space
            </Text>
            <View style={styles.chipRow}>
              {VISIBILITIES.map(v => {
                const active = v.key === visibility;
                return (
                  <Pressable
                    key={v.key}
                    onPress={() => setVisibility(v.key)}
                    style={[
                      styles.chip,
                      {
                        borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                        backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                      },
                    ]}
                  >
                    <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                      {v.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {visibility === 'DEPARTMENTS' && (
              <View style={styles.chipRow}>
                {shareable.map(d => {
                  const active = departmentIds.includes(d.id);
                  return (
                    <Pressable
                      key={d.id}
                      onPress={() => setDepartmentIds(active ? departmentIds.filter(x => x !== d.id) : [...departmentIds, d.id])}
                      accessibilityRole="checkbox"
                      accessibilityState={{checked: active}}
                      style={[styles.chip, {borderColor: active ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: active ? tokens.surfaceElevated : tokens.canvas}]}
                    >
                      <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                        {d.name}
                      </Text>
                    </Pressable>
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
              Priority & Category
            </Text>
            <View style={styles.chipRow}>
              {PRIORITIES.map(p => {
                const active = p === priority;
                return (
                  <Pressable
                    key={p}
                    onPress={() => setPriority(p)}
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
              {categories.slice(0, 6).map(cat => {
                const active = cat === category;
                return (
                  <Pressable
                    key={cat}
                    onPress={() => setCategory(cat)}
                    style={[
                      styles.chip,
                      {
                        borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                        backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                      },
                    ]}
                  >
                    <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                      {cat}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text variant="labelSm" color="secondary">
              Tags (comma separated)
            </Text>
            <TextInput
              value={tagsRaw}
              onChangeText={setTagsRaw}
              placeholder="onboarding, product, q4"
              placeholderTextColor={tokens.textMuted}
              style={[
                styles.input,
                {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
              ]}
            />

            <Text variant="bodySm" color="muted">
              Workspace: {scope.workspaceName}
            </Text>

            {errorText != null && (
              <Text variant="bodySm" color="danger">
                {errorText}
              </Text>
            )}

            <View style={styles.footer}>
              <Button label="Save idea" size="lg" loading={saving} onPress={() => void handleSave()} />
              <Button label="Save offline draft" size="sm" variant="ghost" onPress={() => void handleSaveDraft()} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {flex: 1, justifyContent: 'flex-end'},
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: hairlineWidth,
    maxHeight: '90%',
    paddingBottom: spacing.xl,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
  },
  body: {paddingHorizontal: spacing.base, gap: spacing.sm, paddingBottom: spacing.lg},
  input: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontFamily: fontFamilies.sansRegular,
    fontSize: 14,
  },
  multiline: {minHeight: 88, textAlignVertical: 'top'},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  footer: {gap: spacing.xs, marginTop: spacing.xs},
});
