/**
 * Rename or delete workspace label definitions (repo unit 10).
 * PATCH /labels/{id} {name} and DELETE /labels/{id} (labels.service.ts:
 * workspace.update). Shown only with the `labels.manage` capability; the
 * server still decides, and a 403 is shown.
 */

import React, {useCallback, useState} from 'react';
import {Alert, FlatList, Pressable, StyleSheet, TextInput, View} from 'react-native';

import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Modal} from '../../../design/components/Modal';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {ConfirmedScope} from '../../workspaces/types';
import {deleteLabel, fetchLabels, updateLabel} from '../api/collaboration';
import type {Label} from '../api/schemas';

export function LabelManagerSheet({scope, onClose}: {scope: ConfirmedScope; onClose: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const [editing, setEditing] = useState<{id: string; name: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const q = useScopedQuery<Label[]>({
    scope,
    key: ['labels'],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchLabels(scope, signal), [scope]),
  });

  const after = useCallback(
    (ok: boolean, detail: string | undefined) => {
      if (!ok) {
        Alert.alert('Label not changed', detail ?? 'You may not be allowed to manage labels.');
      }
      invalidateScoped(['labels'], scope);
      invalidateScoped(['picker-context'], scope);
      q.refresh();
    },
    [scope, q],
  );

  const rename = async (): Promise<void> => {
    if (editing == null || editing.name.trim() === '' || busy) {
      return;
    }
    setBusy(true);
    try {
      const {result, stillCurrent} = await updateLabel(scope, editing.id, {name: editing.name.trim()});
      if (stillCurrent) {
        if (result.ok) {
          setEditing(null);
        }
        after(result.ok, result.ok ? undefined : result.problem.detail);
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = (label: Label): void => {
    Alert.alert('Delete label?', `“${label.name}” will be removed from every task in this workspace.`, [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusy(true);
            try {
              const {result, stillCurrent} = await deleteLabel(scope, label.id);
              if (stillCurrent) {
                after(result.ok, result.ok ? undefined : result.problem.detail);
              }
            } finally {
              setBusy(false);
            }
          })();
        },
      },
    ]);
  };

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.sheet, {backgroundColor: tokens.canvas}]}>
        <View style={styles.head}>
          <Text variant="headingSm" accessibilityRole="header">
            Workspace labels
          </Text>
          <Button label="Done" variant="ghost" size="sm" onPress={onClose} />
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
            keyExtractor={l => l.id}
            ListEmptyComponent={<ScreenState kind="empty" message="No labels yet." />}
            renderItem={({item}) =>
              editing?.id === item.id ? (
                <View style={[styles.row, {borderBottomColor: tokens.hairline}]}>
                  <TextInput
                    value={editing.name}
                    onChangeText={t => setEditing({id: item.id, name: t})}
                    autoFocus
                    maxLength={50}
                    accessibilityLabel={`New name for ${item.name}`}
                    style={[styles.input, {borderColor: tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}]}
                  />
                  <Button label="Save" size="sm" loading={busy} onPress={() => void rename()} />
                  <Button label="Cancel" variant="ghost" size="sm" onPress={() => setEditing(null)} />
                </View>
              ) : (
                <View style={[styles.row, {borderBottomColor: tokens.hairline}]}>
                  <Text style={styles.flex}>{item.name}</Text>
                  <Pressable onPress={() => setEditing({id: item.id, name: item.name})} disabled={busy} accessibilityRole="button" accessibilityLabel={`Rename ${item.name}`} style={styles.btn}>
                    <Text variant="bodySm" color="brand">
                      Rename
                    </Text>
                  </Pressable>
                  <Pressable onPress={() => remove(item)} disabled={busy} accessibilityRole="button" accessibilityLabel={`Delete ${item.name}`} style={styles.btn}>
                    <Text variant="bodySm" color="danger">
                      Delete
                    </Text>
                  </Pressable>
                </View>
              )
            }
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: {flex: 1, padding: spacing.base, gap: spacing.sm},
  head: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  row: {flexDirection: 'row', alignItems: 'center', minHeight: 52, borderBottomWidth: 0.5, gap: spacing.xs},
  flex: {flex: 1},
  btn: {minWidth: 64, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  input: {flex: 1, minHeight: 40, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm},
});
