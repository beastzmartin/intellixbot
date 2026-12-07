/**
 * Automation Studio Part 8: last-7-days summary on the automations list (runs, success rate, failures, active
 * rules). Read-only and server-computed; hidden for people who cannot read automations.
 */
import React from 'react';
import {StyleSheet, View} from 'react-native';

import {Text} from '../../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {useStudioDashboard} from '../hooks/useAutomations';

export function StudioDashboardCard({scope}: {scope: ConfirmedScope}): React.JSX.Element | null {
  const tokens = useTheme();
  const {canRead, dashboard} = useStudioDashboard(scope);
  if (!canRead || dashboard == null) {
    return null;
  }
  const rate = dashboard.successRate == null ? '—' : `${Math.round(dashboard.successRate * 100)}%`;
  const stats: Array<[string, string]> = [
    ['Runs (7 days)', String(dashboard.executions.executions)],
    ['Succeeded', rate],
    ['Failed', String(dashboard.executions.failed)],
    ['Active', `${dashboard.rules.active}/${dashboard.rules.total}`],
  ];
  return (
    <View style={[styles.row, {borderTopColor: tokens.hairline}]} accessibilityRole="summary">
      {stats.map(([k, v]) => (
        <View key={k} style={styles.cell} accessible accessibilityLabel={`${k}: ${v}`}>
          <Text variant="labelMd">{v}</Text>
          <Text variant="bodySm" color="secondary">
            {k}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', borderTopWidth: hairlineWidth, paddingVertical: spacing.sm, paddingHorizontal: spacing.base},
  cell: {flex: 1, gap: 2},
});
