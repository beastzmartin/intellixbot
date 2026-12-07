/**
 * Enterprise Automation Center.
 *
 * Lists server-authoritative workspace automation rules with Active / Paused / All
 * tabs, trigger and action summaries, pull-to-refresh, and offline cached viewing.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useState} from 'react';
import {FlatList, Pressable, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {ModuleCoverage} from '../components/ModuleCoverage';
import {RecentRuns} from '../components/RecentRuns';
import {StudioDashboardCard} from '../components/StudioDashboardCard';
import {useAutomationsList} from '../hooks/useAutomations';
import {describeAction, describeTrigger} from '../types';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'AutomationsHome'>;

type FilterTab = 'ACTIVE' | 'PAUSED' | 'ALL';

const FILTER_TABS: ReadonlyArray<{key: FilterTab; label: string}> = [
  {key: 'ACTIVE', label: 'Active'},
  {key: 'PAUSED', label: 'Paused'},
  {key: 'ALL', label: 'All'},
];

export function AutomationsListScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const [tab, setTab] = useState<FilterTab>('ALL');
  const statusParam = tab === 'ALL' ? undefined : tab;

  const {canRead, query, items, isFromCache} = useAutomationsList(scope, statusParam);
  const canManage = useCapability('automations.manage', scope) === 'allowed';

  if (!canRead) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="Your role does not allow viewing workspace automations." />
      </View>
    );
  }

  return (
    <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
      <View style={[styles.header, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
        <View style={styles.titleRow}>
          <Text variant="bodySm" color="secondary" style={styles.flexOne}>
            Manage workspace workflows
          </Text>
          {canManage && (
            <Button
              label="New"
              size="sm"
              icon="plus"
              disabled={isFromCache}
              accessibilityLabel="New automation"
              onPress={() => navigation.navigate('AutomationEdit', {workspaceId: scope.workspaceId})}
            />
          )}
        </View>
        <StudioDashboardCard scope={scope} />
        <View style={styles.tabRow}>
          {FILTER_TABS.map(t => {
            const active = t.key === tab;
            return (
              <Pressable
                key={t.key}
                accessibilityRole="tab"
                accessibilityState={{selected: active}}
                onPress={() => setTab(t.key)}
                style={[
                  styles.tabButton,
                  active && {borderBottomColor: tokens.brandPrimary, borderBottomWidth: 2},
                ]}
              >
                <Text variant="labelSm" color={active ? 'primary' : 'secondary'}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {isFromCache && (
        <View style={[styles.cacheBanner, {backgroundColor: tokens.semanticInfoSurface}]}>
          <Text variant="bodySm">Offline snapshot · Reconnect to toggle or simulate automations.</Text>
        </View>
      )}

      {query.status === 'loading' && items.length === 0 ? (
        <ScreenState kind="loading" />
      ) : query.status === 'error' && items.length === 0 ? (
        <ScreenState kind="error" message={query.error} onRetry={query.refresh} />
      ) : query.status === 'offline' && items.length === 0 ? (
        <ScreenState kind="offline" message={query.error} onRetry={query.refresh} />
      ) : items.length === 0 ? (
        <ScreenState
          kind="empty"
          message={
            tab === 'ACTIVE'
              ? 'No active automations in this workspace.'
              : tab === 'PAUSED'
                ? 'No paused automations in this workspace.'
                : 'No workflow automations configured yet.'
          }
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={item => item.id}
          ListFooterComponent={
            <>
              <RecentRuns scope={scope} />
              <ModuleCoverage scope={scope} />
            </>
          }
          refreshControl={
            <RefreshControl
              refreshing={query.refreshing}
              onRefresh={query.refresh}
              tintColor={tokens.brandPrimary}
            />
          }
          renderItem={({item}) => {
            const triggerLabel =
              item.activeConfig?.trigger != null
                ? describeTrigger(item.activeConfig.trigger.triggerType)
                : 'Configured trigger';
            const actionCount = item.activeConfig?.actions.length ?? 0;
            const firstAction =
              item.activeConfig?.actions[0] != null
                ? describeAction(item.activeConfig.actions[0].actionType)
                : 'No actions';
            const actionSummary =
              actionCount > 1 ? `${firstAction} (+${actionCount - 1})` : firstAction;

            return (
              <Pressable
                onPress={() =>
                  navigation.navigate('AutomationDetail', {
                    automationId: item.id,
                    workspaceId: scope.workspaceId,
                  })
                }
                style={({pressed}) => [
                  styles.card,
                  {
                    backgroundColor: tokens.surface,
                    borderBottomColor: tokens.hairline,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
                accessibilityRole="button"
              >
                <View style={styles.cardTop}>
                  <Text variant="labelMd" style={styles.cardTitle}>
                    {item.name}
                  </Text>
                  <StatusTag
                    label={item.status === 'ACTIVE' ? 'Active' : item.status === 'PAUSED' ? 'Paused' : item.status === 'DRAFT' ? 'Draft' : item.status}
                    semantic={item.status === 'ACTIVE' ? 'success' : item.status === 'PAUSED' ? 'warning' : 'neutral'}
                  />
                </View>

                {item.description != null && item.description !== '' && (
                  <Text variant="bodySm" color="secondary" numberOfLines={2}>
                    {item.description}
                  </Text>
                )}

                <Text variant="bodySm" color="secondary">
                  {triggerLabel} → {actionSummary}
                </Text>

                <Text variant="bodySm" color="muted" style={styles.mono}>
                  v{item.activeVersion} · {item.scopeType ?? 'WORKSPACE'}
                  {item.creator?.displayName != null ? ` · ${item.creator.displayName}` : ''}
                </Text>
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
  header: {borderBottomWidth: hairlineWidth, paddingTop: spacing.sm},
  titleRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.base, paddingBottom: spacing.xs},
  flexOne: {flex: 1},
  tabRow: {flexDirection: 'row', paddingHorizontal: spacing.base},
  tabButton: {paddingVertical: spacing.sm, paddingHorizontal: spacing.md},
  cacheBanner: {paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  card: {
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
    borderBottomWidth: hairlineWidth,
    gap: 4,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  cardTitle: {flex: 1},
  mono: {fontFamily: fontFamilies.monoRegular, fontSize: 12},
});
