/**
 * Repo unit 14 — workspace dashboard on the phone.
 *
 * 1. Resolve which dashboards this person may use (GET …/dashboards/resolve);
 *    the server's active one is selected first.
 * 2. Draw the server's layout (GET …/layout) in order. Widgets the app knows
 *    are drawn from GET …/overview with the chart kit; any other widget shows
 *    a safe placeholder ("open on the web") instead of breaking the screen.
 * 3. Action center (snooze / dismiss / restore) is part of the screen.
 * 4. Edit: reorder (Up / Down), remove, add from the catalog, save with the
 *    layout revision (409 → reload and say so), reset to the default.
 *
 * Reads are cached for offline viewing; edits are online only.
 */

import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {BarChart, LineChart, MetricCard, MetricGrid, ProgressBar} from '../../../components/charts';
import {InPanelContext} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {IconButton} from '../../../design/components/IconButton';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonBlock, SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {openTarget} from '../../../navigation/openTarget';
import {useScope} from '../../workspaces';
import {loadLayout, loadOverview, loadWidgetCatalog, resetLayout, resolveDashboard, saveLayout} from '../api';
import {addSlot, isRenderableWidget, moveItem, removeSlot, sameLayout} from '../logic';
import {LayoutSchema, OverviewSchema, ResolveSchema, type LayoutSlot, type Overview, type WidgetDef} from '../schemas';

import {ActionCenterPanel} from './ActionCenterPanel';

