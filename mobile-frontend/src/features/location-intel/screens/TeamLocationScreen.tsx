import React, {useCallback, useMemo, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {StatusDot} from '../../../design/components/Badge';
import {Chip} from '../../../design/components/Chip';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {fetchLive, fetchPersonHistory, LIVE_STATUSES, STATUS_TEXT, type LivePerson} from '../api';
import {JourneyHistory} from '../components/JourneyHistory';

const ago = (iso?: string | null): string => {
  if (!iso) {return 'no reading';}
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

/**
 * Team status for managers: who is moving, still, offline, paused or off schedule, with the age and
 * accuracy of each last reading. The list is limited to the viewer's scope by the server.
 * Tapping a person shows their journey (stops, journeys, no-data periods) when the viewer may see history.
 * The map, route playback and reports are on the web.
 */
export function TeamLocationScreen(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const allowed = useCapability('locationIntel.live') === 'allowed';
  const [status, setStatus] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedPerson, setSelectedPerson] = useState<LivePerson | null>(null);
  const live = useScopedQuery({scope, key: ['location', 'live'], enabled: allowed, load: useCallback((signal: AbortSignal) => fetchLive(scope, signal), [scope])});
  const people = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (live.data?.people ?? []).filter(p => {
      if (status && p.status !== status) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        p.name.toLowerCase().includes(q) ||
        p.departments.some(d => d.name.toLowerCase().includes(q))
      );
    });
  }, [live.data, status, search]);

  if (!allowed) {return <ScreenState kind="denied" message="Viewing team locations isn’t part of your role." />;}
  if (!live.data) {
    return <ScreenState kind={live.status === 'loading' ? 'loading' : live.status === 'offline' ? 'offline' : 'error'} message={live.error} onRetry={live.refresh} />;
  }
  const counts = live.data.counts;
  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={live.refreshing} onRefresh={live.refresh} tintColor={tokens.textMuted} />}
    >
      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder="Search member or department..."
        accessibilityLabel="Search team member locations"
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        accessibilityRole="radiogroup"
        accessibilityLabel="Filter by status"
      >
        {LIVE_STATUSES.map(s => (
          <Chip key={s} role="radio" label={STATUS_TEXT[s] ?? s} count={countFor(counts, s)} selected={status === s} onPress={() => setStatus(s === status ? null : s)} />
        ))}
      </ScrollView>
      {people.length === 0 ? (
        <ScreenState kind={live.data.people.length ? 'empty-search' : 'empty'} message={live.data.people.length ? 'No one matches this search or status.' : 'Nobody in your scope is covered by a tracking policy.'} />
      ) : (
        <ListGroup title={`People · ${people.length}`}>
        {people.map(p => (
          <ListRow
            key={p.userId}
            leading={<StatusDot tone={STATUS_TONE[p.status] ?? 'neutral'} />}
            title={p.name}
            subtitle={[
              STATUS_TEXT[p.status] ?? p.status,
              p.location ? `${ago(p.location.recordedAt)} ±${Math.round(p.location.accuracyMeters)} m` : 'no reading',
              p.lowAccuracy ? 'low accuracy' : null,
              p.pauseReason ? `paused: ${p.pauseReason}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
            meta={p.batteryPct != null ? `${p.batteryPct}%` : null}
            showChevron
            onPress={() => setSelectedPerson(p)}
          />
        ))}
        </ListGroup>
      )}
      <Text variant="caption" color="muted">Updated {ago(live.data.generatedAt)} · Tap any member for telemetry details.</Text>

      {selectedPerson != null && (
        <Sheet
          title={selectedPerson.name}
          subtitle={selectedPerson.departments.map(d => d.name).join(', ') || undefined}
          onClose={() => setSelectedPerson(null)}
        >
          <View style={styles.sheetBody}>
            <View style={styles.rowBetween}>
              <StatusTag
                label={STATUS_TEXT[selectedPerson.status] ?? selectedPerson.status}
                semantic={STATUS_TONE[selectedPerson.status] ?? 'neutral'}
              />
              {selectedPerson.batteryPct != null && (
                <Text variant="numericTabular" color="secondary">
                  Battery {selectedPerson.batteryPct}%
                </Text>
              )}
            </View>
            {selectedPerson.policyName != null && (
              <ListRow title="Tracking policy" meta={selectedPerson.policyName} />
            )}
            {selectedPerson.location != null ? (
              <>
                <ListRow
                  title="Last reading"
                  subtitle={`±${Math.round(selectedPerson.location.accuracyMeters)} m accuracy`}
                  meta={ago(selectedPerson.location.recordedAt)}
                />
                <ListRow
                  title="Coordinates"
                  meta={`${selectedPerson.location.latitude.toFixed(5)}, ${selectedPerson.location.longitude.toFixed(5)}`}
                />
                {selectedPerson.location.speedMps != null && (
                  <ListRow
                    title="Speed"
                    meta={`${(selectedPerson.location.speedMps * 3.6).toFixed(1)} km/h`}
                  />
                )}
              </>
            ) : (
              <Text variant="bodySm" color="muted">
                No recent location coordinates recorded.
              </Text>
            )}
            {selectedPerson.deviceStatus != null && (
              <ListRow title="Device status" meta={selectedPerson.deviceStatus} />
            )}
            {selectedPerson.pauseReason != null && (
              <ListRow title="Pause reason" subtitle={selectedPerson.pauseReason} />
            )}
            <PersonJourney userId={selectedPerson.userId} />
          </View>
        </Sheet>
      )}
    </ScrollView>
  );
}

function countFor(counts: Record<string, number>, s: string): number {
  const key = s === 'OUTSIDE_SCHEDULE' ? 'outsideSchedule' : s.toLowerCase();
  return counts[key] ?? 0;
}

/** Mark beside each name; the status word in the row says the same thing in text. */
const STATUS_TONE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  MOVING: 'info',
  STATIONARY: 'success',
  OFFLINE: 'neutral',
  PAUSED: 'warning',
  UNAVAILABLE: 'danger',
  OUTSIDE_SCHEDULE: 'neutral',
};

const styles = StyleSheet.create({
  content: {padding: spacing.base, paddingBottom: spacing['2xl'], gap: spacing.md, width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  chips: {flexDirection: 'row', gap: spacing.sm, paddingVertical: 2},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
  rowBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  journey: {gap: spacing.sm, paddingTop: spacing.md},
});

/**
 * One person's journey for a manager (Mobile Part 8, B9/B10). Loaded only when opened and only with
 * location_intel.history_view; the server checks this person is in the manager's scope and audits the view.
 */
function PersonJourney({userId}: {userId: string}): React.JSX.Element | null {
  const scope = useScope();
  const canHistory = useCapability('locationIntel.history', scope) === 'allowed';
  const [range, setRange] = useState<'today' | '7d'>('today');
  const bounds = useMemo(() => {
    const to = new Date();
    const from = new Date(to);
    if (range === 'today') {
      from.setHours(0, 0, 0, 0);
    } else {
      from.setDate(from.getDate() - 7);
    }
    return {from: from.toISOString(), to: to.toISOString()};
  }, [range]);
  const history = useScopedQuery({
    scope,
    key: ['location', 'person-history', userId, range],
    enabled: canHistory,
    load: useCallback((signal: AbortSignal) => fetchPersonHistory(scope, userId, bounds.from, bounds.to, signal), [scope, userId, bounds]),
  });
  if (!canHistory) {
    return null;
  }
  return (
    <View style={styles.journey}>
      <Text variant="headingSm" accessibilityRole="header">
        Journey
      </Text>
      <Segmented options={[{value: 'today', label: 'Today'}, {value: '7d', label: '7 days'}]} value={range} onChange={setRange} />
      {history.data != null ? (
        <JourneyHistory data={history.data} />
      ) : (
        <ScreenState kind={history.status === 'loading' ? 'loading' : history.status === 'denied' ? 'denied' : 'error'} message={history.error} onRetry={history.refresh} />
      )}
      <Text variant="caption" color="muted">
        Opening someone’s journey is recorded in the audit log.
      </Text>
    </View>
  );
}
