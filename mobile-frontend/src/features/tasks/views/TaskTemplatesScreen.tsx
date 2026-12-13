/**
 * Task template management (repo unit 11).
 * List (task.read), create (task.create), rename / turn on-off (task.update),
 * delete (task.delete). Personal templates can be changed only by their
 * creator (server rule, shown here as well). A new template is made from the
 * basic fields the mobile create form uses; richer templates are edited on the web.
 */

import React, {useCallback, useState} from 'react';
import {FlatList, StyleSheet, Switch, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope} from '../../workspaces';
import {createTemplate, deleteTemplate, fetchTemplates, updateTemplate} from '../api/unit11';
import type {TaskTemplate} from '../api/unit11Schemas';
import {PRIORITY_OPTIONS} from '../collab/pickerState';

type Write = Promise<{result: {ok: boolean; problem?: {detail?: string | undefined; fieldIssues?: Array<{message: string}> | undefined}}; stillCurrent: boolean}>;

export function TaskTemplatesScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canRead = useCapability('templates.read', scope) === 'allowed';
  const canCreate = useCapability('templates.create', scope) === 'allowed';
  const canUpdate = useCapability('templates.update', scope) === 'allowed';
  const canDelete = useCapability('templates.delete', scope) === 'allowed';
  const [form, setForm] = useState<{name: string; title: string; description: string; priority: string; checklist: string; personal: boolean} | null>(null);
  const [renaming, setRenaming] = useState<{id: string; name: string} | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<TaskTemplate | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const q = useScopedQuery<TaskTemplate[]>({
    scope,
    key: ['task-templates'],
    enabled: canRead,
    load: useCallback((signal: AbortSignal) => fetchTemplates(scope, signal), [scope]),
  });

  const run = async (name: string, op: () => Write, done?: () => void): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy(name);
    setError(null);
    try {
      const {result, stillCurrent} = await op();
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        done?.();
      } else {
        setError(result.problem?.fieldIssues?.[0]?.message ?? result.problem?.detail ?? 'That did not work.');
      }
      invalidateScoped(['task-templates'], scope);
      q.refresh();
    } finally {
      setBusy(null);
    }
  };

  const mayChange = (t: TaskTemplate): boolean => t.scopeType !== 'PERSONAL' || t.createdBy === scope.accountId;

  if (!canRead) {
    return <ScreenState kind="denied" />;
  }

  const create = (): void => {
    if (form == null || form.name.trim() === '' || form.title.trim() === '') {
      setError('A template needs a name and a task title.');
      return;
    }
    const items = form.checklist
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
      .map(title => ({title}));
    void run(
      'create',
      () =>
        createTemplate(scope, {
          name: form.name.trim(),
          scopeType: form.personal ? 'PERSONAL' : 'WORKSPACE',
          templateData: {
            title: form.title.trim(),
            description: form.description.trim(),
            priority: form.priority,
            ...(items.length > 0 ? {checklists: [{title: 'Checklist', items}]} : {}),
          },
        }),
      () => setForm(null),
    );
  };

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <View style={styles.container}>
        {error != null && (
          <Text variant="bodySm" color="danger" style={styles.pad} accessibilityLiveRegion="polite">
            {error}
          </Text>
        )}
        {form != null ? (
          <View style={styles.form}>
            <TextField value={form.name} onChangeText={v => setForm({...form, name: v})} placeholder="Template name" maxLength={120} accessibilityLabel="Template name" />
            <TextField value={form.title} onChangeText={v => setForm({...form, title: v})} placeholder="Task title" maxLength={255} accessibilityLabel="Task title" />
            <TextField value={form.description} onChangeText={v => setForm({...form, description: v})} placeholder="Description" multiline numberOfLines={3} accessibilityLabel="Description" />
            <Segmented options={PRIORITY_OPTIONS.filter(p => p.id !== 'NONE').map(p => ({value: p.id, label: p.label}))} value={form.priority} onChange={v => setForm({...form, priority: v})} />
            <TextField
              value={form.checklist}
              onChangeText={v => setForm({...form, checklist: v})}
              placeholder="Checklist items, one per line (optional)"
              multiline
              numberOfLines={3}
              accessibilityLabel="Checklist items, one per line"
            />
            <View style={styles.switchRow}>
              <Text variant="bodyMd" style={styles.flex}>
                Only for me
              </Text>
              <Switch value={form.personal} onValueChange={v => setForm({...form, personal: v})} accessibilityLabel="Personal template" />
            </View>
            <View style={styles.actions}>
              <Button label="Cancel" variant="ghost" size="sm" onPress={() => setForm(null)} />
              <Button label="Create template" size="sm" loading={busy === 'create'} disabled={!online || busy != null} onPress={create} />
            </View>
          </View>
        ) : (
          canCreate && (
            <View style={styles.pad}>
              <Button label="New template" size="sm" disabled={!online} onPress={() => setForm({name: '', title: '', description: '', priority: 'MEDIUM', checklist: '', personal: false})} />
            </View>
          )
        )}
      </View>
      {q.data == null ? (
        q.status === 'loading' ? (
          <ScreenState kind="loading" />
        ) : (
          <ScreenState kind={q.status === 'denied' ? 'denied' : q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={q.refresh} />
        )
      ) : (
        <FlatList
          data={q.data}
          keyExtractor={t => t.id}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={<ScreenState kind="empty" message="No templates yet." />}
          renderItem={({item}) => (
            <View style={[styles.row, {borderBottomColor: tokens.hairline, backgroundColor: tokens.surface}]}>
              {renaming?.id === item.id ? (
                <View style={styles.actions}>
                  <View style={styles.flex}>
                    <TextField value={renaming.name} onChangeText={v => setRenaming({id: item.id, name: v})} maxLength={120} accessibilityLabel="Template name" />
                  </View>
                  <Button label="Save" size="sm" disabled={!online || renaming.name.trim() === ''} onPress={() => void run('rename', () => updateTemplate(scope, item.id, {name: renaming.name.trim()}), () => setRenaming(null))} />
                </View>
              ) : (
                <View style={styles.actions}>
                  <View style={styles.flex}>
                    <Text variant="bodyMd">{item.name}</Text>
                    {item.description != null && item.description !== '' && (
                      <Text variant="bodySm" color="muted" numberOfLines={2}>
                        {item.description}
                      </Text>
                    )}
                  </View>
                  <StatusTag label={item.scopeType === 'PERSONAL' ? 'Personal' : item.scopeType.toLowerCase()} semantic="neutral" />
                  {item.isActive === false && <StatusTag label="Off" semantic="warning" />}
                </View>
              )}
              {mayChange(item) && renaming?.id !== item.id && (
                <View style={styles.actions}>
                  {canUpdate && <Button label="Rename" variant="ghost" size="sm" disabled={!online} onPress={() => setRenaming({id: item.id, name: item.name})} />}
                  {canUpdate && (
                    <Button
                      label={item.isActive === false ? 'Turn on' : 'Turn off'}
                      variant="ghost"
                      size="sm"
                      disabled={!online || busy != null}
                      onPress={() => void run('active', () => updateTemplate(scope, item.id, {isActive: item.isActive === false}))}
                    />
                  )}
                  {canDelete && (
                    <Button
                      label="Delete"
                      variant="ghost"
                      size="sm"
                      disabled={!online || busy != null}
                      onPress={() => setConfirmDelete(item)}
                    />
                  )}
                </View>
              )}
            </View>
          )}
        />
      )}

      {confirmDelete != null && (
        <ConfirmActionSheet
          visible
          title="Delete template?"
          summary={`“${confirmDelete.name}” will no longer be offered. Tasks made from it stay.`}
          confirmLabel="Delete"
          destructive
          busy={busy === 'delete'}
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => {
            const target = confirmDelete;
            setConfirmDelete(null);
            void run('delete', () => deleteTemplate(scope, target.id));
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  container: {width: '100%', maxWidth: 760, alignSelf: 'center'},
  listContent: {width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: spacing['2xl']},
  pad: {padding: spacing.sm},
  form: {padding: spacing.base, gap: spacing.xs},
  switchRow: {flexDirection: 'row', alignItems: 'center', minHeight: 44},
  actions: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs},
  row: {borderBottomWidth: StyleSheet.hairlineWidth, padding: spacing.base, gap: spacing.xs},
});
