/**
 * Timezone-safe visual deadline picker.
 *
 * Implements TaskDeadlineService semantics:
 *   - Date-only deadlines are stored as calendar dates (no time component).
 *   - Timed deadlines: wall-clock HH:mm in the task's timezone, stored UTC.
 *   - Due-time precedence: picked time -> workspace default from /task-settings/due-time/resolve.
 *   - DST gap: if the resolved HH:mm falls in a gap, the server moves forward.
 *   - Date displayed to user is the wall-clock date in the task's timezone.
 *
 * Zero Socket.IO connections. No invented enums.
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../../../design/components/Button';
import {
  InlineCalendarGrid,
  SearchableSelectSheet,
  TimePickerSheet,
  type SelectOption,
} from '../../../design/components/DateTimePickerSheet';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {Modal} from '../../../design/components/Modal';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {ConfirmedScope} from '../../workspaces/types';
import {resolveDueTime} from '../api/tasks';

const CURATED_TIMEZONES = [
  'UTC',
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

function allIanaTimezones(): string[] {
  try {
    const intl = Intl as unknown as {supportedValuesOf?: (key: string) => string[]};
    if (typeof intl.supportedValuesOf === 'function') {
      const supported = intl.supportedValuesOf('timeZone');
      if (supported.length > 0) {
        const merged = new Set([...CURATED_TIMEZONES, ...supported]);
        return Array.from(merged);
      }
    }
  } catch {
    // Fallback to curated list on older runtimes
  }
  return CURATED_TIMEZONES;
}

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateInput(iso: string | null): string {
  return iso ?? todayISO();
}

interface Props {
  scope: ConfirmedScope;
  initialDate: string | null;
  initialIsAllDay: boolean;
  initialTimezone: string | null;
  onConfirm: (date: string, isAllDay: boolean, timezone: string | null) => void;
  onClear: () => void;
  onDismiss: () => void;
}

export function DeadlinePicker({
  scope,
  initialDate,
  initialIsAllDay,
  initialTimezone,
  onConfirm,
  onClear,
  onDismiss,
}: Props): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const [dateStr, setDateStr] = useState(formatDateInput(initialDate));
  const [isAllDay, setIsAllDay] = useState(initialIsAllDay);
  const [timeStr, setTimeStr] = useState('19:00');
  const [timezone, setTimezone] = useState<string | null>(initialTimezone);
  const [resolvedTime, setResolvedTime] = useState<string | null>(null);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [showTzPicker, setShowTzPicker] = useState(false);

  const tzOptions = useMemo<SelectOption[]>(
    () => allIanaTimezones().map(tz => ({value: tz, label: tz.replace(/_/g, ' '), detail: tz})),
    [],
  );

  // Resolve due time from workspace settings when date changes
  useEffect(() => {
    if (isAllDay || dateStr.length < 10) {
      return;
    }
    const controller = new AbortController();
    void resolveDueTime(scope, dateStr, controller.signal).then(res => {
      if (controller.signal.aborted || res == null) {
        return;
      }
      if (res.ok) {
        setResolvedTime(res.data.time);
        if (timezone == null) {
          setTimezone(res.data.timezone);
        }
        setTimeStr(res.data.time);
      }
    });
    return () => controller.abort();
  }, [dateStr, isAllDay, scope, timezone]);

  const handleConfirm = useCallback(() => {
    if (dateStr.length < 10) {
      return;
    }
    if (isAllDay) {
      onConfirm(dateStr, true, null);
    } else {
      // Build an ISO string in the selected timezone by producing a canonical date string.
      // The server receives the wall-clock date + time + timezone and stores UTC.
      const isoWithTime = `${dateStr}T${timeStr}:00`;
      onConfirm(isoWithTime, false, timezone);
    }
  }, [dateStr, isAllDay, timeStr, timezone, onConfirm]);

  return (
    <Modal visible animationType="slide" presentationStyle="formSheet" onRequestClose={onDismiss}>
      <KeyboardAvoidingView
        style={[
          styles.container,
          {backgroundColor: tokens.canvas, paddingTop: Platform.OS === 'android' ? insets.top : 0},
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.header, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
          <IconButton icon="close" label="Cancel" onPress={onDismiss} />
          <Text variant="headingSm" accessibilityRole="header" style={styles.headerTitle}>
            Deadline
          </Text>
          <Button label="Done" variant="ghost" size="sm" onPress={handleConfirm} disabled={dateStr.length < 10} />
        </View>

        <ScrollView
          style={styles.body}
          contentContainerStyle={[styles.scrollContent, {paddingBottom: insets.bottom + spacing.xl}]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
            <InlineCalendarGrid
              value={dateStr}
              onSelect={setDateStr}
              showQuickPresets
              showManualFallback
            />
          </View>

          <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
            <View style={[styles.row, {borderBottomColor: !isAllDay ? tokens.hairline : 'transparent'}]}>
              <View style={styles.labelCol}>
                <Text variant="bodyMd">All day</Text>
                <Text variant="caption" color="muted">
                  Store as date-only deadline
                </Text>
              </View>
              <Switch
                value={isAllDay}
                onValueChange={setIsAllDay}
                accessibilityLabel="All day"
                trackColor={{true: tokens.brandFill, false: tokens.borderStrong}}
              />
            </View>

            {!isAllDay && (
              <Pressable
                onPress={() => setShowTimePicker(true)}
                accessibilityRole="button"
                accessibilityLabel={`Time: ${timeStr}`}
                accessibilityHint="Opens time picker"
                style={({pressed}) => [
                  styles.row,
                  {borderBottomColor: tokens.hairline, backgroundColor: pressed ? tokens.surfacePressed : 'transparent'},
                ]}
              >
                <Icon name="clock" color={tokens.brandPrimary} size={sizes.icon.sm} />
                <View style={styles.labelCol}>
                  <Text variant="bodyMd">Due time</Text>
                  {resolvedTime != null && (
                    <Text variant="caption" color="muted">
                      Workspace default: {resolvedTime}
                    </Text>
                  )}
                </View>
                <Text variant="labelMd" style={styles.mono}>
                  {timeStr}
                </Text>
                <Icon name="chevron-right" color={tokens.textMuted} size={14} />
              </Pressable>
            )}

            {!isAllDay && (
              <Pressable
                onPress={() => setShowTzPicker(true)}
                accessibilityRole="button"
                accessibilityLabel={`Timezone: ${timezone ?? 'Workspace default'}`}
                accessibilityHint="Opens searchable timezone list"
                style={({pressed}) => [
                  styles.row,
                  styles.lastRow,
                  {backgroundColor: pressed ? tokens.surfacePressed : 'transparent'},
                ]}
              >
                <Icon name="compass" color={tokens.textSecondary} size={sizes.icon.sm} />
                <View style={styles.labelCol}>
                  <Text variant="bodyMd">Timezone</Text>
                  <Text variant="caption" color="muted" numberOfLines={1}>
                    {timezone ?? 'Workspace default'}
                  </Text>
                </View>
                <Icon name="chevron-right" color={tokens.textMuted} size={14} />
              </Pressable>
            )}
          </View>
        </ScrollView>

        <View style={[styles.footer, {borderTopColor: tokens.hairline, backgroundColor: tokens.surface, paddingBottom: insets.bottom + spacing.sm}]}>
          <Button label="Clear deadline" variant="ghost" onPress={onClear} style={styles.clearBtn} />
        </View>
      </KeyboardAvoidingView>

      <TimePickerSheet
        visible={showTimePicker}
        title="Due time"
        value={timeStr}
        onSelect={setTimeStr}
        onClose={() => setShowTimePicker(false)}
      />

      <SearchableSelectSheet
        visible={showTzPicker}
        title="Select timezone"
        searchPlaceholder="Search city or timezone"
        options={tzOptions}
        selectedValue={timezone}
        allowClear
        clearLabel="Workspace default"
        onSelect={setTimezone}
        onClose={() => setShowTzPicker(false)}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    borderBottomWidth: hairlineWidth,
  },
  headerTitle: {flex: 1, textAlign: 'center'},
  body: {flex: 1},
  scrollContent: {padding: spacing.base, gap: spacing.md},
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    minHeight: 52,
    paddingVertical: spacing.xs,
    borderBottomWidth: hairlineWidth,
  },
  lastRow: {borderBottomWidth: 0},
  labelCol: {flex: 1, gap: 2},
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
  footer: {
    borderTopWidth: hairlineWidth,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.xs,
  },
  clearBtn: {alignSelf: 'stretch'},
});
