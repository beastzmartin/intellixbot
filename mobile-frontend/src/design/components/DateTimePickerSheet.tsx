import type DateTimePickerType from '@react-native-community/datetimepicker';
import type {DateTimePickerEvent} from '@react-native-community/datetimepicker';
import React, {useEffect, useMemo, useState} from 'react';
import {FlatList, NativeModules, Platform, Pressable, StyleSheet, UIManager, View} from 'react-native';

import {
  addDays,
  dayKeyInTimeZone,
  formatDayKey,
  isValidDayKey,
  toDayKey,
} from '../../components/dates';
import {getTurboModule} from '../../infrastructure/native/turboModule';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../theme';
import {fontFamilies} from '../typography';

import {Button} from './Button';
import {Chip} from './Chip';
import {Icon} from './Icon';
import {IconButton} from './IconButton';
import {ListRow} from './ListRow';
import {ScreenState} from './ScreenState';
import {SearchField} from './SearchField';
import {Sheet} from './Sheet';
import {Text} from './Text';
import {TextField} from './TextField';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function buildCalendarDaysForMonth(year: number, monthIndex: number): Array<string | null> {
  const first = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const leading = first.getDay();
  const cells: Array<string | null> = [];
  for (let i = 0; i < leading; i++) {
    cells.push(null);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(toDayKey(new Date(year, monthIndex, d)));
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

function parseMonthAnchor(value: string): {year: number; monthIndex: number} {
  if (isValidDayKey(value)) {
    const parts = value.split('-').map(Number);
    return {year: parts[0] ?? 2026, monthIndex: (parts[1] ?? 1) - 1};
  }
  const now = new Date();
  return {year: now.getFullYear(), monthIndex: now.getMonth()};
}

function monthTitle(year: number, monthIndex: number): string {
  return new Date(year, monthIndex, 1).toLocaleDateString(undefined, {month: 'long', year: 'numeric'});
}

interface NativeDateTimePickerModule {
  default: typeof DateTimePickerType;
  DateTimePickerAndroid?: {
    open: (args: {
      value: Date;
      mode?: 'date' | 'time';
      is24Hour?: boolean;
      minimumDate?: Date;
      maximumDate?: Date;
      onChange?: (event: DateTimePickerEvent, date?: Date) => void;
    }) => void;
  };
}

/**
 * Checks whether `@react-native-community/datetimepicker` (MOB9-006) native
 * view/module managers are linked in the running iOS/Android binary.
 */
export function isNativeDateTimePickerAvailable(): boolean {
  if (Platform.OS === 'ios') {
    return typeof UIManager?.getViewManagerConfig === 'function' && UIManager.getViewManagerConfig('RNDateTimePicker') != null;
  }
  if (Platform.OS === 'android') {
    const hasTurbo = getTurboModule('RNCDatePicker') != null || getTurboModule('RNCTimePicker') != null;
    const hasLegacy =
      (NativeModules as Record<string, unknown>).RNCDatePicker != null ||
      (NativeModules as Record<string, unknown>).RNCTimePicker != null;
    return hasTurbo || hasLegacy;
  }
  return false;
}

function loadNativeDateTimePicker(): NativeDateTimePickerModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-community/datetimepicker') as Partial<NativeDateTimePickerModule>;
    return mod?.default != null ? (mod as NativeDateTimePickerModule) : null;
  } catch {
    return null;
  }
}

function dayKeyToLocalDate(dayKey: string): Date {
  const parts = dayKey.split('-').map(Number);
  if (parts.length === 3 && Number.isFinite(parts[0]) && Number.isFinite(parts[1]) && Number.isFinite(parts[2])) {
    return new Date(parts[0] as number, (parts[1] as number) - 1, parts[2] as number, 12, 0, 0);
  }
  return new Date();
}