export function DashboardScreen(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const online = useIsOnline();
  const canDashboard = useCapability('dashboard.read', scope) === 'allowed';
  const canCustom = useCapability('dashboard.custom', scope) === 'allowed';
  const resolve = useCachedScopedQuery({scope, key: ['dash-resolve'], enabled: canCustom, namespace: 'dash-resolve', schema: ResolveSchema, load: useCallback((s: AbortSignal) => resolveDashboard(scope, s), [scope])});
  const [perspective, setPerspective] = useState<string | null>(null);
  useEffect(() => {
    if (canCustom && perspective == null && resolve.data != null) {
      setPerspective(resolve.data.activeDashboard);
    }
  }, [canCustom, resolve.data, perspective]);
  const ready = canCustom && perspective != null;
  const layout = useCachedScopedQuery({scope, key: ['dash-layout', perspective], enabled: ready, namespace: `dash-layout:${perspective ?? ''}`, schema: LayoutSchema, load: useCallback((s: AbortSignal) => loadLayout(scope, perspective, s), [scope, perspective])});
  const overview = useCachedScopedQuery({scope, key: ['dash-overview', perspective], enabled: ready, namespace: `dash-overview:${perspective ?? ''}`, schema: OverviewSchema, load: useCallback((s: AbortSignal) => loadOverview(scope, perspective, s), [scope, perspective])});
  const [draft, setDraft] = useState<LayoutSlot[] | null>(null);
  const [catalog, setCatalog] = useState<WidgetDef[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  if (!canCustom && !canDashboard) {
    return (
      <ScreenState
        kind="denied"
        message="Dashboards aren’t available for your role in this workspace."
      />
    );
  }
  if (!canCustom) {
    return (
      <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.body}>
        <ActionCenterPanel scope={scope} />
        <Text variant="bodySm" color="muted">
          Custom dashboards require dashboard view permission in this workspace.
        </Text>
      </ScrollView>
    );
  }
  if (resolve.data == null) {
    if (resolve.status === 'loading') {
      return (
        <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
          <SkeletonList rows={5} leading="none" label="Loading dashboard" />
        </View>
      );
    }
    return <ScreenState kind={resolve.status === 'denied' ? 'denied' : resolve.status === 'offline' ? 'offline' : 'error'} message={resolve.error} onRetry={resolve.refresh} />;
  }
  const slots = draft ?? layout.data?.widgets ?? [];
  const editing = draft != null;

  const save = async (): Promise<void> => {
    if (layout.data == null || draft == null || perspective == null) {
      return;
    }
    if (sameLayout(draft, layout.data.widgets)) {
      setDraft(null);
      return;
    }
    setBusy(true);
    const r = await saveLayout(scope, perspective, draft, layout.data.revision);
    setBusy(false);
    if (!r.stillCurrent) {
      return;
    }
    if (!r.result.ok) {
      if (r.result.status === 409) {
        setToastMessage('Your dashboard was updated on another device and reloaded.');
        setDraft(null);
        layout.refresh();
        return;
      }
      setToastMessage(r.result.isNetworkError ? 'Saving the layout needs a connection.' : r.result.problem.detail ?? 'Could not save layout.');
      return;
    }
    setDraft(null);
    setToastMessage('Dashboard layout saved.');
    layout.refresh();
  };

  const confirmReset = async (): Promise<void> => {
    if (perspective == null) {
      return;
    }
    setBusy(true);
    const r = await resetLayout(scope, perspective);
    setBusy(false);
    setResetConfirmOpen(false);
    if (r.stillCurrent && !r.result.ok) {
      setToastMessage(r.result.isNetworkError ? 'This needs a connection.' : r.result.problem.detail ?? 'Could not reset layout.');
    } else if (r.stillCurrent) {
      setToastMessage('Dashboard reset to default.');
    }
    setDraft(null);
    layout.refresh();
  };

  const openCatalog = async (): Promise<void> => {
    if (perspective == null) {
      return;
    }
    const r = await loadWidgetCatalog(scope, perspective, undefined);
    if (r != null && r.ok) {
      setCatalog(r.data.widgets);
    } else {
      setToastMessage('The widget list could not be loaded.');
    }
  };

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.body}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={layout.refreshing || overview.refreshing} onRefresh={() => {layout.refresh(); overview.refresh(); resolve.refresh();}} />}
    >
      {(layout.stale || overview.stale) && <SyncNotice stale syncedAt={overview.syncedAt ?? layout.syncedAt} offline={!online} />}
      {resolve.data.eligibleDashboards.length > 1 && (
        <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Dashboard view">
          {resolve.data.eligibleDashboards.map(d => (
            <Chip
              key={d.key}
              label={d.label}
              role="radio"
              selected={perspective === d.key}
              disabled={editing}
              onPress={() => setPerspective(d.key)}
            />
          ))}
        </View>
      )}
      <View style={styles.row}>
        {!editing ? (
          <>
            <Button label="Edit layout" size="sm" variant="secondary" disabled={!online || layout.data == null} onPress={() => setDraft([...(layout.data?.widgets ?? [])])} />
            <Button label="Reset" size="sm" variant="ghost" disabled={!online || layout.data?.isCustomized !== true} onPress={() => setResetConfirmOpen(true)} />
          </>
        ) : (
          <>
            <Button label="Save layout" size="sm" loading={busy} onPress={() => void save()} />
            <Button label="Add widget" size="sm" variant="secondary" onPress={() => void openCatalog()} />
            <Button label="Cancel" size="sm" variant="ghost" onPress={() => setDraft(null)} />
          </>
        )}
      </View>

      {layout.data == null ? (
        layout.status === 'loading' ? (
          <SkeletonList rows={4} leading="none" label="Loading widgets" />
        ) : (
          <ScreenState kind={layout.status === 'offline' ? 'offline' : 'error'} message={layout.error} onRetry={layout.refresh} />
        )
      ) : (
        slots.map((slot, i) => (
          <View key={slot.instanceId} style={[styles.card, {backgroundColor: tokens.surfaceSecondary}]}>
            <View style={styles.cardHead}>
              <Text variant="labelMd" style={styles.flex}>
                {slot.title ?? slot.widgetId}
              </Text>
              {editing && (
                <View style={styles.row}>
                  <IconButton icon="chevron-up" label={`Move ${slot.title ?? slot.widgetId} up`} disabled={i === 0} onPress={() => setDraft(d => moveItem(d ?? [], i, -1))} />
                  <IconButton icon="chevron-down" label={`Move ${slot.title ?? slot.widgetId} down`} disabled={i === slots.length - 1} onPress={() => setDraft(d => moveItem(d ?? [], i, 1))} />
                  <Button label="Remove" size="sm" variant="ghost" accessibilityLabel={`Remove ${slot.title ?? slot.widgetId}`} onPress={() => setDraft(d => removeSlot(d ?? [], slot.instanceId))} />
                </View>
              )}
            </View>
            <InPanelContext.Provider value>
              <WidgetBody widgetId={slot.widgetId} overview={overview.data} />
            </InPanelContext.Provider>
          </View>
        ))
      )}

      {catalog != null && (
        <Sheet title="Add a widget" onClose={() => setCatalog(null)}>
          {catalog.map(def => (
            <ListRow
              key={def.id}
              title={def.title}
              subtitle={`${def.description ?? ''}${isRenderableWidget(def.id) ? '' : ' (shown on the web only)'}`}
              onPress={() => {
                const next = addSlot(slots, def);
                if (next == null) {
                  setToastMessage('This widget is already on the dashboard.');
                  return;
                }
                setDraft(next);
                setCatalog(null);
              }}
            />
          ))}
        </Sheet>
      )}
    </ScrollView>
    <ConfirmActionSheet
      visible={resetConfirmOpen}
      title="Reset dashboard?"
      summary="Your custom widget arrangement will be replaced by the default layout."
      confirmLabel="Reset layout"
      destructive
      busy={busy}
      onClose={() => setResetConfirmOpen(false)}
      onConfirm={confirmReset}
    />
    {toastMessage != null && <Toast message={toastMessage} />}
    </View>
  );
}

