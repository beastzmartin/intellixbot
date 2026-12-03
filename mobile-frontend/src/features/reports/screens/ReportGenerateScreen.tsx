import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useMemo, useRef, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {DateField} from '../../../components/DateField';
import {isValidDayKey} from '../../../components/dates';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {generateUuidV4} from '../../../infrastructure/offline/outboxQueue';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  REPORT_PERIODS,
  REPORT_PERIOD_LABELS,
  chooseColumns,
  exportableFormats,
  fetchReportColumns,
  fetchReportSettings,
  fetchReportTypes,
  generateReport,
  type ReportFormat,
  type ReportPeriod,
} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'ReportGenerate'>;

/**
 * Generate a report: type, period and file format. Columns are the server's
 * recommended set for the type (no column designer on mobile). Online only.
 */
export function ReportGenerateScreen({route, navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canCreate = useCapability('reports.create') === 'allowed';
  const [typeKey, setTypeKey] = useState<string | null>(route.params?.reportType ?? null);
  const [period, setPeriod] = useState<ReportPeriod>('THIS_MONTH');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [format, setFormat] = useState<ReportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // One key per intent: a retry after a lost answer returns the same report instead of a second one.
  const idempotencyKey = useRef(generateUuidV4());

  const types = useScopedQuery({
    scope,
    key: ['reports', 'types'],
    enabled: canCreate,
    load: useCallback((signal: AbortSignal) => fetchReportTypes(scope, signal), [scope]),
  });
  const settings = useScopedQuery({
    scope,
    key: ['reports', 'settings'],
    enabled: canCreate,
    load: useCallback((signal: AbortSignal) => fetchReportSettings(scope, signal), [scope]),
  });
  const type = types.data?.find(t => t.key === typeKey) ?? null;
  const mode = type?.modes[0]?.key ?? 'DEFAULT';
  const columns = useScopedQuery({
    scope,
    key: ['reports', 'columns', typeKey, mode],
    enabled: canCreate && typeKey != null,
    load: useCallback(
      (signal: AbortSignal) => (typeKey == null ? Promise.resolve(null) : fetchReportColumns(scope, typeKey, mode, signal)),
      [scope, typeKey, mode],
    ),
  });

  const formats = useMemo(
    () => exportableFormats(settings.data?.allowedFormats ?? [], scope.grants),
    [settings.data, scope.grants],
  );
  const chosenFormat: ReportFormat | null =
    format != null && formats.includes(format)
      ? format
      : formats.includes(settings.data?.defaultFormat as ReportFormat)
        ? (settings.data?.defaultFormat as ReportFormat)
        : formats[0] ?? null;
  const columnKeys = columns.data != null ? chooseColumns(columns.data) : [];
  const customOk = period !== 'CUSTOM' || (isValidDayKey(start) && isValidDayKey(end) && start <= end);

  // Any change to the request is a new intent and gets a new key.
  const touch = <T,>(set: (v: T) => void): ((v: T) => void) => (v: T): void => {
    idempotencyKey.current = generateUuidV4();
    set(v);
  };

  if (!canCreate) {
    return <ScreenState kind="denied" message="You can’t generate reports in this workspace." />;
  }
  if (types.data == null || settings.data == null) {
    const s = types.data == null ? types : settings;
    return s.status === 'loading' ? (
      <ScreenState kind="loading" />
    ) : (
      <ScreenState kind={s.status === 'offline' ? 'offline' : s.status === 'denied' ? 'denied' : 'error'} message={s.error} onRetry={s.refresh} />
    );
  }

  const submit = async (): Promise<void> => {
    if (submitting || type == null || chosenFormat == null) {
      return;
    }
    if (columnKeys.length === 0) {
      setError('No columns are available to you for this report type.');
      return;
    }
    setSubmitting(true);
    setError(null);
    const {result, stillCurrent} = await generateReport(
      scope,
      {reportType: type.key, mode, period, startDate: start, endDate: end, format: chosenFormat, columns: columnKeys},
      idempotencyKey.current,
    );
    setSubmitting(false);
    if (!stillCurrent) {
      return;
    }
    if (result.ok) {
      invalidateScoped(['reports'], scope);
      navigation.replace('ReportDetail', {reportId: result.data.id, workspaceId: scope.workspaceId});
      return;
    }
    if (result.isNetworkError) {
      setError('No connection. Tap Generate again: the same request is sent, so no duplicate report is created.');
      return;
    }
    setError(result.problem.detail ?? 'The report could not be queued.');
  };

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Group label="Report type">
        {types.data.map(t => (
          <Chip key={t.key} label={t.label} on={t.key === typeKey} onPress={() => touch(setTypeKey)(t.key)} />
        ))}
      </Group>
      {type?.description != null && (
        <Text variant="bodySm" color="secondary">
          {type.description}
        </Text>
      )}

      <Group label="Date range">
        {REPORT_PERIODS.map(p => (
          <Chip key={p} label={REPORT_PERIOD_LABELS[p]} on={p === period} onPress={() => touch(setPeriod)(p)} />
        ))}
      </Group>
      {period === 'CUSTOM' && (
        <View style={styles.row}>
          <View style={styles.flex}>
            <DateField label="From" value={start} onChange={touch(setStart)} />
          </View>
          <View style={styles.flex}>
            <DateField
              label="To"
              value={end}
              onChange={touch(setEnd)}
              error={isValidDayKey(start) && isValidDayKey(end) && end < start ? 'Must be on or after the start.' : null}
            />
          </View>
        </View>
      )}

      <Group label="File format">
        {formats.length === 0 ? (
          <Text variant="bodySm" color="muted">
            You don’t have permission to export any format enabled in this workspace.
          </Text>
        ) : (
          formats.map(f => <Chip key={f} label={f} on={f === chosenFormat} onPress={() => touch(setFormat)(f)} />)
        )}
      </Group>

      {typeKey != null && (
        <Text variant="caption" color="muted">
          {columns.status === 'loading'
            ? 'Loading columns…'
            : columns.data != null
              ? `${columnKeys.length} recommended columns. Edit columns on the web Report Builder.`
              : columns.error ?? 'Columns couldn’t be loaded.'}
        </Text>
      )}

      {error != null && (
        <Text variant="bodySm" color="danger" accessibilityLiveRegion="assertive">
          {error}
        </Text>
      )}
      <Button
        label="Generate"
        loading={submitting}
        disabled={!online || submitting || type == null || chosenFormat == null || !customOk || columnKeys.length === 0}
        onPress={() => void submit()}
      />
      {!online && (
        <Text variant="caption" color="muted">
          Generating a report needs a connection.
        </Text>
      )}
    </ScrollView>
  );
}

function Group({label, children}: {label: string; children: React.ReactNode}): React.JSX.Element {
  return (
    <View style={styles.group}>
      <Text variant="labelSm" color="secondary">
        {label}
      </Text>
      <View style={styles.chips} accessibilityRole="radiogroup">
        {children}
      </View>
    </View>
  );
}

function Chip({label, on, onPress}: {label: string; on: boolean; onPress: () => void}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{selected: on}}
      onPress={onPress}
      style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: tokens.surface}]}
    >
      <Text variant="labelSm" color={on ? 'brand' : 'secondary'}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: {padding: spacing.base, gap: spacing.base, paddingBottom: spacing['2xl']},
  group: {gap: spacing.sm},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  chip: {minHeight: 36, paddingHorizontal: spacing.md, justifyContent: 'center', borderRadius: radius.full, borderWidth: hairlineWidth},
  row: {flexDirection: 'row', gap: spacing.md},
  flex: {flex: 1},
});