function NativeSystemPickerRow({
  mode,
  valueDate,
  minDate,
  maxDate,
  onChangeDate,
}: {
  mode: 'date' | 'time';
  valueDate: Date;
  minDate?: Date | undefined;
  maxDate?: Date | undefined;
  onChangeDate: (next: Date) => void;
}): React.JSX.Element | null {
  const [iosOpen, setIosOpen] = useState(false);
  if (!isNativeDateTimePickerAvailable()) {
    return null;
  }
  const mod = loadNativeDateTimePicker();
  if (mod == null) {
    return null;
  }
  const NativePicker = mod.default;

  const openSystemPicker = (): void => {
    if (Platform.OS === 'android' && mod.DateTimePickerAndroid != null) {
      mod.DateTimePickerAndroid.open({
        value: valueDate,
        mode,
        is24Hour: true,
        ...(minDate != null ? {minimumDate: minDate} : {}),
        ...(maxDate != null ? {maximumDate: maxDate} : {}),
        onChange: (event, next) => {
          if (event.type === 'set' && next != null) {
            onChangeDate(next);
          }
        },
      });
      return;
    }
    setIosOpen(prev => !prev);
  };

  return (
    <View style={styles.nativePickerWrap}>
      <Button
        label={iosOpen ? 'Hide system wheel' : mode === 'time' ? 'Use system time wheel' : 'Use system date wheel'}
        icon={mode === 'time' ? 'clock' : 'calendar'}
        variant="ghost"
        size="sm"
        onPress={openSystemPicker}
      />
      {Platform.OS === 'ios' && iosOpen && (
        <NativePicker
          value={valueDate}
          mode={mode}
          display="spinner"
          {...(minDate != null ? {minimumDate: minDate} : {})}
          {...(maxDate != null ? {maximumDate: maxDate} : {})}
          onChange={(_event, next) => {
            if (next != null) {
              onChangeDate(next);
            }
          }}
        />
      )}
    </View>
  );
}

/**
 * Reusable calendar grid component usable standalone inside sheets (e.g.
 * DeadlinePicker) or inside CalendarPickerSheet. Upgrades seamlessly to native
 * `@react-native-community/datetimepicker` (MOB9-006) when native binaries link.
 */
