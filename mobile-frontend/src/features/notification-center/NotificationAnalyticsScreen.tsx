/**
 * Notification analytics — Mobile Part 14 (B25).
 *
 * GET workspaces/{id}/notifications/analytics?days=7|30|90 (notification-command-center.service.ts analytics()).
 * Every figure is the server's aggregation over the whole window (never a count of loaded rows). Costs and
 * wallet reconciliation appear only when the server includes them (billing rights). Export stays on the web.
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../access/usePermission';
import {useScopedQuery} from '../../api/scoped';
import {BarChart, MetricCard, MetricGrid} from '../../components/charts';
import {Button} from '../../design/components/Button';
import {Chip} from '../../design/components/Chip';
import {ScreenState} from '../../design/components/ScreenState';
import {SkeletonList} from '../../design/components/Skeleton';
import {Text} from '../../design/components/Text';
import {sizes, spacing, useTheme} from '../../design/theme';
import type {MoreStackParamList} from '../../navigation/types';
import {Group, Row} from '../account/ui';
import {useScope} from '../workspaces';

import {loadNotificationAnalytics, loadWalletAlert} from './api';
import {analyticsTotals, channelLabel, deliveryErrorLabel, formatMoney} from './logic';

const WINDOWS = [7, 30, 90] as const;
const SENDER_TEXT: Record<string, string> = {WORKSPACE_OWN: 'own account', INTELLIX_OFFICIAL: 'official', PLATFORM: 'platform'};

export function NotificationAnalyticsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const canView = useCapability('notifications.logs') === 'allowed';
  const [days, setDays] = useState<number>(30);

  const q = useScopedQuery({
    scope,
    key: ['ncc', 'analytics', String(days)],
    enabled: canView,
    load: useCallback((s: AbortSignal) => loadNotificationAnalytics(scope, days, s), [scope, days]),
  });

  // Charges are in the wallet's currency; the analytics answer does not repeat it.
  const wallet = useScopedQuery({
    scope,
    key: ['ncc', 'alert'],
    enabled: canView && q.data?.costVisible === true,
    load: useCallback((s: AbortSignal) => loadWalletAlert(scope, s), [scope]),
  });
  const currency = wallet.data?.currency ?? null;
  const money = (minor: number): string => (currency != null ? formatMoney(minor, currency) : (minor / 100).toFixed(2));

  if (!canView) {
    return <ScreenState kind="denied" message="Notification analytics need the “View notification delivery logs” permission." />;
  }

  const a = q.data;
  const t = a ? analyticsTotals(a.series) : null;
  // A bar per day is unreadable over 90 days on a phone; show weekly sums past 30 days.
  const chartData =
    a == null
      ? []
      : a.series.length <= 31
        ? a.series.map(p => ({label: p.date.slice(5), value: p.delivered + p.accepted + p.failed}))
        : chunk(a.series, 7).map(w => ({label: w[0]?.date.slice(5) ?? '', value: w.reduce((n, p) => n + p.delivered + p.accepted + p.failed, 0)}));

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
    >
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Period">
        {WINDOWS.map(d => (
          <Chip key={d} label={`${d} days`} role="radio" selected={days === d} onPress={() => setDays(d)} />
        ))}
      </View>

      {a == null || t == null ? (
        q.status === 'loading' ? (
          <SkeletonList rows={5} label="Loading notification analytics" />
        ) : (
          <ScreenState kind={q.status === 'denied' || q.status === 'offline' ? q.status : 'error'} message={q.error} onRetry={q.refresh} />
        )
      ) : (
        <>
          <Text variant="caption" color="secondary">
            {`${new Date(a.from).toLocaleDateString([], {dateStyle: 'medium'})} – ${new Date(a.to).toLocaleDateString([], {dateStyle: 'medium'})}`}
          </Text>
          <MetricGrid>
            <MetricCard label="Generated" value={t.generated} />
            <MetricCard label="Delivery confirmed" value={t.delivered} tone="success" hint={t.confirmedRate != null ? `${t.confirmedRate}% of finished` : null} />
            <MetricCard label="Sent, not confirmed" value={t.sentUnconfirmed} hint="Provider accepted" />
            <MetricCard label="Failed" value={t.failed} tone={t.failed > 0 ? 'danger' : 'default'} onPress={t.failed > 0 ? () => navigation.navigate('NotificationDeliveries', {status: 'FAILED'}) : undefined} />
            <MetricCard label="Not sent by rules" value={t.suppressed} />
            <MetricCard label="Queued" value={t.queued} />
          </MetricGrid>

          {chartData.length > 0 && <BarChart title={a.series.length <= 31 ? 'Messages per day' : 'Messages per week'} data={chartData} />}

          {a.bySender.length > 0 && (
            <Group title="By channel and sender" footer={a.costVisible ? 'Costs are what deliveries recorded; settled wallet holds are authoritative.' : null}>
              {a.bySender.map(r => (
                <Row
                  key={`${r.channel}-${r.sender}-${r.billingMode}`}
                  label={`${channelLabel(r.channel)} · ${SENDER_TEXT[r.sender] ?? r.sender}`}
                  detail={`${r.count}${a.costVisible && r.costMinor != null && r.costMinor > 0 ? ` · ${money(r.costMinor)}` : ''}`}
                />
              ))}
            </Group>
          )}

          {a.latency.length > 0 && (
            <Group title="Median time to send">
              {a.latency.map(l => (
                <Row key={l.channel} label={channelLabel(l.channel)} detail={l.medianSeconds == null ? '—' : `${l.medianSeconds}s (${l.sample})`} />
              ))}
            </Group>
          )}

          {a.errors.length > 0 && (
            <Group title="Top errors">
              {a.errors.map(e => (
                <Row key={`${e.channel}-${e.errorCode ?? ''}`} label={`${channelLabel(e.channel)} · ${deliveryErrorLabel(e.errorCode)}`} detail={String(e.count)} />
              ))}
            </Group>
          )}

          {a.fallbackCount > 0 && (
            <Text variant="bodySm" color="secondary">
              {`${a.fallbackCount} message${a.fallbackCount === 1 ? '' : 's'} used a fallback sender.`}
            </Text>
          )}

          {a.reconciliation != null && (
            <Group title="Wallet reconciliation" footer={a.reconciliation.note}>
              <Row label="Settled holds" detail={`${money(a.reconciliation.settledHoldsMinor)} (${a.reconciliation.settledHolds})`} />
              <Row label="Recorded on deliveries" detail={money(a.reconciliation.deliveryChargesMinor)} />
              <Row label="Difference" detail={money(a.reconciliation.differenceMinor)} />
              <Row label="Released holds" detail={String(a.reconciliation.releasedHolds)} />
            </Group>
          )}

          <Button label="Open delivery center" variant="secondary" onPress={() => navigation.navigate('NotificationDeliveries', undefined)} />
          <Text variant="caption" color="muted">
            Exports are available from Notifications on the web.
          </Text>
        </>
      )}
    </ScrollView>
  );
}

function chunk<T>(list: ReadonlyArray<T>, size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) {
    out.push(list.slice(i, i + size));
  }
  return out;
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.base,
    gap: spacing.md,
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  chips: {flexDirection: 'row', gap: spacing.xs},
});
