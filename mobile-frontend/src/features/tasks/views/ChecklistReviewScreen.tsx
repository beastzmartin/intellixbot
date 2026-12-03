/**
 * Workspace checklist review queue (repo unit 11).
 * GET /workspaces/{id}/checklists/review-queue?status=&search= (task.read; at
 * most 150 rows). Offered with the `checklist.reviewQueue` capability. Each
 * row opens the same item panel as the task screen (submissions, approve /
 * request changes); after a decision the queue is re-read, so a decision made
 * by someone else meanwhile shows up instead of being overwritten.
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useState} from 'react';
import {FlatList, Pressable, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {TasksStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {fetchChecklistReviewQueue} from '../api/unit11';
import type {ReviewQueue} from '../api/unit11Schemas';
import {proofStatusLabel} from '../collab/completionRules';
import {ChecklistItemPanel} from '../structure/ChecklistItemPanel';

const FILTERS = [
  {value: 'SUBMITTED_FOR_REVIEW', label: 'Waiting'},
  {value: 'PENDING', label: 'Proof needed'},
  {value: 'CHANGES_REQUESTED', label: 'Changes asked'},
  {value: 'APPROVED', label: 'Approved'},
  {value: 'ALL', label: 'All'},
] as const;

export function ChecklistReviewScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<TasksStackParamList>>();
  const allowed = useCapability('checklist.reviewQueue', scope) === 'allowed';
  const [status, setStatus] = useState<(typeof FILTERS)[number]['value']>('SUBMITTED_FOR_REVIEW');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const q = useScopedQuery<ReviewQueue>({
    scope,
    key: ['checklist-review-queue', status, search.trim()],
    enabled: allowed,
    load: useCallback((signal: AbortSignal) => fetchChecklistReviewQueue(scope, {status, ...(search.trim() !== '' ? {search: search.trim()} : {})}, signal), [scope, status, search]),
  });

  const reload = useCallback(() => {
    invalidateScoped(['checklist-review-queue'], scope);
    q.refresh();
  }, [scope, q]);

  if (!allowed) {
    return <ScreenState kind="denied" message="Reviewing checklist proof needs the checklist review permission." />;
  }

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <View style={styles.filters}>
        <Segmented options={FILTERS} value={status} onChange={setStatus} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search items"
          placeholderTextColor={tokens.textDisabled}
          accessibilityLabel="Search checklist items"
          style={[styles.input, {borderColor: tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}]}
        />
      </View>
      {q.data == null ? (
        q.status === 'loading' ? (
          <ScreenState kind="loading" />
        ) : (
          <ScreenState kind={q.status === 'denied' ? 'denied' : q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={reload} />
        )
      ) : (
        <FlatList
          data={q.data.items}
          keyExtractor={i => i.id}
          refreshing={q.refreshing}
          onRefresh={reload}
          ListEmptyComponent={<ScreenState kind={search.trim() !== '' ? 'empty-search' : 'empty'} message="Nothing to review." />}
          renderItem={({item}) => {
            const st = proofStatusLabel(item.approvalStatus ?? 'NOT_REQUIRED');
            const task = item.checklist?.task;
            return (
              <View style={[styles.row, {borderBottomColor: tokens.hairline, backgroundColor: tokens.surface}]}>
                <Pressable onPress={() => setOpen(o => (o === item.id ? null : item.id))} accessibilityRole="button" accessibilityLabel={`${item.title}, ${st.label}`} style={styles.rowHead}>
                  <View style={styles.flex}>
                    <Text>{item.title}</Text>
                    <Text variant="bodySm" color="muted">
                      {[task?.taskKey, task?.title, item.checklist?.title].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <StatusTag label={st.label} semantic={st.tone} />
                </Pressable>
                {open === item.id && (
                  <>
                    <ChecklistItemPanel scope={scope} item={item} onChanged={reload} />
                    {task != null && (
                      <Pressable
                        onPress={() => navigation.navigate('TaskDetail', {taskId: task.id, workspaceId: scope.workspaceId})}
                        accessibilityRole="link"
                        style={styles.open}
                      >
                        <Text variant="bodySm" color="brand">
                          Open task
                        </Text>
                      </Pressable>
                    )}
                  </>
                )}
              </View>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  filters: {padding: spacing.sm, gap: spacing.xs},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, fontSize: 15},
  row: {borderBottomWidth: 0.5},
  rowHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.base, minHeight: 56},
  open: {minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.base},
});
