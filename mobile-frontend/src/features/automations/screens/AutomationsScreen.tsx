/**
 * Automations (Quick Rules) — Mobile Part 12. Plan usage, rules with status filters and search, each rule's
 * recent live runs, and switching a rule on or off. Rules are created and edited in the Web Quick Rules
 * form; this screen says so instead of offering an editor that could drop parts of a rule.
 */

import React, {useCallback, useEffect, useState} from 'react';
import {Alert, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope} from '../../workspaces';
import {
  RUN_STATUS_TEXT,
  fetchAutomationRules,
  fetchAutomationRuns,
  fetchAutomationUsage,
  setAutomationActive,
  usageText,
  type AutomationRule,
  type RuleStatusFilter,
} from '../api';

const FILTERS: ReadonlyArray<{value: RuleStatusFilter; label: string}> = [
  {value: null, label: 'All'},
  {value: 'ACTIVE', label: 'On'},
  {value: 'PAUSED', label: 'Paused'},
  {value: 'DRAFT', label: 'Draft'},
  {value: 'ERROR', label: 'Needs attention'},
];

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  ACTIVE: 'success',
  PAUSED: 'warning',
  ERROR: 'danger',
  DRAFT: 'neutral',
};
const STATUS_LABEL: Record<string, string> = {ACTIVE: 'On', PAUSED: 'Paused', ERROR: 'Needs attention', DRAFT: 'Draft', ARCHIVED: 'Archived'};

const when = (iso?: string | null): string => (iso ? new Date(iso).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'}) : 'never');

export function AutomationsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canRead = useCapability('automations.read') === 'allowed';
  const [status, setStatus] = useState<RuleStatusFilter>(null);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<AutomationRule | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 300);
    return () => clearTimeout(t);
  }, [searchText]);

  const list = useScopedQuery({
    scope,
    key: ['automations', status ?? 'all', search],
    enabled: canRead,
    load: useCallback((s: AbortSignal) => fetchAutomationRules(scope, {search, status}, s), [scope, search, status]),
  });
  const usage = useScopedQuery({
    scope,
    key: ['automations-usage'],
    enabled: canRead,
    load: useCallback((s: AbortSignal) => fetchAutomationUsage(scope, s), [scope]),
  });

  if (!canRead) {
    return <ScreenState kind="denied" message="Automations aren’t available with your access in this workspace." />;
  }

  const refresh = (): void => {
    list.refresh();
    usage.refresh();
  };

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={refresh} />}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.column}>
        {usage.data != null && (
          <MetricGrid>
            <MetricCard label="Rules" value={usageText(usage.data.rules)} />
            <MetricCard label="Rules on" value={usageText(usage.data.activeRules)} />
            <MetricCard label="Runs this month" value={usageText(usage.data.monthlyRuns)} />
          </MetricGrid>
        )}
        <SearchField value={searchText} onChangeText={setSearchText} placeholder="Search rules" accessibilityLabel="Search automation rules" />
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Rule status">
          {FILTERS.map(f => (
            <Chip key={f.label} label={f.label} role="radio" selected={status === f.value} onPress={() => setStatus(f.value)} />
          ))}
        </View>

        {list.data == null ? (
          list.status === 'loading' ? (
            <SkeletonList rows={5} label="Loading automations" />
          ) : (
            <ScreenState kind={list.status === 'denied' || list.status === 'offline' ? list.status : 'error'} message={list.error} onRetry={list.refresh} />
          )
        ) : list.data.rules.length === 0 ? (
          <ScreenState kind={search !== '' ? 'empty-search' : 'empty'} message="No rules here. Create rules in Automations on the web." />
        ) : (
          <ListGroup>
            {list.data.rules.map(r => (
              <ListRow
                key={r.id}
                title={r.name}
                subtitle={r.summary ?? [r.triggerLabel, r.actionLabels.join(', ')].filter(Boolean).join(' → ')}
                meta={STATUS_LABEL[r.status] ?? r.status}
                showChevron
                onPress={() => setSelected(r)}
                testID={`automation-${r.id}`}
              />
            ))}
          </ListGroup>
        )}
        <Text variant="caption" color="muted">
          Create and edit rules in Automations on the web. Runs happen on the server whether or not this app is open.
        </Text>
      </View>

      {selected != null && <RuleSheet rule={selected} onClose={() => setSelected(null)} onChanged={refresh} />}
    </ScrollView>
  );
}

