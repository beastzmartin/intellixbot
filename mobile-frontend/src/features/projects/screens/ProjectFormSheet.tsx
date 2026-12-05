/**
 * Create or edit a project (repo unit 12).
 * Create: POST /workspaces/{id}/projects with an optional `templateId` from
 * GET …/project-templates (the server applies the template); one idempotency
 * key per sheet opening, reused on retry. Edit: PATCH /projects/{id} with only
 * changed fields. Field errors from RFC 7807 `fieldIssues` are shown inline.
 */

import React, {useCallback, useRef, useState} from 'react';
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useScopedQuery} from '../../../api/scoped';
import {DateField} from '../../../components/DateField';
import {Modal} from '../../../design/components/Modal';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {generateUuidV4} from '../../../infrastructure/offline/outboxQueue';
import type {ConfirmedScope} from '../../workspaces/types';
import {createProject, fetchProjectTemplates, updateProject, type ProjectInput} from '../api';
import {PROJECT_STATUSES, label} from '../logic';
import type {ProjectDetail, ProjectTemplate} from '../schemas';

const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
const VISIBILITIES = ['WORKSPACE', 'PRIVATE', 'RESTRICTED'] as const;

interface Form {
  name: string;
  description: string;
  identifierPrefix: string;
  status: string;
  priority: string;
  visibility: string;
  startDate: string;
  dueDate: string;
  templateId: string | null;
}

function formOf(p: ProjectDetail | null): Form {
  return {
    name: p?.name ?? '',
    description: p?.description ?? '',
    identifierPrefix: p?.identifierPrefix ?? '',
    status: p?.status ?? 'PLANNING',
    priority: p?.priority ?? 'MEDIUM',
    visibility: p?.visibility ?? 'WORKSPACE',
    startDate: p?.startDate?.slice(0, 10) ?? '',
    dueDate: p?.dueDate?.slice(0, 10) ?? '',
    templateId: null,
  };
}

const day = (d: string): string | null => (d.trim() === '' ? null : `${d}T00:00:00.000Z`);

/** Only the fields that changed (edit) or were given (create). Exported for tests. */
export function projectBody(base: Form, f: Form, creating: boolean): Partial<ProjectInput> {
  const out: Partial<ProjectInput> = {};
  const changed = (k: keyof Form): boolean => creating || base[k] !== f[k];
  if (changed('name')) {
    out.name = f.name.trim();
  }
  if (changed('description') && (f.description.trim() !== '' || !creating)) {
    out.description = f.description.trim() === '' ? null : f.description.trim();
  }
  if (creating && f.identifierPrefix.trim() !== '') {
    out.identifierPrefix = f.identifierPrefix.trim().toUpperCase();
  }
  if (changed('status')) {
    out.status = f.status;
  }
  if (changed('priority')) {
    out.priority = f.priority;
  }
  if (changed('visibility')) {
    out.visibility = f.visibility;
  }
  if (changed('startDate') && (f.startDate !== '' || !creating)) {
    out.startDate = day(f.startDate);
  }
  if (changed('dueDate') && (f.dueDate !== '' || !creating)) {
    out.dueDate = day(f.dueDate);
  }
  if (creating && f.templateId != null) {
    out.templateId = f.templateId;
  }
  return out;
}

export function validateProjectForm(f: Form): Partial<Record<keyof Form, string>> {
  const e: Partial<Record<keyof Form, string>> = {};
  if (f.name.trim() === '') {
    e.name = 'Name is required.';
  } else if (f.name.trim().length > 120) {
    e.name = 'At most 120 characters.';
  }
  if (f.identifierPrefix.trim() !== '' && !/^[A-Za-z][A-Za-z0-9]{1,9}$/.test(f.identifierPrefix.trim())) {
    e.identifierPrefix = '2–10 letters or digits, starting with a letter.';
  }
  if (f.startDate !== '' && f.dueDate !== '' && f.dueDate < f.startDate) {
    e.dueDate = 'Due date is before the start date.';
  }
  return e;
}