/** Known widgets draw from the overview; anything else is a safe placeholder. */
export function WidgetBody({widgetId, overview}: {widgetId: string; overview: Overview | null}): React.JSX.Element {
  const scope = useScope();
  if (!isRenderableWidget(widgetId)) {
    return (
      <Text variant="bodySm" color="muted" accessibilityLabel="This widget isn’t available in the app">
        This widget isn’t available in the app yet. Open the dashboard on the web to see it.
      </Text>
    );
  }
  if (widgetId === 'smart_action_center') {
    return <ActionCenterPanel scope={scope} compact />;
  }
  if (overview == null) {
    return (
      <View style={styles.stack}>
        <SkeletonBlock width="70%" height={14} />
        <SkeletonBlock width="45%" height={12} />
      </View>
    );
  }
  const num = (k: string): number | null => {
    const v = overview.summary?.[k];
    return typeof v === 'number' ? v : null;
  };
  const c = overview.charts;
  switch (widgetId) {
    case 'workspace_kpis':
      return (
        <MetricGrid>
          <MetricCard label="Tasks" value={num('totalTasks')} />
          <MetricCard label="Completed" value={num('completedTasks')} />
          <MetricCard label="Pending" value={num('pendingTasks')} />
          <MetricCard label="Overdue" value={num('overdueTasks')} tone={(num('overdueTasks') ?? 0) > 0 ? 'danger' : 'default'} />
          <MetricCard label="Active projects" value={num('activeProjects')} />
          <MetricCard label="Approvals waiting" value={num('pendingApprovals')} />
        </MetricGrid>
      );
    case 'task_completion_trend':
      return <LineChart title="Completed per day" data={(c?.completionTrend ?? []).slice(-14).map(p => ({label: p.date.slice(5, 10), value: p.completed}))} />;
    case 'status_distribution':
      return <BarChart title="By status" data={(c?.statusDistribution ?? []).map(p => ({label: p.label, value: p.count}))} />;
    case 'priority_breakdown':
      return <BarChart title="By priority" data={(c?.priorityBreakdown ?? []).map(p => ({label: p.label, value: p.count}))} />;
    case 'upcoming_deadlines':
      return <BarChart title="Deadlines" data={(c?.upcomingDeadlines ?? []).map(p => ({label: p.label, value: p.count}))} />;
    case 'project_health_list': {
      const projects = c?.projectCompletionRates ?? overview.sections?.projects ?? [];
      return projects.length === 0 ? (
        <Text variant="bodySm" color="muted">
          No projects yet.
        </Text>
      ) : (
        <View style={styles.stack}>
          {projects.slice(0, 8).map(p => (
            <ProgressBar key={p.id} label={`${p.name}${p.health != null ? ` · ${p.health.toLowerCase().replace(/_/g, ' ')}` : ''}`} value={p.progress} max={100} valueLabel={`${Math.round(p.progress)}%`} tone={p.health === 'AT_RISK' || p.health === 'OFF_TRACK' ? 'danger' : 'brand'} />
          ))}
        </View>
      );
    }
    case 'team_workload_table':
      return (
        <View>
          {(c?.workloadDistribution ?? []).slice(0, 10).map(w => (
            <ListRow key={w.userId} title={w.name} subtitle={`${w.activeTasks} active${w.overdueTasks > 0 ? ` · ${w.overdueTasks} overdue` : ''}`} meta={w.loadBand?.toLowerCase() ?? null} />
          ))}
        </View>
      );
    case 'approval_review_queue':
      return (
        <View style={styles.stack}>
          <Text variant="bodyMd">{num('pendingApprovals') ?? overview.sections?.pendingApprovals?.length ?? 0} waiting for a decision.</Text>
          <Button label="Open approvals" size="sm" variant="secondary" onPress={() => openTarget({kind: 'approvals_home', workspaceId: scope.workspaceId})} />
        </View>
      );
    case 'recent_activity':
      return (
        <Text variant="bodySm" color="secondary">
          {(overview.sections?.recentActivity ?? []).length > 0 ? `${(overview.sections?.recentActivity ?? []).length} recent changes.` : 'No recent changes.'} See Workspace → Activity for the full feed.
        </Text>
      );
    default:
      return (
        <Text variant="bodySm" color="muted">
          This widget isn’t available in the app yet.
        </Text>
      );
  }
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  body: {
    padding: spacing.base,
    gap: spacing.md,
    paddingBottom: spacing['3xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  row: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  card: {borderRadius: radius.lg, padding: spacing.base, gap: spacing.sm},
  cardHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  stack: {gap: spacing.xs},
});
