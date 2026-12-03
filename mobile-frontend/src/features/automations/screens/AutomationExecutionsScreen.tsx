/**
 * Automation Execution History Screen.
 *
 * Displays verified execution records, status filters, expandable action step
 * outcomes, and safe diagnostics (no credentials or unredacted secrets).
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useMemo, useState} from 'react';
import {FlatList, Pressable, RefreshControl, StyleSheet, View} from 'react-native';

import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag, type StatusSemantic} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {useAutomationExecutions} from '../hooks/useAutomations';
import {describeAction} from '../types';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'AutomationExecutions'>;

const STATUS_FILTERS: ReadonlyArray<{key: string; label: string}> = [
  {key: 'ALL', label: 'All'},
  {key: 'SUCCEEDED', label: 'Succeeded'},
  {key: 'FAILED', label: 'Failed'},
  {key: 'SKIPPED', label: 'Skipped'},
];

function statusSemantic(status: string): StatusSemantic {
  switch (status) {
    case 'SUCCEEDED':
      return 'success';
    case 'FAILED':
      return 'danger';
    case 'PARTIALLY_SUCCEEDED':
    case 'SKIPPED':
      return 'warning';
    default:
      return 'neutral';
  }
}

export function AutomationExecutionsScreen({route}: Props): React.JSX.Element {
  const {automationId} = route.params;
  const scope = useScope();
  const tokens = useTheme();
  const {canRead, query, executions, isFromCache} = useAutomationExecutions(scope, automationId);
  const [filter, setFilter] = useState('ALL');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filtered = useMemo(
    () => (filter === 'ALL' ? executions : executions.filter(e => e.status === filter)),
    [executions, filter],
  );

  if (!canRead) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="You do not have permission to view execution history." />
      </View>
    );
  }

  return (
    <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
      <View style={[styles.filterBar, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
        {STATUS_FILTERS.map(opt => {
          const active = opt.key === filter;
          return (
            <Pressable
              key={opt.key}
              onPress={() => setFilter(opt.key)}
              style={[
                styles.chip,
                {
                  borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                  backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                },
              ]}
            >
              <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {isFromCache && (
        <View style={[styles.cacheBanner, {backgroundColor: tokens.semanticInfoSurface}]}>
          <Text variant="bodySm">Offline snapshot · Showing last synced execution logs.</Text>
        </View>
      )}

      {query.status === 'loading' && executions.length === 0 ? (
        <ScreenState kind="loading" />
      ) : query.status === 'error' && executions.length === 0 ? (
        <ScreenState kind="error" message={query.error} onRetry={query.refresh} />
      ) : filtered.length === 0 ? (
        <ScreenState kind="empty" message="No automation executions recorded for this filter." />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={item => item.id}
          refreshControl={
            <RefreshControl
              refreshing={query.refreshing}
              onRefresh={query.refresh}
              tintColor={tokens.brandPrimary}
            />
          }
          renderItem={({item}) => {
            const expanded = expandedId === item.id;
            return (
              <Pressable
                onPress={() => setExpandedId(prev => (prev === item.id ? null : item.id))}
                style={[styles.row, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}
              >
                <View style={styles.rowTop}>
                  <Text variant="labelMd" style={styles.flexOne}>
                    {item.triggerEvent}
                  </Text>
                  <StatusTag label={item.status} semantic={statusSemantic(item.status)} />
                </View>

                <Text variant="bodySm" color="muted" style={styles.mono}>
                  ID: {item.id.slice(0, 8)} ·{' '}
                  {new Date(item.startedAt ?? item.createdAt).toLocaleString()}
                  {item.durationMs != null ? ` · ${item.durationMs}ms` : ''}
                </Text>

                {item.failureCode != null && item.failureCode !== '' && (
                  <Text variant="bodySm" color="danger">
                    Failure: {item.failureCode}
                  </Text>
                )}

                {expanded && (
                  <View style={[styles.stepsBox, {borderColor: tokens.borderSubtle, backgroundColor: tokens.canvas}]}>
                    {item.actions.length === 0 ? (
                      <Text variant="bodySm" color="muted">
                        No action steps recorded.
                      </Text>
                    ) : (
                      item.actions.map(step => (
                        <View key={step.id} style={styles.stepItem}>
                          <View style={styles.stepTop}>
                            <Text variant="labelSm">
                              {step.actionIndex + 1}. {describeAction(step.actionType)}
                            </Text>
                            <StatusTag label={step.status} semantic={statusSemantic(step.status)} />
                          </View>
                          {step.failureCode != null && step.failureCode !== '' && (
                            <Text variant="bodySm" color="danger">
                              {step.failureCode}
                            </Text>
                          )}
                        </View>
                      ))
                    )}
                    <Text variant="bodySm" color="muted">
                      Manual execution retries are not provided by the backend automation engine.
                    </Text>
                  </View>
                )}
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  filterBar: {
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderBottomWidth: hairlineWidth,
  },
  chip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
  },
  cacheBanner: {paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  row: {
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
    borderBottomWidth: hairlineWidth,
    gap: 4,
  },
  rowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  flexOne: {flex: 1},
  mono: {fontFamily: fontFamilies.monoRegular, fontSize: 11},
  stepsBox: {
    marginTop: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.sm,
    borderWidth: hairlineWidth,
    gap: spacing.sm,
  },
  stepItem: {gap: 2},
  stepTop: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
});
