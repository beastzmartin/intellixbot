import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {FlatList, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Avatar} from '../../../design/components/Avatar';
import {Chip} from '../../../design/components/Chip';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenContainer} from '../../../design/components/Screen';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {fetchHrmsDirectory, type HrmsEmployeeItem} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'HrmsDirectory'>;

const STATUS_FILTERS = ['ALL', 'ACTIVE', 'PROBATION', 'INTERNSHIP', 'CONTRACTUAL', 'SUSPENDED'] as const;

export function HrmsDirectoryScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.directory') === 'allowed';

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string>('ALL');
  const [items, setItems] = useState<HrmsEmployeeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchHrmsDirectory(scope, {
      search: search.trim() || undefined,
      status: status === 'ALL' ? undefined : status,
      pageSize: 60,
    });
    if (res?.ok) {
      setItems(res.data.items);
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    setLoading(false);
  }, [scope, search, status]);

  useEffect(() => {
    if (!canView) {
      return;
    }
    const t = setTimeout(() => void load(), 150);
    return (): void => clearTimeout(t);
  }, [canView, load]);

  if (!canView) {
    return (
      <ScreenContainer>
        <ScreenState kind="denied" message="People directory isn’t available for your role." />
      </ScreenContainer>
    );
  }

  const listHeader = (
    <View>
      <View style={styles.controls}>
        <SearchField
          value={search}
          onChangeText={setSearch}
          placeholder="Search name, ID, or designation"
          accessibilityLabel="Search employee directory"
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          accessibilityRole="radiogroup"
          accessibilityLabel="Filter by employment status"
        >
          {STATUS_FILTERS.map(s => (
            <Chip
              key={s}
              label={s === 'ALL' ? 'All' : s.charAt(0) + s.slice(1).toLowerCase()}
              role="radio"
              selected={status === s}
              onPress={() => setStatus(s)}
            />
          ))}
        </ScrollView>
      </View>

      {error != null && (
        <View style={styles.pad}>
          <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
            {error}
          </Text>
        </View>
      )}
    </View>
  );

  return (
    <ScreenContainer>
      <FlatList
        data={loading && items.length === 0 ? [] : items}
        keyExtractor={emp => emp.id}
        ListHeaderComponent={listHeader}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.brandPrimary} />}
        ListEmptyComponent={
          loading ? (
            <View style={styles.pad}>
              <SkeletonList rows={5} />
            </View>
          ) : (
            <ScreenState kind={search.trim() !== '' ? 'empty-search' : 'empty'} message="No matching employees in this workspace." />
          )
        }
        renderItem={({item: emp}) => (
          <ListRow
            leading={<Avatar name={emp.fullName} size="md" />}
            title={emp.fullName}
            subtitle={`${emp.employeeCode} · ${emp.designation || emp.department?.name || emp.employmentType}`}
            trailing={
              <StatusTag
                label={emp.status.charAt(0) + emp.status.slice(1).toLowerCase()}
                semantic={emp.status === 'ACTIVE' ? 'success' : emp.status === 'SUSPENDED' ? 'danger' : 'warning'}
              />
            }
            showChevron
            accessibilityHint="Opens employee profile"
            onPress={() =>
              navigation.navigate('HrmsEmployeeProfile', {
                workspaceId: scope.workspaceId,
                employeeId: emp.id,
                name: emp.fullName,
              })
            }
          />
        )}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing['2xl'],
    flexGrow: 1,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  controls: {padding: spacing.base, gap: spacing.sm},
  chips: {gap: spacing.xs},
  pad: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm},
});
