/**
 * Journey history body shared by My Tracking (own history) and the manager's person sheet (Mobile Part 8,
 * B9/B10/B11). The server builds the timeline (stops, journeys, no-data periods) from validated readings
 * with the workspace's accuracy and stop rules; this view only presents it:
 *  - distance is labelled as estimated GPS distance, never as verified mileage;
 *  - periods without readings are shown as "No data" and are never bridged with a guessed path;
 *  - a truncated answer says so.
 */

import React from 'react';
import {StyleSheet, View} from 'react-native';

import {MetricCard, MetricGrid} from '../../../components/charts';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {Text} from '../../../design/components/Text';
import {spacing} from '../../../design/theme';
import type {HistoryResponse, TimelineItem} from '../api';

export const fmtDur = (s: number | null | undefined): string => {
  if (s == null) {
    return '—';
  }
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
export const fmtDist = (m: number): string => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);
export const fmtTime = (iso?: string | null): string => (iso ? new Date(iso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '—');

export function itemTitle(item: TimelineItem): string {
  if (item.kind === 'STOP') {
    return `Stop · ${fmtDur(item.durationSeconds)}`;
  }
  if (item.kind === 'JOURNEY') {
    return `Journey · about ${fmtDist(item.distanceMeters ?? 0)}`;
  }
  return `No data · ${fmtDur(item.durationSeconds)}`;
}

export function itemSubtitle(item: TimelineItem): string {
  const span = `${fmtTime(item.startedAt ?? item.fromAt)} – ${fmtTime(item.endedAt ?? item.toAt)}`;
  if (item.kind === 'MISSING') {
    return `${span} · position unknown`;
  }
  if (item.kind === 'JOURNEY' && item.pointCount != null) {
    return `${span} · ${item.pointCount} readings`;
  }
  return span;
}

export function JourneyHistory({data, emptyText = 'No readings in this period.'}: {data: HistoryResponse; emptyText?: string}): React.JSX.Element {
  const tt = data.timeline.totals;
  const items = data.timeline.items;
  return (
    <View style={styles.body}>
      <MetricGrid>
        <MetricCard label="Estimated distance" value={fmtDist(tt.distanceMeters)} />
        <MetricCard label="Journeys" value={tt.journeys} />
        <MetricCard label="Stops" value={tt.stops} />
        <MetricCard label="No data" value={fmtDur(tt.missingSeconds)} />
      </MetricGrid>
      {items.length === 0 && data.visits.length === 0 && (
        <Text variant="bodySm" color="secondary">
          {emptyText}
        </Text>
      )}
      {(items.length > 0 || data.visits.length > 0) && (
        <ListGroup>
          {items.map((item, i) => (
            <ListRow key={`${item.kind}-${i}`} title={itemTitle(item)} subtitle={itemSubtitle(item)} />
          ))}
          {data.visits.map(v => (
            <ListRow key={v.id} icon="pin" title={v.placeName} subtitle={`${fmtTime(v.enteredAt)} – ${v.exitedAt ? fmtTime(v.exitedAt) : 'now'}`} meta={v.status === 'OPEN' ? 'inside' : fmtDur(v.durationSeconds)} />
          ))}
        </ListGroup>
      )}
      {data.truncated && (
        <Text variant="bodySm" color="warning">
          This period has more readings than one request returns. Choose a shorter period to see all of them.
        </Text>
      )}
      <Text variant="caption" color="muted">
        Distance is estimated from GPS readings and is not verified mileage; {tt.lowAccuracyPoints} low-accuracy and {tt.flaggedPoints} flagged readings were left out. Time with no data is never filled in with a guessed position.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  body: {gap: spacing.sm},
});
