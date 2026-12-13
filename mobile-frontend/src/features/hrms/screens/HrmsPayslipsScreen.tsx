import React, {useCallback, useEffect, useState} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenContainer} from '../../../design/components/Screen';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  fetchHrmsPayslipDetail,
  fetchHrmsPayslips,
  type HrmsPayslipDetail,
  type HrmsPayslipItem,
} from '../api';

function formatAmount(value: string | number | null | undefined, currency: string, revealed: boolean): string {
  if (!revealed) {
    return '••••••';
  }
  const num = Number(value ?? 0);
  if (Number.isNaN(num)) {
    return `${currency} 0.00`;
  }
  return `${currency} ${num.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
}

export function HrmsPayslipsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.payslipsSelf') === 'allowed';
  const [payslips, setPayslips] = useState<HrmsPayslipItem[]>([]);
  const [selfOnly, setSelfOnly] = useState(true);
  const [revealed, setRevealed] = useState(false);
  const [selected, setSelected] = useState<HrmsPayslipDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const res = await fetchHrmsPayslips(scope, {mineOnly: 'true'});
    if (res?.ok) {
      setPayslips(res.data.items);
      setSelfOnly(res.data.selfOnly);
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const handleOpenDetail = async (payslipId: string): Promise<void> => {
    setLoadingDetail(true);
    setError(null);
    const res = await fetchHrmsPayslipDetail(scope, payslipId);
    setLoadingDetail(false);
    if (res?.ok) {
      setSelected(res.data);
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
  };

  if (!canView) {
    return (
      <ScreenContainer>
        <ScreenState kind="denied" message="Payslips aren’t available for your role in this workspace." />
      </ScreenContainer>
    );
  }

  const latest = payslips[0] ?? null;
  const snapshotLines = (selected?.snapshotJson?.lines as Array<{name?: string; category?: string; amount?: string | number}> | undefined) ?? [];

  const listHeader = (
    <View>
      {error != null && (
        <Panel title="Payslip notice">
          <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
            {error}
          </Text>
        </Panel>
      )}

      <Panel title="Confidentiality & summary">
        <MetricGrid>
          <MetricCard label="Payslips" value={String(payslips.length)} />
          <MetricCard
            label="Latest net pay"
            value={latest ? formatAmount(latest.runItem?.netPay, latest.currency, revealed) : '—'}
          />
          <MetricCard label="Scope" value={selfOnly ? 'Own only' : 'Payroll'} />
        </MetricGrid>
        <View style={styles.actions}>
          <Button
            label={revealed ? 'Mask salary figures' : 'Reveal salary figures'}
            icon={revealed ? 'eye-off' : 'eye'}
            accessibilityLabel={revealed ? 'Mask salary amounts' : 'Reveal salary amounts'}
            onPress={(): void => setRevealed(v => !v)}
          />
        </View>
      </Panel>

      <SectionHeader title={`Published payslips (${payslips.length})`} />
    </View>
  );

  return (
    <ScreenContainer>
      <FlatList
        data={loading && payslips.length === 0 ? [] : payslips}
        keyExtractor={p => p.id}
        ListHeaderComponent={listHeader}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={(): void => { void load(); }} tintColor={tokens.brandPrimary} />}
        ListEmptyComponent={
          loading ? (
            <View style={styles.pad}>
              <SkeletonList rows={4} />
            </View>
          ) : (
            <ScreenState kind="empty" message="No published payslips yet." />
          )
        }
        renderItem={({item: p}) => (
          <ListRow
            icon="shield"
            title={`${p.periodKey} · ${p.payslipNumber}`}
            subtitle={`${p.employee?.fullName ?? 'Employee'} · Gross ${formatAmount(p.runItem?.grossPay, p.currency, revealed)} · Ded ${formatAmount(p.runItem?.totalDeductions, p.currency, revealed)}`}
            meta={loadingDetail ? 'Loading…' : formatAmount(p.runItem?.netPay, p.currency, revealed)}
            showChevron
            accessibilityHint="Opens itemized payslip breakdown sheet"
            onPress={(): void => {
              void handleOpenDetail(p.id);
            }}
          />
        )}
      />

      {selected != null && (
        <Sheet
          title={`Payslip ${selected.payslipNumber}`}
          subtitle={`Period ${selected.periodKey} · Status ${selected.status}`}
          onClose={() => setSelected(null)}
          footer={
            <Button
              label={revealed ? 'Mask amounts' : 'Reveal amounts'}
              icon={revealed ? 'eye-off' : 'eye'}
              variant="secondary"
              onPress={() => setRevealed(v => !v)}
            />
          }
        >
          <View style={styles.sheetBody}>
            <Text variant="caption" color="muted">
              Breakdown view available on mobile (PDF export available on web).
            </Text>
            {snapshotLines.length === 0 ? (
              <Text variant="bodySm" color="muted">
                No itemized salary components in this snapshot.
              </Text>
            ) : (
              snapshotLines.slice(0, 20).map((line, idx) => (
                <ListRow
                  key={`${line.name ?? 'line'}-${idx}`}
                  title={line.name ?? 'Component'}
                  subtitle={line.category ?? 'PAYROLL'}
                  meta={formatAmount(line.amount, selected.currency, revealed)}
                />
              ))
            )}
          </View>
        </Sheet>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  actions: {marginTop: spacing.sm},
  pad: {padding: spacing.base},
  sheetBody: {padding: spacing.base, gap: spacing.xs},
  content: {
    paddingBottom: spacing['2xl'],
    flexGrow: 1,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
});
