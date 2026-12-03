import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {formatClock, formatDayKey, formatMinutes, formatTime, serverDayKey, toDayKey} from '../../../components/dates';
import {Button} from '../../../design/components/Button';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {attendanceStatusLabel, attendanceStatusSemantic} from '../api';
import type {TodayAttendance} from '../useTodayAttendance';

/**
 * Today's attendance with check-in / check-out. The running clock is a local
 * visual estimate from the server's check-in time; the worked minutes shown
 * after check-out are the server's figure.
 */
export function TodayAttendanceCard({
  today,
  canAct,
  online,
  compact = false,
}: {
  today: TodayAttendance;
  canAct: boolean;
  online: boolean;
  compact?: boolean;
}): React.JSX.Element {
  const tokens = useTheme();
  const state = today.state;
  const checkInAt = state != null && state.kind !== 'not-checked-in' ? state.record.checkInAt ?? null : null;
  const running = state?.kind === 'checked-in' && checkInAt != null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) {
      return;
    }
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return (): void => clearInterval(id);
  }, [running]);

  if (today.status === 'loading') {
    return (
      <Text variant="bodySm" color="muted">
        Loading today’s attendance…
      </Text>
    );
  }
  if (today.status !== 'ready' || state == null) {
    return (
      <Text variant="bodySm" color="muted">
        {today.status === 'offline'
          ? 'Offline. Attendance needs a connection.'
          : today.status === 'denied'
            ? 'You don’t have access to attendance here.'
            : today.error ?? 'Attendance couldn’t be loaded.'}
      </Text>
    );
  }

  const record = state.kind === 'not-checked-in' ? null : state.record;
  const recordDay = record != null ? serverDayKey(record.date) : null;
  const headline =
    state.kind === 'not-checked-in'
      ? 'Not checked in'
      : state.kind === 'checked-in'
        ? 'Checked in'
        : state.kind === 'checked-out'
          ? 'Checked out'
          : attendanceStatusLabel(record?.status ?? '');
  const elapsed = running && checkInAt != null ? (now - new Date(checkInAt).getTime()) / 1000 : 0;
  const disabledReason = !online ? 'Check-in and check-out need a connection.' : null;

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Text variant="headingSm" style={styles.flex} accessibilityRole="header">
          {headline}
        </Text>
        {record != null && <StatusTag label={attendanceStatusLabel(record.status)} semantic={attendanceStatusSemantic(record.status)} />}
      </View>
      {recordDay != null && recordDay !== toDayKey(new Date()) && (
        <Text variant="caption" color="muted">
          Workspace day: {formatDayKey(recordDay)}
        </Text>
      )}
      {running && !compact && (
        <View style={styles.clock} accessible accessibilityLabel={`Working time estimate ${formatClock(elapsed)}`}>
          <Text style={[styles.clockText, {color: tokens.textPrimary}]}>{formatClock(elapsed)}</Text>
          <Text variant="caption" color="muted">
            Working time (estimate; the server records the final hours)
          </Text>
        </View>
      )}
      {record != null && (
        <View style={styles.times}>
          <TimeCell label="Check-in" value={formatTime(record.checkInAt)} />
          <TimeCell label="Check-out" value={formatTime(record.checkOutAt)} />
          <TimeCell label="Worked" value={record.checkOutAt != null ? formatMinutes(record.workMinutes) : '—'} />
        </View>
      )}
      {canAct && (state.kind === 'not-checked-in' || state.kind === 'checked-in') && (
        <Button
          label={state.kind === 'not-checked-in' ? 'Check in' : 'Check out'}
          variant={state.kind === 'not-checked-in' ? 'primary' : 'secondary'}
          loading={today.busy != null}
          disabled={today.busy != null || !online}
          accessibilityHint={disabledReason ?? undefined}
          onPress={() => void today.act(state.kind === 'not-checked-in' ? 'in' : 'out')}
        />
      )}
      {canAct && disabledReason != null && (state.kind === 'not-checked-in' || state.kind === 'checked-in') && (
        <Text variant="caption" color="muted">
          {disabledReason}
        </Text>
      )}
      {today.notice != null && (
        <Text
          variant="bodySm"
          color={today.notice.kind === 'error' ? 'danger' : today.notice.kind === 'success' ? 'success' : 'secondary'}
          accessibilityLiveRegion="polite"
        >
          {today.notice.text}
        </Text>
      )}
    </View>
  );
}

function TimeCell({label, value}: {label: string; value: string}): React.JSX.Element {
  return (
    <View style={styles.cell} accessible accessibilityLabel={`${label} ${value}`}>
      <Text variant="caption" color="muted">
        {label}
      </Text>
      <Text variant="bodyMd" style={styles.mono}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  flex: {flex: 1},
  clock: {alignItems: 'center', paddingVertical: spacing.sm, gap: 2},
  clockText: {fontFamily: fontFamilies.monoMedium, fontSize: 36, fontVariant: ['tabular-nums']},
  times: {flexDirection: 'row', gap: spacing.sm},
  cell: {flex: 1, gap: 2},
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
});
