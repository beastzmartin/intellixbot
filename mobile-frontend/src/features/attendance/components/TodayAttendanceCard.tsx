import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {formatClock, formatDayKey, formatMinutes, formatTime, serverDayKey, toDayKey} from '../../../components/dates';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {attendanceStatusLabel, attendanceStatusSemantic} from '../api';
import type {TodayAttendance} from '../useTodayAttendance';

const WORK_MODES = ['ON_SITE', 'HYBRID', 'REMOTE', 'FIELD'] as const;

/**
 * Today's attendance with check-in / check-out (online + offline outbox queue),
 * work mode selector, optional office QR verification, and break/expected breakdown.
 */
export function TodayAttendanceCard({
  today,
  canAct,
  online,
  compact = false,
  allowedMethods,
}: {
  today: TodayAttendance;
  canAct: boolean;
  online: boolean;
  compact?: boolean;
  allowedMethods?: ReadonlyArray<string> | undefined;
}): React.JSX.Element {
  const allowQr = allowedMethods == null || allowedMethods.includes('QR');
  const allowOffline = allowedMethods == null || allowedMethods.includes('OFFLINE_SYNC');
  const tokens = useTheme();
  const state = today.state;
  const checkInAt = state != null && state.kind !== 'not-checked-in' ? state.record.checkInAt ?? null : null;
  const running = state?.kind === 'checked-in' && checkInAt != null;
  const [workMode, setWorkMode] = useState<'ON_SITE' | 'HYBRID' | 'REMOTE' | 'FIELD'>('ON_SITE');
  const [qrToken, setQrToken] = useState('');
  const [showQrInput, setShowQrInput] = useState(false);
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
    if (today.status === 'offline' && canAct) {
      return (
        <View style={styles.wrap}>
          <Text variant="headingSm" accessibilityRole="header">
            Offline mode
          </Text>
          <Text variant="bodySm" color="muted">
            You can check in or check out offline; punches are timestamped now and synced automatically when online.
          </Text>
          {!compact && (
            <View style={styles.modeRow}>
              {WORK_MODES.map(m => (
                <Chip
                  key={m}
                  label={m.replace('_', ' ')}
                  selected={workMode === m}
                  onPress={() => setWorkMode(m)}
                />
              ))}
            </View>
          )}
          {allowOffline ? (
            <View style={styles.offlineBtns}>
              <Button
                label="Queue check-in offline"
                variant="primary"
                loading={today.busy === 'in'}
                disabled={today.busy != null}
                onPress={() => void today.act('in', {workMode})}
              />
              <Button
                label="Queue check-out offline"
                variant="secondary"
                loading={today.busy === 'out'}
                disabled={today.busy != null}
                onPress={() => void today.act('out', {workMode})}
              />
            </View>
          ) : (
            <Text variant="caption" color="muted">
              Offline check-in queue is disabled by your workspace attendance policy.
            </Text>
          )}
          {today.queuedOfflineCount > 0 && (
            <Text variant="caption" color="muted">
              {today.queuedOfflineCount} punch(es) queued for sync.
            </Text>
          )}
          {today.conflictCount > 0 && (
            <Text variant="caption" color="danger">
              {today.conflictCount} offline punch conflict(s) require manual review.
            </Text>
          )}
          {today.rejectedOfflineCount > 0 && (
            <Text variant="caption" color="danger">
              {today.rejectedOfflineCount} offline punch(es) rejected by server{today.offlineFailureMessage ? `: ${today.offlineFailureMessage}` : '.'}
            </Text>
          )}
          {today.notice != null && (
            <Text variant="bodySm" color={today.notice.kind === 'error' ? 'danger' : 'secondary'}>
              {today.notice.text}
            </Text>
          )}
        </View>
      );
    }
    return (
      <Text variant="bodySm" color="muted">
        {today.status === 'offline'
          ? 'Offline. Showing cached attendance.'
          : today.status === 'denied'
            ? 'You don’t have access to attendance here.'
            : today.error ?? 'Attendance couldn’t be loaded.'}
      </Text>
    );
  }

  const record = state.kind === 'not-checked-in' ? null : state.record;
  const activeBreak = record?.sessions?.find(s => s.sessionType === 'BREAK' && s.endedAt == null) ?? null;
  const isOnBreak = Boolean(activeBreak) || record?.liveState === 'ON_BREAK';
  const canStartAnotherSession = state.kind === 'checked-out' && (record?.canCheckIn ?? true);
  const recordDay = record != null ? serverDayKey(record.date) : null;
  const headline =
    state.kind === 'not-checked-in'
      ? 'Not checked in'
      : isOnBreak
        ? 'On break'
        : state.kind === 'checked-in'
          ? record?.liveState === 'PENDING_VERIFICATION'
            ? 'Pending verification'
            : 'Checked in'
          : state.kind === 'checked-out'
            ? 'Checked out'
            : attendanceStatusLabel(record?.status ?? '');
  const elapsed = running && checkInAt != null ? (now - new Date(checkInAt).getTime()) / 1000 : 0;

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
      {record != null && !compact && ((record.expectedMinutes ?? 0) > 0 || (record.breakMinutes ?? 0) > 0) && (
        <Text variant="caption" color="muted">
          {(record.expectedMinutes ?? 0) > 0 ? `Expected ${formatMinutes(record.expectedMinutes ?? 0)}` : ''}
          {(record.expectedMinutes ?? 0) > 0 && (record.breakMinutes ?? 0) > 0 ? ' · ' : ''}
          {(record.breakMinutes ?? 0) > 0
            ? `Break ${record.breakMinutes}m (${record.paidBreakMinutes ?? 0}m paid)`
            : ''}
          {(record.undertimeMinutes ?? 0) > 0 ? ` · -${record.undertimeMinutes}m undertime` : ''}
        </Text>
      )}
      {canAct && (state.kind === 'not-checked-in' || canStartAnotherSession) && !compact && (
        <View style={styles.modeRow}>
          {WORK_MODES.map(m => (
            <Chip key={m} label={m.replace('_', ' ')} selected={workMode === m} onPress={() => setWorkMode(m)} />
          ))}
        </View>
      )}
      {canAct && !compact && online && allowQr && (state.kind === 'not-checked-in' || state.kind === 'checked-in' || canStartAnotherSession) && (
        <View style={styles.qrSection}>
          <Button
            label={showQrInput ? 'Hide office QR token' : 'Use office QR token'}
            variant="ghost"
            onPress={() => setShowQrInput(v => !v)}
          />
          {showQrInput && (
            <TextField
              value={qrToken}
              onChangeText={setQrToken}
              placeholder="Paste office kiosk QR token..."
              accessibilityLabel="Office kiosk QR token"
            />
          )}
        </View>
      )}
      {canAct && (state.kind === 'not-checked-in' || state.kind === 'checked-in' || canStartAnotherSession) && (
        <Button
          label={
            !online
              ? state.kind === 'checked-in'
                ? 'Queue check-out offline'
                : 'Queue check-in offline'
              : state.kind === 'checked-in'
                ? 'Check out'
                : canStartAnotherSession
                  ? 'Check in (New session)'
                  : 'Check in'
          }
          variant={state.kind === 'checked-in' ? 'secondary' : 'primary'}
          loading={today.busy != null}
          disabled={today.busy != null || (state.kind === 'checked-in' && record?.canCheckOut === false)}
          onPress={() => {
            const trimmedQr = qrToken.trim();
            void today
              .act(state.kind === 'checked-in' ? 'out' : 'in', {
                workMode,
                qrToken: trimmedQr.length > 0 ? trimmedQr : undefined,
              })
              .then(() => {
                setQrToken('');
                setShowQrInput(false);
              });
          }}
        />
      )}
      {today.queuedOfflineCount > 0 && (
        <Text variant="caption" color="muted">
          {today.queuedOfflineCount} queued offline punch(es) waiting to sync.
        </Text>
      )}
      {today.conflictCount > 0 && (
        <Text variant="caption" color="danger">
          {today.conflictCount} offline punch conflict(s) require manual review.
        </Text>
      )}
      {today.rejectedOfflineCount > 0 && (
        <Text variant="caption" color="danger">
          {today.rejectedOfflineCount} offline punch(es) rejected by server{today.offlineFailureMessage ? `: ${today.offlineFailureMessage}` : '.'}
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
  modeRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  offlineBtns: {gap: spacing.xs},
  qrSection: {gap: spacing.xs},
});
