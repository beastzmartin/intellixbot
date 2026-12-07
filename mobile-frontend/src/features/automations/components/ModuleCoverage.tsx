/**
 * What Automation Studio can connect to in this workspace (Part 5 module matrix). Read-only; every state and reason
 * comes from the server, the same contract the web client shows.
 */
import React, {useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {useAutomationModuleMatrix} from '../hooks/useAutomations';
import {groupModuleMatrix, matrixStateText} from '../types/moduleMatrix';

export function ModuleCoverage({scope}: {scope: ConfirmedScope}): React.JSX.Element | null {
  const tokens = useTheme();
  const {canRead, matrix} = useAutomationModuleMatrix(scope);
  const [open, setOpen] = useState<string | null>(null);
  if (!canRead || matrix == null) {
    return null;
  }
  return (
    <View style={[styles.box, {backgroundColor: tokens.surface, borderTopColor: tokens.hairline}]}>
      <Text variant="labelMd">What automations can connect to</Text>
      {groupModuleMatrix(matrix.rows).map(g => (
        <View key={g.module} style={[styles.group, {borderBottomColor: tokens.hairline}]}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{expanded: open === g.module}}
            accessibilityLabel={`${g.label}, ${g.ready} of ${g.total} ready`}
            onPress={() => setOpen(open === g.module ? null : g.module)}
            style={styles.groupHead}
          >
            <Text variant="bodySm">{g.label}</Text>
            <Text variant="bodySm" color="secondary">
              {g.ready}/{g.total} ready
            </Text>
          </Pressable>
          {open === g.module &&
            g.rows.map(r => (
              <View key={r.item} style={styles.row}>
                <View style={styles.rowText}>
                  <Text variant="bodySm">{r.item}</Text>
                  <Text variant="bodySm" color="secondary">
                    {matrixStateText(r)}
                  </Text>
                </View>
                <StatusTag
                  label={
                    r.state === 'AVAILABLE' ? 'Ready' : r.state === 'DEFERRED' ? 'Not yet' : 'Unavailable'
                  }
                  semantic={
                    r.state === 'AVAILABLE' ? 'success' : r.state === 'DEFERRED' ? 'neutral' : 'warning'
                  }
                />
              </View>
            ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {borderTopWidth: hairlineWidth, padding: spacing.lg, gap: spacing.sm},
  group: {borderBottomWidth: hairlineWidth, paddingVertical: spacing.sm},
  groupHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 44,
    alignItems: 'center',
  },
  row: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingVertical: spacing.xs},
  rowText: {flex: 1, gap: 2},
});