export function InlineCalendarGrid({
  value,
  onSelect,
  minDate,
  maxDate,
  showQuickPresets = true,
  showManualFallback = false,
}: {
  value: string;
  onSelect: (dayKey: string) => void;
  minDate?: string | null | undefined;
  maxDate?: string | null | undefined;
  showQuickPresets?: boolean | undefined;
  showManualFallback?: boolean | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const todayKey = dayKeyInTimeZone();
  const initialAnchor = parseMonthAnchor(value || todayKey);
  const [cursor, setCursor] = useState(initialAnchor);
  const [manualMode, setManualMode] = useState(false);
  const [manualText, setManualText] = useState(value);

  useEffect(() => {
    setManualText(value);
    if (isValidDayKey(value)) {
      setCursor(parseMonthAnchor(value));
    }
  }, [value]);

  const cells = useMemo(() => buildCalendarDaysForMonth(cursor.year, cursor.monthIndex), [cursor.year, cursor.monthIndex]);
  const rows = useMemo(() => {
    const out: Array<Array<string | null>> = [];
    for (let i = 0; i < cells.length; i += 7) {
      out.push(cells.slice(i, i + 7));
    }
    return out;
  }, [cells]);

  const tomorrowKey = toDayKey(addDays(new Date(), 1));
  const nextWeekKey = toDayKey(addDays(new Date(), 7));

  const stepMonth = (delta: number): void => {
    setCursor(prev => {
      const next = new Date(prev.year, prev.monthIndex + delta, 1);
      return {year: next.getFullYear(), monthIndex: next.getMonth()};
    });
  };

  const isDisabled = (dayKey: string): boolean => {
    if (minDate != null && minDate !== '' && dayKey < minDate) {
      return true;
    }
    if (maxDate != null && maxDate !== '' && dayKey > maxDate) {
      return true;
    }
    return false;
  };

  return (
    <View style={styles.calendarWrap}>
      {showQuickPresets && (
        <View style={styles.presetRow}>
          {[
            {label: 'Today', key: todayKey},
            {label: 'Tomorrow', key: tomorrowKey},
            {label: 'Next week', key: nextWeekKey},
          ].map(p => (
            <Chip
              key={p.label}
              label={p.label}
              selected={value === p.key}
              disabled={isDisabled(p.key)}
              onPress={() => onSelect(p.key)}
            />
          ))}
        </View>
      )}

      <View style={styles.monthBar}>
        <IconButton icon="chevron-left" label="Previous month" onPress={() => stepMonth(-1)} />
        <Text variant="labelMd" accessibilityRole="header">
          {monthTitle(cursor.year, cursor.monthIndex)}
        </Text>
        <IconButton icon="chevron-right" label="Next month" onPress={() => stepMonth(1)} />
      </View>

      <View style={styles.weekRow}>
        {WEEKDAYS.map(w => (
          <View key={w} style={styles.dayCell}>
            <Text variant="caption" color="muted">
              {w}
            </Text>
          </View>
        ))}
      </View>

      {rows.map((week, rowIdx) => (
        <View key={rowIdx} style={styles.weekRow}>
          {week.map((dayKey, colIdx) => {
            if (dayKey == null) {
              return <View key={`empty-${colIdx}`} style={styles.dayCell} />;
            }
            const selected = value === dayKey;
            const isToday = dayKey === todayKey;
            const disabled = isDisabled(dayKey);
            const dayNum = Number(dayKey.slice(8, 10));
            return (
              <Pressable
                key={dayKey}
                disabled={disabled}
                onPress={() => onSelect(dayKey)}
                accessibilityRole="button"
                accessibilityLabel={formatDayKey(dayKey, {withYear: true})}
                accessibilityState={{selected, disabled}}
                style={({pressed}) => [
                  styles.dayCell,
                  styles.dayBtn,
                  selected
                    ? {backgroundColor: tokens.brandFill}
                    : pressed
                      ? {backgroundColor: tokens.surfacePressed}
                      : isToday
                        ? {borderWidth: 1, borderColor: tokens.brandPrimary}
                        : null,
                  disabled && styles.disabledDay,
                ]}
              >
                <Text
                  variant="labelSm"
                  color={selected ? 'onBrand' : isToday ? 'brand' : 'primary'}
                  style={styles.monoText}
                >
                  {dayNum}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}

      {showManualFallback && (
        <View style={styles.manualBlock}>
          <NativeSystemPickerRow
            mode="date"
            valueDate={dayKeyToLocalDate(value || todayKey)}
            minDate={minDate != null && isValidDayKey(minDate) ? dayKeyToLocalDate(minDate) : undefined}
            maxDate={maxDate != null && isValidDayKey(maxDate) ? dayKeyToLocalDate(maxDate) : undefined}
            onChangeDate={next => {
              const nextKey = toDayKey(next);
              if (!isDisabled(nextKey)) {
                onSelect(nextKey);
              }
            }}
          />
          <Pressable
            onPress={() => setManualMode(v => !v)}
            accessibilityRole="button"
            accessibilityState={{expanded: manualMode}}
            style={styles.manualLink}
          >
            <Text variant="caption" color="brand">
              {manualMode ? 'Hide keyboard entry' : 'Type YYYY-MM-DD directly'}
            </Text>
          </Pressable>
          {manualMode && (
            <TextField
              label="Date (YYYY-MM-DD)"
              value={manualText}
              onChangeText={t => {
                const clean = t.replace(/[^0-9-]/g, '').slice(0, 10);
                setManualText(clean);
                if (isValidDayKey(clean) && !isDisabled(clean)) {
                  onSelect(clean);
                }
              }}
              placeholder="YYYY-MM-DD"
              keyboardType="numbers-and-punctuation"
              tone="canvas"
              error={manualText !== '' && !isValidDayKey(manualText) ? 'Enter a valid date (YYYY-MM-DD).' : null}
            />
          )}
        </View>
      )}
    </View>
  );
}

/** Visual Calendar Picker Sheet outputting a canonical `YYYY-MM-DD` string. */
export function CalendarPickerSheet({
  visible,
  title = 'Select date',
  value,
  minDate,
  maxDate,
  clearable = true,
  onSelect,
  onClose,
}: {
  visible: boolean;
  title?: string;
  value: string;
  minDate?: string | null | undefined;
  maxDate?: string | null | undefined;
  clearable?: boolean | undefined;
  onSelect: (next: string) => void;
  onClose: () => void;
}): React.JSX.Element | null {
  const tokens = useTheme();
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    if (visible) {
      setDraft(isValidDayKey(value) ? value : dayKeyInTimeZone());
    }
  }, [visible, value]);

  if (!visible) {
    return null;
  }

  return (
    <Sheet
      title={title}
      subtitle={isValidDayKey(draft) ? formatDayKey(draft, {withYear: true}) : 'Choose a date'}
      onClose={onClose}
      footer={
        <View style={[styles.footerRow, {borderTopColor: tokens.hairline}]}>
          {clearable && value !== '' && (
            <View style={styles.footerItem}>
              <Button
                label="Clear"
                variant="secondary"
                fullWidth
                onPress={() => {
                  onSelect('');
                  onClose();
                }}
              />
            </View>
          )}
          <View style={styles.footerItem}>
            <Button
              label="Apply date"
              variant="primary"
              fullWidth
              disabled={!isValidDayKey(draft)}
              onPress={() => {
                onSelect(draft);
                onClose();
              }}
            />
          </View>
        </View>
      }
    >
      <View style={styles.sheetPad}>
        <InlineCalendarGrid
          value={draft}
          onSelect={setDraft}
          minDate={minDate}
          maxDate={maxDate}
          showQuickPresets
          showManualFallback
        />
      </View>
    </Sheet>
  );
}

const TIME_PRESETS = ['09:00', '10:00', '12:00', '14:00', '17:00', '19:00'] as const;
const MINUTE_CHOICES = [0, 15, 30, 45] as const;

export function parseTimeString(value: string): {hour: number; minute: number} {
  const m = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (m != null) {
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
      return {hour: h, minute: min};
    }
  }
  return {hour: 9, minute: 0};
}

export function formatTimeParts(hour: number, minute: number): string {
  const h = ((hour % 24) + 24) % 24;
  const m = ((minute % 60) + 60) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Visual Time Picker Sheet outputting canonical 24-hour `HH:MM`. */
export function TimePickerSheet({
  visible,
  title = 'Select time',
  value,
  presets = TIME_PRESETS,
  onSelect,
  onClose,
}: {
  visible: boolean;
  title?: string;
  value: string;
  presets?: ReadonlyArray<string>;
  onSelect: (next: string) => void;
  onClose: () => void;
}): React.JSX.Element | null {
  const tokens = useTheme();
  const [parts, setParts] = useState(() => parseTimeString(value));

  useEffect(() => {
    if (visible) {
      setParts(parseTimeString(value));
    }
  }, [visible, value]);

  if (!visible) {
    return null;
  }

  const formatted = formatTimeParts(parts.hour, parts.minute);
  const stepHour = (delta: number): void =>
    setParts(p => ({...p, hour: (p.hour + delta + 24) % 24}));
  const stepMinute = (delta: number): void =>
    setParts(p => ({...p, minute: (p.minute + delta + 60) % 60}));

  return (
    <Sheet
      title={title}
      subtitle={`Selected: ${formatted}`}
      onClose={onClose}
      footer={
        <View style={[styles.footerRow, {borderTopColor: tokens.hairline}]}>
          <View style={styles.footerItem}>
            <Button label="Cancel" variant="secondary" fullWidth onPress={onClose} />
          </View>
          <View style={styles.footerItem}>
            <Button
              label="Apply time"
              variant="primary"
              fullWidth
              onPress={() => {
                onSelect(formatted);
                onClose();
              }}
            />
          </View>
        </View>
      }
    >
      <View style={styles.sheetPad}>
        <View style={styles.presetRow}>
          {presets.map(p => (
            <Chip
              key={p}
              label={p}
              selected={formatted === p}
              onPress={() => setParts(parseTimeString(p))}
            />
          ))}
        </View>

        <View style={[styles.stepperRow, {backgroundColor: tokens.surfaceElevated, borderColor: tokens.hairline}]}>
          <View style={styles.stepperCol}>
            <Text variant="caption" color="secondary">
              Hour
            </Text>
            <IconButton icon="chevron-up" label="Increase hour" onPress={() => stepHour(1)} />
            <Text variant="displaySm" style={styles.monoText}>
              {String(parts.hour).padStart(2, '0')}
            </Text>
            <IconButton icon="chevron-down" label="Decrease hour" onPress={() => stepHour(-1)} />
          </View>
          <Text variant="displaySm" color="muted">
            :
          </Text>
          <View style={styles.stepperCol}>
            <Text variant="caption" color="secondary">
              Minute
            </Text>
            <IconButton icon="chevron-up" label="Increase minute" onPress={() => stepMinute(5)} />
            <Text variant="displaySm" style={styles.monoText}>
              {String(parts.minute).padStart(2, '0')}
            </Text>
            <IconButton icon="chevron-down" label="Decrease minute" onPress={() => stepMinute(-5)} />
          </View>
        </View>

        <View style={styles.presetRow}>
          {MINUTE_CHOICES.map(m => (
            <Chip
              key={m}
              label={`:${String(m).padStart(2, '0')}`}
              selected={parts.minute === m}
              onPress={() => setParts(p => ({...p, minute: m}))}
            />
          ))}
        </View>

        <NativeSystemPickerRow
          mode="time"
          valueDate={(() => {
            const d = new Date();
            d.setHours(parts.hour, parts.minute, 0, 0);
            return d;
          })()}
          onChangeDate={next => setParts({hour: next.getHours(), minute: next.getMinutes()})}
        />
      </View>
    </Sheet>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  detail?: string | undefined;
}

/** Reusable searchable picker sheet built on Graphite `Sheet` + `SearchField`. */
export function SearchableSelectSheet({
  visible,
  title,
  searchPlaceholder = 'Search',
  options,
  selectedValue,
  allowClear = false,
  clearLabel = 'None',
  onSelect,
  onClose,
}: {
  visible: boolean;
  title: string;
  searchPlaceholder?: string | undefined;
  options: ReadonlyArray<SelectOption>;
  selectedValue: string | null;
  allowClear?: boolean | undefined;
  clearLabel?: string | undefined;
  onSelect: (value: string | null) => void;
  onClose: () => void;
}): React.JSX.Element | null {
  const tokens = useTheme();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (visible) {
      setQuery('');
    }
  }, [visible]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q === '') {
      return options;
    }
    return options.filter(
      o => o.label.toLowerCase().includes(q) || (o.detail != null && o.detail.toLowerCase().includes(q)),
    );
  }, [options, query]);

  if (!visible) {
    return null;
  }

  return (
    <Sheet title={title} onClose={onClose} maxHeight="88%">
      <View style={styles.selectWrap}>
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder={searchPlaceholder}
          accessibilityLabel={searchPlaceholder}
        />
        {allowClear && query.trim() === '' && (
          <ListRow
            title={clearLabel}
            onPress={() => {
              onSelect(null);
              onClose();
            }}
            trailing={selectedValue == null ? <Icon name="check" color={tokens.brandPrimary} size={16} /> : undefined}
          />
        )}
        <FlatList
          data={filtered}
          keyExtractor={item => item.value}
          scrollEnabled={false}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<ScreenState kind="empty-search" message="No matching options." />}
          renderItem={({item}) => (
            <SelectOptionRow
              option={item}
              selected={item.value === selectedValue}
              onPress={() => {
                onSelect(item.value);
                onClose();
              }}
            />
          )}
        />
      </View>
    </Sheet>
  );
}

function SelectOptionRow({
  option,
  selected,
  onPress,
}: {
  option: SelectOption;
  selected: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <ListRow
      title={option.label}
      meta={option.detail}
      accessibilityState={{selected}}
      trailing={selected ? <Icon name="check" color={tokens.brandPrimary} size={16} /> : undefined}
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  calendarWrap: {gap: spacing.sm},
  presetRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  monthBar: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  weekRow: {flexDirection: 'row', alignItems: 'center'},
  dayCell: {flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center'},
  dayBtn: {borderRadius: radius.md},
  disabledDay: {opacity: 0.35},
  monoText: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
  manualBlock: {gap: spacing.xs, paddingTop: spacing.xs},
  nativePickerWrap: {alignItems: 'flex-start', gap: spacing.xs},
  manualLink: {minHeight: sizes.touch, justifyContent: 'center'},
  sheetPad: {paddingHorizontal: spacing.base, paddingBottom: spacing.md, gap: spacing.md},
  footerRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    borderTopWidth: hairlineWidth,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
  },
  footerItem: {flex: 1},
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xl,
    padding: spacing.base,
    borderRadius: radius.lg,
    borderWidth: hairlineWidth,
  },
  stepperCol: {alignItems: 'center', gap: spacing.xs},
  selectWrap: {paddingHorizontal: spacing.base, paddingBottom: spacing.md, gap: spacing.sm},
});
