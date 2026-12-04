/**
 * Repo unit 14 — action center (GET …/dashboards/action-center): what needs
 * the person now, with snooze, dismiss and "show snoozed / restore".
 * Used on the Workspace home (compact) and inside the dashboard.
 * Items open their source screen when the app has one.
 */

import React, {useCallback, useState} from 'react';
import {Alert, StyleSheet, View} from 'react-native';

import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {Text} from '../../../design/components/Text';
import {spacing} from '../../../design/theme';
import type {DeepLinkTarget} from '../../../infrastructure/deep-linking';
import {openTarget} from '../../../navigation/openTarget';
import type {ConfirmedScope} from '../../workspaces/types';
import {dismissAction, loadActionCenter, restoreActions, snoozeAction} from '../api';
import type {ActionItem} from '../schemas';

const CATEGORY_LABEL: Record<string, string> = {CRITICAL: 'Critical', HIGH_PRIORITY: 'High priority', DUE_TODAY: 'Due today', UPCOMING: 'Upcoming', AWAITING_ACTION: 'Waiting on you', INFORMATIONAL: 'For your information'};

export function actionTarget(a: Pick<ActionItem, 'sourceModule' | 'sourceResourceId' | 'workspaceId'>): DeepLinkTarget | null {
  const ws = a.workspaceId;
  switch (a.sourceModule) {
    case 'TASKS':
    case 'CHECKLISTS':
      return {kind: 'task', workspaceId: ws, taskId: a.sourceResourceId};
    case 'APPROVALS':
      return {kind: 'approval', workspaceId: ws, approvalId: a.sourceResourceId};
    case 'PROJECTS':
    case 'MILESTONES':
      return {kind: 'project', workspaceId: ws, projectId: a.sourceResourceId};
    case 'HR_LEAVE':
      return {kind: 'leave_home', workspaceId: ws, tab: 'approvals'};
    case 'HR_ATTENDANCE':
      return {kind: 'attendance_home', workspaceId: ws};
    case 'WORKLOAD':
      return {kind: 'workload_home', workspaceId: ws};
    default:
      return null;
  }
}

export function ActionCenterPanel({scope, compact}: {scope: ConfirmedScope; compact?: boolean}): React.JSX.Element | null {
  const [showSnoozed, setShowSnoozed] = useState(false);
  const q = useScopedQuery({scope, key: ['action-center', showSnoozed ? 'all' : 'open'], enabled: true, load: useCallback((s: AbortSignal) => loadActionCenter(scope, showSnoozed, s), [scope, showSnoozed])});
  const [busy, setBusy] = useState(false);
  if (q.data == null) {
    return compact === true ? null : (
      <Text variant="bodySm" color="muted">
        {q.status === 'loading' ? 'Loading…' : q.error ?? 'Unavailable.'}
      </Text>
    );
  }
  const items = compact === true ? q.data.items.slice(0, 3) : q.data.items;
  const run = async (work: () => Promise<{result: {ok: boolean}; stillCurrent: boolean}>): Promise<void> => {
    setBusy(true);
    const r = await work();
    setBusy(false);
    if (r.stillCurrent && !r.result.ok) {
      Alert.alert('Not changed', 'This needs a connection.');
    }
    q.refresh();
  };
  return (
    <View>
      {compact === true && <SectionHeader title="Needs you" meta={String(q.data.totalCount)} />}
      {items.length === 0 && (
        <Text variant="bodySm" color="muted" style={styles.pad}>
          Nothing needs you right now.
        </Text>
      )}
      {items.map(a => {
        const target = actionTarget(a);
        return (
          <ListRow
            key={a.actionKey}
            title={a.title}
            subtitle={[CATEGORY_LABEL[a.category] ?? a.category, a.reason, a.deadline != null ? `by ${new Date(a.deadline).toLocaleDateString()}` : null, a.snoozedUntil != null ? 'snoozed' : null].filter(Boolean).join(' · ')}
            onPress={target != null ? () => openTarget(target) : undefined}
            trailing={
              <Button
                label="…"
                size="sm"
                variant="ghost"
                disabled={busy}
                accessibilityLabel={`Snooze or dismiss: ${a.title}`}
                onPress={() =>
                  Alert.alert(a.title, undefined, [
                    {text: 'Snooze 1 hour', onPress: () => void run(() => snoozeAction(scope, a.actionKey, 60))},
                    {text: 'Snooze until tomorrow', onPress: () => void run(() => snoozeAction(scope, a.actionKey, 24 * 60))},
                    ...(a.canDismiss ? [{text: 'Dismiss', style: 'destructive' as const, onPress: () => void run(() => dismissAction(scope, a.actionKey, a.category))}] : []),
                    {text: 'Cancel', style: 'cancel' as const},
                  ])
                }
              />
            }
          />
        );
      })}
      {compact !== true && (
        <View style={styles.row}>
          <Button label={showSnoozed ? 'Hide snoozed' : `Show snoozed (${q.data.snoozedCount})`} size="sm" variant="ghost" onPress={() => setShowSnoozed(v => !v)} />
          <Button label="Restore dismissed and snoozed" size="sm" variant="ghost" disabled={busy} onPress={() => void run(() => restoreActions(scope))} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pad: {paddingHorizontal: spacing.base, paddingVertical: spacing.xs},
  row: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
