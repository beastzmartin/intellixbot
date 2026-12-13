/**
 * Repo unit 16 — organisation chart (GET /workspaces/{w}/org-chart).
 * Two views of the same answer: a collapsible department tree, and a flat
 * list that spells out each person's department and manager (the accessible
 * alternative; screen readers announce each row in full).
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useMemo, useState} from 'react';
import {FlatList, Pressable, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import type {DirectoryStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {loadDepartmentStats, loadOrgChart} from '../api';
import {buildOrgTree, flatOrgList, visibleRows} from '../logic';

type Props = NativeStackScreenProps<DirectoryStackParamList, 'OrgChart'>;

export function OrgChartScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const allowed = useCapability('hierarchy.read') === 'allowed';
  const [view, setView] = useState<'tree' | 'list'>('tree');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const q = useScopedQuery({scope, key: ['org-chart'], enabled: allowed, load: useCallback((s: AbortSignal) => loadOrgChart(scope, s), [scope])});
  const stats = useScopedQuery({scope, key: ['department-stats'], enabled: allowed, load: useCallback((s: AbortSignal) => loadDepartmentStats(scope, s), [scope])});
  const tree = useMemo(() => (q.data != null ? buildOrgTree(q.data) : []), [q.data]);
  const rows = useMemo(() => visibleRows(tree, expanded), [tree, expanded]);
  const flat = useMemo(() => (q.data != null ? flatOrgList(q.data) : []), [q.data]);

  if (!allowed) {
    return <ScreenState kind="denied" message="The org chart needs the departments permission." />;
  }
  if (q.data == null) {
    return <ScreenState kind={q.status === 'ready' || q.status === 'disabled' ? 'error' : q.status} message={q.error} onRetry={q.refresh} />;
  }
  const toggle = (id: string): void =>
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  const header = (
    <View style={styles.header}>
      {stats.data != null && (
        <Text variant="caption" color="muted">
          {stats.data.activeDepartments} active departments · {stats.data.totalMembers} in departments · {stats.data.unassignedEmployees} without one
        </Text>
      )}
      <Segmented options={[{value: 'tree', label: 'Tree'}, {value: 'list', label: 'List'}]} value={view} onChange={setView} />
      {view === 'tree' && (
        <Pressable accessibilityRole="button" onPress={() => setExpanded(expanded.size > 0 ? new Set() : new Set(tree.flatMap(function all(n): string[] {return [n.id, ...n.children.flatMap(all)];})))} style={styles.expandAll}>
          <Text variant="labelSm" color="brand">
            {expanded.size > 0 ? 'Collapse all' : 'Expand all'}
          </Text>
        </Pressable>
      )}
    </View>
  );

  if (view === 'list') {
    return (
      <FlatList
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        data={flat}
        keyExtractor={r => r.id}
        ListHeaderComponent={header}
        refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
        ListEmptyComponent={<ScreenState kind="empty" message="Nobody to show yet." />}
        renderItem={({item}) => <ListRow title={item.name} subtitle={item.detail || null} accessibilityLabel={`${item.name}. ${item.detail}`} />}
      />
    );
  }
  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      data={rows}
      keyExtractor={r => r.node.id}
      ListHeaderComponent={header}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
      ListEmptyComponent={<ScreenState kind="empty" message="No departments yet." />}
      renderItem={({item}) => {
        const hasChildren = item.node.children.length > 0;
        const deptId = item.node.kind === 'department' ? item.node.id.slice(2) : null;
        return (
          <View style={{paddingLeft: item.depth * spacing.lg}}>
            <ListRow
              title={item.node.label}
              subtitle={item.node.detail}
              leading={
                hasChildren ? (
                  <Icon name={item.expanded ? 'chevron-down' : 'chevron-right'} color={tokens.textSecondary} size={14} />
                ) : undefined
              }
              accessibilityRole={hasChildren ? 'button' : undefined}
              accessibilityState={hasChildren ? {expanded: item.expanded} : undefined}
              accessibilityLabel={`${item.node.label}${item.node.detail != null ? `, ${item.node.detail}` : ''}${hasChildren ? (item.expanded ? ', expanded' : ', collapsed') : ''}`}
              onPress={hasChildren ? () => toggle(item.node.id) : undefined}
              trailing={
                deptId != null ? (
                  <Button label="Open" size="sm" variant="ghost" accessibilityLabel={`Open ${item.node.label}`} onPress={() => navigation.navigate('DepartmentDetail', {workspaceId: scope.workspaceId, departmentId: deptId, name: item.node.label})} />
                ) : undefined
              }
            />
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl'], width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  header: {padding: spacing.base, gap: spacing.sm},
  expandAll: {minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start'},
});
