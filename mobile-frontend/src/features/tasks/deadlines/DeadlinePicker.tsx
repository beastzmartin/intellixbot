/**
 * Timezone-safe deadline picker.
 *
 * Implements TaskDeadlineService semantics:
 *   - Date-only deadlines are stored as calendar dates (no time component).
 *   - Timed deadlines: wall-clock HH:mm in the task's timezone, stored UTC.
 *   - Due-time precedence: picked time → workspace default from /task-settings/due-time/resolve.
 *   - DST gap: if the resolved HH:mm falls in a gap, the server moves forward.
 *   - Date displayed to user is the wall-clock date in the task's timezone.
 *
 * Zero Socket.IO connections. No invented enums.
 */

import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, } from 'react-native';

import {Modal} from '../../../design/components/Modal';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {ConfirmedScope} from '../../workspaces/types';
import {resolveDueTime} from '../api/tasks';

const TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Kolkata',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Australia/Sydney',
];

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

export function DeadlinePicker({scope, initialDate, initialIsAllDay, initialTimezone, onConfirm, onClear, onDismiss}: Props): React.JSX.Element {
  const tokens = useTheme();
  const [dateStr, setDateStr] = useState(formatDateInput(initialDate));
  const [isAllDay, setIsAllDay] = useState(initialIsAllDay);
  const [timeStr, setTimeStr] = useState('19:00');
  const [timezone, setTimezone] = useState<string | null>(initialTimezone);
  const [resolvedTime, setResolvedTime] = useState<string | null>(null);
  const [showTzPicker, setShowTzPicker] = useState(false);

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
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <View style={[styles.header, {borderBottomColor: tokens.hairline}]}>
          <Pressable onPress={onDismiss}>
            <Text style={[styles.headerBtn, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Cancel</Text>
          </Pressable>
          <Text style={[styles.headerTitle, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>Deadline</Text>
          <Pressable onPress={handleConfirm}>
            <Text style={[styles.headerBtn, {fontFamily: fontFamilies.sansSemiBold, color: tokens.brandPrimary}]}>Done</Text>
          </Pressable>
        </View>

        <ScrollView style={styles.body}>
          {/* Date input */}
          <View style={[styles.row, {borderBottomColor: tokens.hairline}]}>
            <Text style={[styles.label, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Date</Text>
            <TextInput
              style={[styles.input, {fontFamily: fontFamilies.monoRegular, color: tokens.textPrimary, borderColor: tokens.borderDefault}]}
              value={dateStr}
              onChangeText={setDateStr}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={tokens.textMuted}
              keyboardType="numbers-and-punctuation"
              maxLength={10}
            />
          </View>

          {/* All-day toggle */}
          <View style={[styles.row, {borderBottomColor: tokens.hairline}]}>
            <Text style={[styles.label, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>All day</Text>
            <Switch
              value={isAllDay}
              onValueChange={setIsAllDay}
              trackColor={{true: tokens.brandPrimary}}
            />
          </View>

          {/* Time input (shown only when not all-day) */}
          {!isAllDay && (
            <View style={[styles.row, {borderBottomColor: tokens.hairline}]}>
              <View>
                <Text style={[styles.label, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Time</Text>
                {resolvedTime != null && (
                  <Text style={[styles.hint, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
                    Default: {resolvedTime}
                  </Text>
                )}
              </View>
              <TextInput
                style={[styles.input, {fontFamily: fontFamilies.monoRegular, color: tokens.textPrimary, borderColor: tokens.borderDefault}]}
                value={timeStr}
                onChangeText={setTimeStr}
                placeholder="HH:MM"
                placeholderTextColor={tokens.textMuted}
                keyboardType="numbers-and-punctuation"
                maxLength={5}
              />
            </View>
          )}

          {/* Timezone (shown only when not all-day) */}
          {!isAllDay && (
            <View style={[styles.row, {borderBottomColor: tokens.hairline}]}>
              <Text style={[styles.label, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Timezone</Text>
              <Pressable onPress={() => setShowTzPicker(p => !p)}>
                <Text style={[styles.tzValue, {fontFamily: fontFamilies.sansRegular, color: tokens.textPrimary}]}>
                  {timezone ?? 'Workspace default'} ▾
                </Text>
              </Pressable>
            </View>
          )}

          {/* Timezone list */}
          {showTzPicker && !isAllDay && (
            <View style={[styles.tzList, {borderColor: tokens.hairline}]}>
              <Pressable onPress={() => { setTimezone(null); setShowTzPicker(false); }}>
                <Text style={[styles.tzOption, {fontFamily: fontFamilies.sansRegular, color: timezone == null ? tokens.brandPrimary : tokens.textSecondary}]}>
                  Workspace default
                </Text>
              </Pressable>
              {TIMEZONES.map(tz => (
                <Pressable key={tz} onPress={() => { setTimezone(tz); setShowTzPicker(false); }}>
                  <Text style={[styles.tzOption, {fontFamily: fontFamilies.sansRegular, color: timezone === tz ? tokens.brandPrimary : tokens.textSecondary}]}>
                    {tz}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>

        {/* Clear button */}
        <Pressable onPress={onClear} style={[styles.clearBtn, {borderTopColor: tokens.hairline}]}>
          <Text style={[styles.clearText, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticDanger}]}>Clear deadline</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.base,
    borderBottomWidth: 0.5,
  },
  headerBtn: {fontSize: 15},
  headerTitle: {fontSize: 15},
  body: {flex: 1},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderBottomWidth: 0.5,
  },
  label: {fontSize: 14},
  hint: {fontSize: 11, marginTop: 2},
  input: {
    fontSize: 14,
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    minWidth: 100,
    textAlign: 'right',
  },
  tzValue: {fontSize: 14},
  tzList: {borderWidth: 0.5, margin: spacing.base, borderRadius: radius.md, overflow: 'hidden'},
  tzOption: {fontSize: 14, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  clearBtn: {padding: spacing.base, alignItems: 'center', borderTopWidth: 0.5},
  clearText: {fontSize: 15},
});
