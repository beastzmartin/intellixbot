import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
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
    return <ScreenState kind="denied" message="Payslips aren’t available for your role in this workspace." />;
  }

  const latest = payslips[0] ?? null;
  const snapshotLines = (selected?.snapshotJson?.lines as Array<{name?: string; category?: string; amount?: string | number}> | undefined) ?? [];

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={(): void => { void load(); }} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <Panel title="Payslip notice">
          <Text variant="bodySm" color="secondary">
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
          <MetricCard label="Downloads" value={String(payslips.reduce((acc, p) => acc + p.downloadCount, 0))} />
        </MetricGrid>
        <View style={styles.actions}>
          <Button
            label={revealed ? 'Mask salary figures' : 'Reveal salary figures'}
            onPress={(): void => setRevealed(v => !v)}
          />
        </View>
      </Panel>

      {selected != null && (
        <Panel title={`Payslip ${selected.payslipNumber} (${selected.periodKey})`}>
          <Text variant="bodySm" color="secondary">
            Status: {selected.status} · Access log entries: {selected.accessLogs.length}
          </Text>
          {snapshotLines.length > 0 && (
            <View style={styles.breakdown}>
              {snapshotLines.slice(0, 12).map((line, idx) => (
                <ListRow
                  key={`${line.name ?? 'line'}-${idx}`}
                  title={line.name ?? 'Component'}
                  subtitle={line.category ?? 'PAYROLL'}
                  meta={formatAmount(line.amount, selected.currency, revealed)}
                />
              ))}
            </View>
          )}
          <View style={styles.actions}>
            <Button label="Close breakdown" onPress={(): void => setSelected(null)} />
          </View>
        </Panel>
      )}

      <SectionHeader title={`Published payslips (${payslips.length})`} />
      {!loading && payslips.length === 0 ? (
        <ScreenState kind="empty" message="No published payslips yet." />
      ) : (
        payslips.map(p => (
          <ListRow
            key={p.id}
            title={`${p.periodKey} · ${p.payslipNumber}`}
            subtitle={`${p.employee?.fullName ?? 'Employee'} · Gross ${formatAmount(p.runItem?.grossPay, p.currency, revealed)} · Ded ${formatAmount(p.runItem?.totalDeductions, p.currency, revealed)}`}
            meta={loadingDetail ? '...' : formatAmount(p.runItem?.netPay, p.currency, revealed)}
            showChevron
            onPress={(): void => {
              void handleOpenDetail(p.id);
            }}
          />
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  actions: {marginTop: spacing.sm},
  breakdown: {marginTop: spacing.xs},
  content: {paddingBottom: spacing['2xl']},
});
