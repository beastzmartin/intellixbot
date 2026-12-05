import React, {useCallback, useMemo, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {StatusDot} from '../../../design/components/Badge';
import {Chip} from '../../../design/components/Chip';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {fetchLive, LIVE_STATUSES, STATUS_TEXT} from '../api';

const ago = (iso?: string | null): string => {
  if (!iso) {return 'no reading';}
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

/**
 * Team status for managers: who is moving, still, offline, paused or off schedule, with the age and
 * accuracy of each last reading. The list is limited to the viewer's scope by the server.
 * The map, history playback and reports are on the web.
 */
export function TeamLocationScreen(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const allowed = useCapability('locationIntel.live') === 'allowed';
  const [status, setStatus] = useState<string | null>(null);
  const live = useScopedQuery({scope, key: ['location', 'live'], enabled: allowed, load: useCallback((signal: AbortSignal) => fetchLive(scope, signal), [scope])});
  const people = useMemo(() => (live.data?.people ?? []).filter(p => !status || p.status === status), [live.data, status]);

  if (!allowed) {return <ScreenState kind="denied" message="Viewing team locations isn’t part of your role." />;}
  if (!live.data) {
    return <ScreenState kind={live.status === 'loading' ? 'loading' : live.status === 'offline' ? 'offline' : 'error'} message={live.error} onRetry={live.refresh} />;
  }
  const counts = live.data.counts;
  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={false} onRefresh={live.refresh} tintColor={tokens.textMuted} />}>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Filter by status">
        {LIVE_STATUSES.map(s => (
          <Chip key={s} role="radio" label={STATUS_TEXT[s] ?? s} count={countFor(counts, s)} selected={status === s} onPress={() => setStatus(s === status ? null : s)} />
        ))}
      </View>
      {people.length === 0 ? (
        <ScreenState kind={live.data.people.length ? 'empty-search' : 'empty'} message={live.data.people.length ? 'No one matches this status.' : 'Nobody in your scope is covered by a tracking policy.'} />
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
          />
        ))}
        </ListGroup>
      )}
      <Text variant="caption" color="muted">Updated {ago(live.data.generatedAt)}. The live map, travel history and reports are in Location Intelligence on the web.</Text>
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
  chips: {flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm},
});