function RuleSheet({rule, onClose, onChanged}: {rule: AutomationRule; onClose: () => void; onChanged: () => void}): React.JSX.Element {
  const scope = useScope();
  const online = useIsOnline();
  const canHistory = useCapability('automations.history') === 'allowed';
  const canActivate = useCapability('automations.activate') === 'allowed';
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [current, setCurrent] = useState(rule.status);

  const runs = useScopedQuery({
    scope,
    key: ['automation-runs', rule.id],
    enabled: canHistory,
    load: useCallback((s: AbortSignal) => fetchAutomationRuns(scope, rule.id, 1, s), [scope, rule.id]),
  });

  const toggle = async (active: boolean): Promise<void> => {
    setBusy(true);
    setNotice(null);
    try {
      const {result, stillCurrent} = await setAutomationActive(scope, rule.id, active);
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        setCurrent(active ? 'ACTIVE' : 'PAUSED');
        setNotice(active ? 'Rule switched on.' : 'Rule paused. Nothing new will run until it is switched on.');
        onChanged();
      } else {
        setNotice(result.problem.detail ?? 'The rule could not be changed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const askActivate = (): void =>
    Alert.alert('Switch this rule on?', 'It will run for matching events from now on. Usage counts toward your plan and chargeable actions use the workspace wallet.', [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Switch on', onPress: () => void toggle(true)},
    ]);

  return (
    <Sheet title={rule.name} subtitle={rule.triggerLabel ?? undefined} onClose={onClose}>
      <View style={styles.sheet}>
        <View style={styles.row}>
          <StatusTag label={STATUS_LABEL[current] ?? current} semantic={STATUS_TONE[current] ?? 'neutral'} />
          <Text variant="labelSm" color="secondary">
            {rule.totalRuns} runs · last {when(rule.lastRunAt)}
          </Text>
        </View>
        {rule.description != null && rule.description !== '' && <Text variant="bodySm">{rule.description}</Text>}
        {rule.actionLabels.length > 0 && (
          <Text variant="bodySm" color="secondary">
            Then: {rule.actionLabels.join(', ')}
          </Text>
        )}
        {current === 'ERROR' && rule.errorReason != null && (
          <Text variant="bodySm" color="danger">
            {rule.errorReason}
          </Text>
        )}
        {rule.nextFireAt != null && current === 'ACTIVE' && (
          <Text variant="bodySm" color="secondary">
            Next scheduled run: {when(rule.nextFireAt)}
          </Text>
        )}
        {notice != null && (
          <Text variant="bodySm" color="secondary" accessibilityLiveRegion="polite">
            {notice}
          </Text>
        )}
        {canActivate && (current === 'ACTIVE' ? (
          <Button label="Pause rule" variant="secondary" loading={busy} disabled={!online || busy} onPress={() => void toggle(false)} />
        ) : current === 'PAUSED' || current === 'ERROR' ? (
          <Button label="Switch on" loading={busy} disabled={!online || busy} onPress={askActivate} />
        ) : (
          <Text variant="bodySm" color="secondary">
            Drafts are published from the web editor.
          </Text>
        ))}

        {canHistory && (
          <>
            <Text variant="headingSm" accessibilityRole="header">
              Recent runs
            </Text>
            {runs.data == null ? (
              runs.status === 'loading' ? <SkeletonList rows={3} label="Loading runs" /> : <ScreenState kind={runs.status === 'denied' ? 'denied' : 'error'} message={runs.error} onRetry={runs.refresh} />
            ) : runs.data.runs.length === 0 ? (
              <Text variant="bodySm" color="secondary">
                No live runs yet.
              </Text>
            ) : (
              <ListGroup>
                {runs.data.runs.slice(0, 20).map(run => (
                  <ListRow
                    key={run.id}
                    title={RUN_STATUS_TEXT[run.status] ?? run.status}
                    subtitle={[when(run.createdAt), run.version != null ? `v${run.version}` : null, run.durationMs != null ? `${Math.max(1, Math.round(run.durationMs / 1000))} s` : null].filter(Boolean).join(' · ')}
                    meta={run.error != null ? 'error' : undefined}
                  />
                ))}
              </ListGroup>
            )}
            {runs.data != null && runs.data.total > 20 && (
              <Text variant="caption" color="muted">
                Showing the latest 20 of {runs.data.total} runs. Full history is on the web.
              </Text>
            )}
          </>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: {padding: spacing.base, paddingBottom: spacing['2xl']},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', gap: spacing.md},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  sheet: {padding: spacing.base, gap: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
});
