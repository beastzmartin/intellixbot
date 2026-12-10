/**
 * Repo unit 14 — action center (GET …/dashboards/action-center): what needs
 * the person now, with snooze, dismiss and "show snoozed / restore".
 * Used on the Workspace home (compact, max 3 urgent items + See all) and
 * inside the dashboard.
 */

import React, {useCallback, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useScopedQuery} from '../../../api/scoped';
import {Notice} from '../../../components/workflow';
import {ActionMenuSheet, type ActionMenuItem} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {IconButton} from '../../../design/components/IconButton';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {spacing} from '../../../design/theme';
import type {DeepLinkTarget} from '../../../infrastructure/deep-linking';
import {openTarget} from '../../../navigation/openTarget';
import type {ConfirmedScope} from '../../workspaces/types';
import {dismissAction, loadActionCenter, restoreActions, snoozeAction} from '../api';
import type {ActionItem} from '../schemas';

const CATEGORY_LABEL: Record<string, string> = {
  CRITICAL: 'Critical',
  HIGH_PRIORITY: 'High priority',
  DUE_TODAY: 'Due today',
  UPCOMING: 'Upcoming',
  AWAITING_ACTION: 'Waiting on you',
  INFORMATIONAL: 'For your information',
};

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

export function ActionCenterPanel({
  scope,
  compact,
  onSeeAll,
}: {
  scope: ConfirmedScope;
  compact?: boolean;
  onSeeAll?: (() => void) | undefined;
}): React.JSX.Element | null {
  const [showSnoozed, setShowSnoozed] = useState(false);
  const q = useScopedQuery({
    scope,
    key: ['action-center', showSnoozed ? 'all' : 'open'],
    enabled: true,
    load: useCallback((s: AbortSignal) => loadActionCenter(scope, showSnoozed, s), [scope, showSnoozed]),
  });
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [menuItem, setMenuItem] = useState<ActionItem | null>(null);

  if (q.data == null) {
    if (compact === true) {
      return q.status === 'loading' ? <SkeletonList rows={2} label="Loading items needing your attention" /> : null;
    }
    if (q.status === 'loading') {
      return <SkeletonList rows={3} label="Loading action center" />;
    }
    return (
      <Text variant="bodySm" color="muted">
        {q.error ?? 'Unavailable.'}
      </Text>
    );
  }

  const items = compact === true ? q.data.items.slice(0, 3) : q.data.items;

  const run = async (work: () => Promise<{result: {ok: boolean}; stillCurrent: boolean}>): Promise<void> => {
    setBusy(true);
    setErrorBanner(null);
    const r = await work();
    setBusy(false);
    if (r.stillCurrent && !r.result.ok) {
      setErrorBanner('Could not update item. Check your connection.');
    }
    q.refresh();
  };

  const menuActions: ActionMenuItem[] =
    menuItem == null
      ? []
      : [
          {
            label: 'Snooze 1 hour',
            icon: 'clock',
            onPress: () => void run(() => snoozeAction(scope, menuItem.actionKey, 60)),
          },
          {
            label: 'Snooze until tomorrow',
            icon: 'calendar',
            onPress: () => void run(() => snoozeAction(scope, menuItem.actionKey, 24 * 60)),
          },
          ...(menuItem.canDismiss
            ? [
                {
                  label: 'Dismiss',
                  icon: 'close' as const,
                  destructive: true,
                  onPress: () => void run(() => dismissAction(scope, menuItem.actionKey, menuItem.category)),
                },
              ]
            : []),
        ];

  const rows = items.map(a => {
    const target = actionTarget(a);
    return (
      <ListRow
        key={a.actionKey}
        title={a.title}
        subtitle={[
          CATEGORY_LABEL[a.category] ?? a.category,
          a.reason,
          a.deadline != null ? `by ${new Date(a.deadline).toLocaleDateString()}` : null,
          a.snoozedUntil != null ? 'snoozed' : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        onPress={target != null ? () => openTarget(target) : undefined}
        trailing={
          <IconButton
            icon="more"
            label={`Snooze or dismiss: ${a.title}`}
            disabled={busy}
            onPress={() => setMenuItem(a)}
          />
        }
      />
    );
  });

  return (
    <View style={styles.wrap}>
      {compact === true && (
        <View style={styles.compactHead}>
          <Text variant="labelSm" color="secondary" accessibilityRole="header" style={styles.flex}>
            Needs you{q.data.totalCount > 0 ? ` (${q.data.totalCount})` : ''}
          </Text>
          {onSeeAll != null && q.data.totalCount > 0 && (
            <Pressable
              onPress={onSeeAll}
              accessibilityRole="link"
              accessibilityLabel="See all urgent items"
              hitSlop={10}
            >
              <Text variant="labelSm" color="brand">
                See all
              </Text>
            </Pressable>
          )}
        </View>
      )}
      {errorBanner != null && <Notice tone="warning" text={errorBanner} />}
      {items.length === 0 ? (
        <Text variant="bodySm" color="muted" style={styles.pad}>
          Nothing needs you right now.
        </Text>
      ) : compact === true ? (
        <ListGroup>{rows}</ListGroup>
      ) : (
        <View>{rows}</View>
      )}
      {compact !== true && (
        <View style={styles.row}>
          <Button
            label={showSnoozed ? 'Hide snoozed' : `Show snoozed (${q.data.snoozedCount})`}
            size="sm"
            variant="ghost"
            onPress={() => setShowSnoozed(v => !v)}
          />
          <Button
            label="Restore dismissed and snoozed"
            size="sm"
            variant="ghost"
            disabled={busy}
            onPress={() => void run(() => restoreActions(scope))}
          />
        </View>
      )}
      <ActionMenuSheet
        visible={menuItem != null}
        title={menuItem?.title ?? 'Action'}
        subtitle={menuItem != null ? CATEGORY_LABEL[menuItem.category] ?? menuItem.category : null}
        items={menuActions}
        onClose={() => setMenuItem(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.xs},
  flex: {flex: 1},
  compactHead: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xs,
    paddingTop: spacing.xs,
  },
  pad: {paddingHorizontal: spacing.base, paddingVertical: spacing.xs},
  row: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