export function ProjectFormSheet({
  scope,
  project,
  onClose,
  onSaved,
}: {
  scope: ConfirmedScope;
  project: ProjectDetail | null;
  onClose: () => void;
  onSaved: (projectId: string | null) => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const creating = project == null;
  const base = useRef(formOf(project)).current;
  const key = useRef(generateUuidV4()).current;
  const [f, setF] = useState<Form>(base);
  const [errors, setErrors] = useState<Partial<Record<keyof Form | 'other', string>>>({});
  const [busy, setBusy] = useState(false);

  const templates = useScopedQuery<ProjectTemplate[]>({
    scope,
    key: ['project-templates'],
    enabled: creating,
    load: useCallback((signal: AbortSignal) => fetchProjectTemplates(scope, signal), [scope]),
  });

  const save = async (): Promise<void> => {
    if (busy) {
      return;
    }
    const local = validateProjectForm(f);
    setErrors(local);
    if (Object.keys(local).length > 0) {
      return;
    }
    const body = projectBody(base, f, creating);
    if (!creating && Object.keys(body).length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      const w = creating ? await createProject(scope, body as ProjectInput, key) : await updateProject(scope, project.id, body);
      if (!w.stillCurrent) {
        return;
      }
      if (w.result.ok) {
        onSaved(w.result.data.id);
        return;
      }
      const next: Partial<Record<keyof Form | 'other', string>> = {};
      for (const i of w.result.problem.fieldIssues ?? []) {
        next[(i.field as keyof Form) ?? 'other'] = i.message;
      }
      if (Object.keys(next).length === 0) {
        next.other = w.result.problem.detail ?? 'The project was not saved.';
      }
      setErrors(next);
    } finally {
      setBusy(false);
    }
  };

  const input = [styles.input, {borderColor: tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}];
  const choice = <T extends string>(title: string, values: ReadonlyArray<T>, value: string, set: (v: T) => void): React.JSX.Element => (
    <View style={styles.field}>
      <Text variant="labelSm" color="secondary">
        {title}
      </Text>
      <View style={styles.chips} accessibilityRole="radiogroup">
        {values.map(v => (
          <Pressable key={v} onPress={() => set(v)} accessibilityRole="radio" accessibilityState={{selected: value === v}} style={[styles.chip, {borderColor: value === v ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: value === v ? tokens.brandPrimary : 'transparent'}]}>
            <Text variant="bodySm" color={value === v ? 'onBrand' : 'secondary'}>
              {label(v)}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.header, {borderBottomColor: tokens.hairline}]}>
          <Pressable onPress={onClose} style={styles.headerBtn} accessibilityRole="button">
            <Text color="secondary">Cancel</Text>
          </Pressable>
          <Text variant="headingSm" accessibilityRole="header">
            {creating ? 'New project' : 'Edit project'}
          </Text>
          <Pressable onPress={() => void save()} disabled={busy} style={styles.headerBtn} accessibilityRole="button" accessibilityState={{busy}}>
            <Text color="brand">{busy ? 'Saving…' : creating ? 'Create' : 'Save'}</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {creating && (templates.data ?? []).length > 0 && (
            <View style={styles.field}>
              <Text variant="labelSm" color="secondary">
                Start from a template
              </Text>
              <View style={styles.chips}>
                {[{id: '', name: 'Blank'} as ProjectTemplate, ...(templates.data ?? [])].map(t => {
                  const on = (f.templateId ?? '') === t.id;
                  return (
                    <Pressable key={t.id || 'blank'} onPress={() => setF({...f, templateId: t.id === '' ? null : t.id})} accessibilityRole="radio" accessibilityState={{selected: on}} style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: on ? tokens.brandPrimary : 'transparent'}]}>
                      <Text variant="bodySm" color={on ? 'onBrand' : 'secondary'}>
                        {t.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
          <Field title="Name" error={errors.name}>
            <TextInput value={f.name} onChangeText={v => setF({...f, name: v})} maxLength={120} accessibilityLabel="Project name" style={input} autoFocus={creating} />
          </Field>
          {creating && (
            <Field title="Key prefix (optional, e.g. OPS)" error={errors.identifierPrefix}>
              <TextInput value={f.identifierPrefix} onChangeText={v => setF({...f, identifierPrefix: v})} maxLength={10} autoCapitalize="characters" accessibilityLabel="Key prefix" style={input} />
            </Field>
          )}
          <Field title="Description" error={errors.description}>
            <TextInput value={f.description} onChangeText={v => setF({...f, description: v})} multiline maxLength={20000} accessibilityLabel="Description" style={[...input, styles.multi]} />
          </Field>
          {choice('Status', PROJECT_STATUSES, f.status, v => setF({...f, status: v}))}
          {choice('Priority', PRIORITIES, f.priority, v => setF({...f, priority: v}))}
          {choice('Who can see it', VISIBILITIES, f.visibility, v => setF({...f, visibility: v}))}
          <DateField label="Start date" value={f.startDate} onChange={v => setF({...f, startDate: v})} error={errors.startDate} />
          <DateField label="Due date" value={f.dueDate} onChange={v => setF({...f, dueDate: v})} error={errors.dueDate} />
          {errors.other != null && (
            <Text color="danger" accessibilityLiveRegion="polite">
              {errors.other}
            </Text>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Field({title, error, children}: {title: string; error?: string | undefined; children: React.ReactNode}): React.JSX.Element {
  return (
    <View style={styles.field}>
      <Text variant="labelSm" color="secondary">
        {title}
      </Text>
      {children}
      {error != null && (
        <Text variant="bodySm" color="danger">
          {error}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderBottomWidth: 0.5},
  headerBtn: {minWidth: 64, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  body: {padding: spacing.base, gap: spacing.sm, paddingBottom: spacing.xl * 2},
  field: {gap: 4},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, fontSize: 15},
  multi: {minHeight: 88, paddingTop: spacing.sm, textAlignVertical: 'top'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {minHeight: 40, borderWidth: 1, borderRadius: radius.full, paddingHorizontal: spacing.sm, justifyContent: 'center'},
});
