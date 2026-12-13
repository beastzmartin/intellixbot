/**
 * Repo unit 14 — action center (GET …/dashboards/action-center): what needs
 * the person now, with snooze, dismiss and "show snoozed / restore".
 * Used on the Workspace home (compact, max 3 urgent items + See all) and
 * inside the dashboard.
 */

import React, {useCallback, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Panel} from '../../../components/Panel';
import {ActionMenuSheet, type ActionMenuItem} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Icon, type IconName} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {ListRow} from '../../../design/components/ListRow';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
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

/** Leading SVG per item: urgency first, otherwise the module the item comes from. */
export function actionIcon(a: Pick<ActionItem, 'category' | 'sourceModule'>): IconName {
  if (a.category === 'CRITICAL') {
    return 'alert';
  }
  switch (a.sourceModule) {
    case 'TASKS':
      return 'check-circle';
    case 'CHECKLISTS':
      return 'list-checks';
    case 'APPROVALS':
      return 'inbox';
    case 'PROJECTS':
    case 'MILESTONES':
      return 'folder';
    case 'HR_LEAVE':
      return 'calendar';
    case 'HR_ATTENDANCE':
      return 'clock';
    case 'WORKLOAD':
      return 'users';
    default:
      return 'bell';
  }
}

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
  const tokens = useTheme();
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
  // Items open the screen of their source module, so only offer the ones this workspace lets the person open.
  const canTasks = useCapability('tasks.read', scope) === 'allowed';
  const canApprovals = useCapability('approvals.read', scope) === 'allowed';
  const canProjects = useCapability('projects.read', scope) === 'allowed';
  const canLeaveView = useCapability('leave.view', scope) === 'allowed';
  const canLeaveApprove = useCapability('leave.approve', scope) === 'allowed';
  const canHrmsLeave = useCapability('hrms.leave', scope) === 'allowed';
  const canHrmsLeaveApprove = useCapability('hrms.leaveApprove', scope) === 'allowed';
  const canAttendanceView = useCapability('attendance.view', scope) === 'allowed';
  const canAttendanceTeam = useCapability('attendance.team', scope) === 'allowed';
  const canWorkload = useCapability('workload.read', scope) === 'allowed';
  const canLeave = canLeaveView || canLeaveApprove || canHrmsLeave || canHrmsLeaveApprove;
  const canAttendance = canAttendanceView || canAttendanceTeam;
  const permits = (a: Pick<ActionItem, 'sourceModule'>): boolean => {
    switch (a.sourceModule) {
      case 'TASKS':
      case 'CHECKLISTS':
        return canTasks;
      case 'APPROVALS':
        return canApprovals;
      case 'PROJECTS':
      case 'MILESTONES':
        return canProjects;
      case 'HR_LEAVE':
        return canLeave;
      case 'HR_ATTENDANCE':
        return canAttendance;
      case 'WORKLOAD':
        return canWorkload;
      default:
        return true;
    }
  };

  if (q.data == null) {
    if (compact === true) {
      if (q.status === 'loading') {
        return (
          <Panel quiet flush title="Needs you">
            <SkeletonList rows={2} leading="square" label="Loading items needing your attention" />
          </Panel>
        );
      }
      return (
        <Panel quiet flush title="Needs you">
          <Text variant="bodySm" color="muted" accessibilityLiveRegion="polite">
            {q.status === 'offline' ? 'Offline. Items that need you will appear when you’re back online.' : 'Couldn’t load the items that need you.'}
          </Text>
          {q.status !== 'offline' && <Button label="Try again" variant="ghost" size="sm" onPress={q.refresh} />}
        </Panel>
      );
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

  const permitted = q.data.items.filter(permits);
  const items = compact === true ? permitted.slice(0, 3) : permitted;
  const totalCount = permitted.length === q.data.items.length ? q.data.totalCount : permitted.length;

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

  const compactRows = items.map((a, i) => {
    const target = actionTarget(a);
    const context = [a.reason ?? CATEGORY_LABEL[a.category] ?? a.category, a.deadline != null ? `by ${new Date(a.deadline).toLocaleDateString()}` : null, a.snoozedUntil != null ? 'snoozed' : null]
      .filter(Boolean)
      .join(' · ');
    return (
      <View key={a.actionKey} style={[styles.compactRow, i > 0 && {borderTopWidth: hairlineWidth, borderTopColor: tokens.hairline}]}>
        <Pressable
          onPress={target != null ? () => openTarget(target) : undefined}
          disabled={target == null}
          accessibilityRole={target != null ? 'button' : 'text'}
          accessibilityLabel={`${a.title}. ${context}`}
          style={({pressed}) => [styles.compactMain, pressed && {backgroundColor: tokens.surfacePressed}]}
        >
          <Icon name={actionIcon(a)} size={20} color={a.category === 'CRITICAL' ? tokens.semanticDanger : tokens.textSecondary} />
          <View style={styles.flex}>
            <Text variant="labelMd" numberOfLines={2}>
              {a.title}
            </Text>
            <Text variant="bodySm" color="secondary" numberOfLines={1}>
              {context}
            </Text>
          </View>
        </Pressable>
        <IconButton icon="more" label={`Snooze or dismiss: ${a.title}`} disabled={busy} onPress={() => setMenuItem(a)} />
      </View>
    );
  });

  const rows = items.map(a => {
    const target = actionTarget(a);
    // The menu button sits beside the row, not inside it: a button inside a pressable row is
    // invalid nesting on web (validateDOMNesting) and two nested targets on native (DEC-336).
    return (
      <View key={a.actionKey} style={styles.actionRow}>
        <View style={styles.flex}>
          <ListRow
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
          />
        </View>
        <IconButton icon="more" label={`Snooze or dismiss: ${a.title}`} disabled={busy} onPress={() => setMenuItem(a)} />
      </View>
    );
  });

  const menu = (
    <ActionMenuSheet
      visible={menuItem != null}
      title={menuItem?.title ?? 'Action'}
      subtitle={menuItem != null ? CATEGORY_LABEL[menuItem.category] ?? menuItem.category : null}
      items={menuActions}
      onClose={() => setMenuItem(null)}
    />
  );
  const banner =
    errorBanner != null ? (
      <View accessibilityRole="alert" style={[styles.errorBanner, {backgroundColor: tokens.semanticWarningSurface}]}>
        <Icon name="alert" color={tokens.semanticWarning} size={16} />
        <Text variant="bodySm" color="warning" style={styles.flex}>
          {errorBanner}
        </Text>
      </View>
    ) : null;

  if (compact === true) {
    return (
      <Panel
        quiet
        flush
        title={`Needs you${totalCount > 0 ? ` · ${totalCount}` : ''}`}
        action={onSeeAll != null && totalCount > 0 ? {label: 'See all', onPress: onSeeAll} : undefined}
      >
        {banner}
        {items.length === 0 ? (
          <View style={styles.emptyRow}>
            <Icon name="check-circle" size={20} color={tokens.textSecondary} />
            <Text variant="bodySm" color="secondary" style={styles.flex}>
              Nothing needs you right now.
            </Text>
          </View>
        ) : (
          <View>{compactRows}</View>
        )}
        {menu}
      </Panel>
    );
  }

  return (
    <View style={styles.wrap}>
      {banner}
      {items.length === 0 ? (
        <Text variant="bodySm" color="muted" style={styles.pad}>
          Nothing needs you right now.
        </Text>
      ) : (
        <View>{rows}</View>
      )}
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
      {menu}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.xs},
  flex: {flex: 1},
  actionRow: {flexDirection: 'row', alignItems: 'center', paddingRight: spacing.xs},
  compactRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  compactMain: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56, paddingVertical: spacing.sm, borderRadius: radius.md},
  emptyRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48},
  compactHead: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xs,
    paddingTop: spacing.xs,
  },
  pad: {paddingHorizontal: spacing.base, paddingVertical: spacing.xs},
  row: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
  },
});
