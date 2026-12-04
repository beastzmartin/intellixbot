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
import {Alert, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {BarChart, LineChart, MetricCard, MetricGrid, ProgressBar} from '../../../components/charts';
import {Chips, SheetModal} from '../../../components/forms';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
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
  const resolve = useCachedScopedQuery({scope, key: ['dash-resolve'], enabled: true, namespace: 'dash-resolve', schema: ResolveSchema, load: useCallback((s: AbortSignal) => resolveDashboard(scope, s), [scope])});
  const [perspective, setPerspective] = useState<string | null>(null);
  useEffect(() => {
    if (perspective == null && resolve.data != null) {
      setPerspective(resolve.data.activeDashboard);
    }
  }, [resolve.data, perspective]);
  const ready = perspective != null;
  const layout = useCachedScopedQuery({scope, key: ['dash-layout', perspective], enabled: ready, namespace: `dash-layout:${perspective ?? ''}`, schema: LayoutSchema, load: useCallback((s: AbortSignal) => loadLayout(scope, perspective, s), [scope, perspective])});
  const overview = useCachedScopedQuery({scope, key: ['dash-overview', perspective], enabled: ready, namespace: `dash-overview:${perspective ?? ''}`, schema: OverviewSchema, load: useCallback((s: AbortSignal) => loadOverview(scope, perspective, s), [scope, perspective])});
  const [draft, setDraft] = useState<LayoutSlot[] | null>(null);
  const [catalog, setCatalog] = useState<WidgetDef[] | null>(null);
  const [busy, setBusy] = useState(false);

  if (resolve.data == null) {
    return <ScreenState kind={resolve.status === 'loading' ? 'loading' : resolve.status === 'denied' ? 'denied' : resolve.status === 'offline' ? 'offline' : 'error'} message={resolve.error} onRetry={resolve.refresh} />;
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
        Alert.alert('Layout changed elsewhere', 'Your dashboard was updated on another device. It has been reloaded; make your change again.');
        setDraft(null);
        layout.refresh();
        return;
      }
      Alert.alert('Not saved', r.result.isNetworkError ? 'Saving the layout needs a connection.' : r.result.problem.detail ?? 'Try again.');
      return;
    }
    setDraft(null);
    layout.refresh();
  };

  const reset = (): void => {
    if (perspective == null) {
      return;
    }
    Alert.alert('Reset dashboard?', 'Your arrangement is replaced by the default for this dashboard.', [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Reset',
        style: 'destructive',
        onPress: async () => {
          const r = await resetLayout(scope, perspective);
          if (r.stillCurrent && !r.result.ok) {
            Alert.alert('Not reset', r.result.isNetworkError ? 'This needs a connection.' : r.result.problem.detail ?? 'Try again.');
          }
          setDraft(null);
          layout.refresh();
        },
      },
    ]);
  };

  const openCatalog = async (): Promise<void> => {
    if (perspective == null) {
      return;
    }
    const r = await loadWidgetCatalog(scope, perspective, undefined);
    if (r != null && r.ok) {
      setCatalog(r.data.widgets);
    } else {
      Alert.alert('Catalog unavailable', 'The widget list could not be loaded.');
    }
  };

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.body}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={layout.refreshing || overview.refreshing} onRefresh={() => {layout.refresh(); overview.refresh(); resolve.refresh();}} />}
    >
      {(layout.stale || overview.stale) && <SyncNotice stale syncedAt={overview.syncedAt ?? layout.syncedAt} offline={!online} />}
      {resolve.data.eligibleDashboards.length > 1 && (
        <Chips label="Dashboard" options={resolve.data.eligibleDashboards.map(d => ({value: d.key, label: d.label}))} value={perspective} disabled={editing} onChange={k => setPerspective(k)} />
      )}
      <View style={styles.row}>
        {!editing ? (
          <>
            <Button label="Edit layout" size="sm" variant="secondary" disabled={!online || layout.data == null} onPress={() => setDraft([...(layout.data?.widgets ?? [])])} />
            <Button label="Reset" size="sm" variant="ghost" disabled={!online || layout.data?.isCustomized !== true} onPress={reset} />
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
        <ScreenState kind={layout.status === 'loading' ? 'loading' : layout.status === 'offline' ? 'offline' : 'error'} message={layout.error} onRetry={layout.refresh} />
      ) : (
        slots.map((slot, i) => (
          <View key={slot.instanceId} style={[styles.card, {borderColor: tokens.borderDefault, backgroundColor: tokens.surface}]}>
            <View style={styles.cardHead}>
              <Text variant="labelMd" style={styles.flex}>
                {slot.title ?? slot.widgetId}
              </Text>
              {editing && (
                <View style={styles.row}>
                  <Button label="↑" size="sm" variant="ghost" accessibilityLabel={`Move ${slot.title ?? slot.widgetId} up`} disabled={i === 0} onPress={() => setDraft(d => moveItem(d ?? [], i, -1))} />
                  <Button label="↓" size="sm" variant="ghost" accessibilityLabel={`Move ${slot.title ?? slot.widgetId} down`} disabled={i === slots.length - 1} onPress={() => setDraft(d => moveItem(d ?? [], i, 1))} />
                  <Button label="Remove" size="sm" variant="ghost" accessibilityLabel={`Remove ${slot.title ?? slot.widgetId}`} onPress={() => setDraft(d => removeSlot(d ?? [], slot.instanceId))} />
                </View>
              )}
            </View>
            <WidgetBody widgetId={slot.widgetId} overview={overview.data} />
          </View>
        ))
      )}

      {catalog != null && (
        <SheetModal visible title="Add a widget" onClose={() => setCatalog(null)}>
          {catalog.map(def => (
            <ListRow
              key={def.id}
              title={def.title}
              subtitle={`${def.description ?? ''}${isRenderableWidget(def.id) ? '' : ' (shown on the web only)'}`}
              onPress={() => {
                const next = addSlot(slots, def);
                if (next == null) {
                  Alert.alert('Already on the dashboard', 'This widget can appear only once.');
                  return;
                }
                setDraft(next);
                setCatalog(null);
              }}
            />
          ))}
        </SheetModal>
      )}
    </ScrollView>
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
      <Text variant="bodySm" color="muted">
        Loading…
      </Text>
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
  body: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['3xl']},
  row: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  card: {borderWidth: 1, borderRadius: radius.md, padding: spacing.sm, gap: spacing.sm},
  cardHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  stack: {gap: spacing.xs},
});
