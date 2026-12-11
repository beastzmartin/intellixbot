import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {fetchHrmsOrgChart, type HrmsOrgChart} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'HrmsOrgChart'>;

interface HrmsOrgNode {
  id: string;
  employeeCode: string;
  fullName: string;
  designation?: string | null;
  directReportCount?: number;
  secondaryManager?: {fullName: string} | null;
  children?: HrmsOrgNode[];
}

function renderNode(
  node: HrmsOrgNode,
  depth: number,
  onSelect: (id: string, name: string) => void,
): React.JSX.Element {
  const indent = Math.min(depth, 4) * 14;
  return (
    <View key={node.id} style={{paddingLeft: indent}}>
      <ListRow
        title={node.fullName}
        subtitle={`${node.employeeCode} · ${node.designation || 'Employee'}${node.secondaryManager ? ` · 2nd mgr: ${node.secondaryManager.fullName}` : ''}`}
        meta={(node.directReportCount ?? 0) > 0 ? String(node.directReportCount) : undefined}
        icon="users"
        showChevron
        accessibilityRole="button"
        accessibilityLabel={`${node.fullName}, ${node.employeeCode}, ${node.designation || 'Employee'}${(node.directReportCount ?? 0) > 0 ? `, ${String(node.directReportCount)} direct reports` : ''}`}
        accessibilityHint="Opens employee profile"
        onPress={() => onSelect(node.id, node.fullName)}
      />
      {Array.isArray(node.children) && node.children.map(child => renderNode(child, depth + 1, onSelect))}
    </View>
  );
}

export function HrmsOrgChartScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canOrg = useCapability('hrms.org') === 'allowed';
  const [chart, setChart] = useState<HrmsOrgChart | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchHrmsOrgChart(scope);
    if (res?.ok) {
      setChart(res.data);
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    if (canOrg) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canOrg, load]);

  if (!canOrg) {
    return <ScreenState kind="denied" message="Organization chart isn’t available for your role." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <View style={styles.pad} accessibilityRole="alert" accessibilityLiveRegion="polite">
          <Text variant="bodySm" color="secondary">
            {error}
          </Text>
        </View>
      )}
      {loading && chart == null && (
        <View style={styles.pad}>
          <SkeletonList rows={5} />
        </View>
      )}
      {chart != null && (
        <>
          <SectionHeader
            title={`Reporting hierarchy · ${chart.totalEmployees} people · ${chart.totalBranches} branches`}
          />
          {chart.reportingTree.length === 0 ? (
            <ScreenState kind="empty" message="No reporting hierarchy configured yet." />
          ) : (
            (chart.reportingTree as HrmsOrgNode[]).map(root =>
              renderNode(root, 0, (employeeId, name) =>
                navigation.navigate('HrmsEmployeeProfile', {workspaceId: scope.workspaceId, employeeId, name}),
              ),
            )
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  pad: {padding: spacing.md},
});
