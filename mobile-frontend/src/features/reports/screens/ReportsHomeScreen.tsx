import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';
import {z} from 'zod';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {SyncNotice, formatSyncedAt} from '../../../components/SyncNotice';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenContainer} from '../../../design/components/Screen';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  ReportCardSchema,
  fetchRecentReports,
  fetchReportTypes,
  reportStatusLabel,
  reportStatusSemantic,
} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'Reports'>;

const REALTIME: ReadonlyArray<string> = ['notification.created'];
const RecentSchema = z.object({items: z.array(ReportCardSchema), meta: z.object({total: z.number(), page: z.number(), pageSize: z.number(), totalPages: z.number()})});

/** Report Center home: the report types this person may run, and recent reports. */
export function ReportsHomeScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canAccess = useCapability('reports.access') === 'allowed';
  const canCreate = useCapability('reports.create') === 'allowed';

  const types = useScopedQuery({
    scope,
    key: ['reports', 'types'],
    enabled: canAccess && canCreate,
    load: useCallback((signal: AbortSignal) => fetchReportTypes(scope, signal), [scope]),
  });
  const recent = useCachedScopedQuery({
    scope,
    key: ['reports', 'recent'],
    enabled: canAccess,
    namespace: 'reports.recent',
    schema: RecentSchema,
    load: useCallback((signal: AbortSignal) => fetchRecentReports(scope, signal), [scope]),
  });

  // "Your report is ready / failed" arrives as an in-app notification about a report.
  const {refresh} = recent;
  useRealtimeEventSubscription(
    scope,
    REALTIME,
    useCallback(
      event => {
        const n = (event.data as {notification?: {resourceType?: unknown}} | undefined)?.notification;
        if (n?.resourceType === 'report') {
          refresh();
        }
      },
      [refresh],
    ),
  );

  if (!canAccess) {
    return (
      <ScreenContainer>
        <ScreenState kind="denied" message="You don’t have access to reports in this workspace." />
      </ScreenContainer>
    );
  }

  const listHeader = (
    <View>
      {canCreate && (
        <>
          <SectionHeader title="Generate report" />
          {types.status === 'loading' && <SkeletonList rows={3} leading="none" label="Loading report types" />}
          {types.data != null && types.data.length === 0 && <ScreenState kind="empty" message="No report types are available to you." />}
          {types.data?.map(t => (
            <ListRow
              key={t.key}
              title={t.label}
              subtitle={t.description ?? null}
              showChevron
              disabled={!online}
              onPress={() => navigation.navigate('ReportGenerate', {reportType: t.key})}
            />
          ))}
          {types.data == null && types.status !== 'loading' && (
            <ScreenState kind={types.status === 'offline' ? 'offline' : types.status === 'denied' ? 'denied' : 'error'} message={types.error} onRetry={types.refresh} />
          )}
          {!online && (
            <Text variant="caption" color="muted" style={styles.note}>
              Generating a report needs a connection.
            </Text>
          )}
        </>
      )}

      <SectionHeader title="Recent reports" />
      <SyncNotice stale={recent.stale} syncedAt={recent.syncedAt} offline={!online} />
    </View>
  );

  return (
    <ScreenContainer>
      <FlatList
        data={recent.data?.items ?? []}
        keyExtractor={r => r.id}
        ListHeaderComponent={listHeader}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={recent.refreshing}
            onRefresh={() => {
              recent.refresh();
              types.refresh();
            }}
            tintColor={tokens.brandPrimary}
          />
        }
        ListEmptyComponent={
          recent.data == null ? (
            recent.status === 'loading' ? (
              <SkeletonList rows={4} leading="none" label="Loading recent reports" />
            ) : (
              <ScreenState kind={recent.status === 'offline' ? 'offline' : recent.status === 'denied' ? 'denied' : 'error'} message={recent.error} onRetry={recent.refresh} />
            )
          ) : (
            <ScreenState kind="empty" message="No reports yet." />
          )
        }
        ListFooterComponent={
          <Text variant="caption" color="muted" style={styles.note}>
            Attendance, leave and workload report types aren’t offered by the Report Center yet.
          </Text>
        }
        renderItem={({item: r}) => (
          <ListRow
            title={r.name}
            subtitle={`${r.format} · ${r.periodLabel ?? r.reportTypeLabel} · ${formatSyncedAt(new Date(r.createdAt).getTime())}`}
            trailing={<StatusTag label={reportStatusLabel(r.status)} semantic={reportStatusSemantic(r.status)} />}
            showChevron
            onPress={() => navigation.navigate('ReportDetail', {reportId: r.id, workspaceId: scope.workspaceId})}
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
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  note: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
});
