/**
 * Automation Detail Screen.
 *
 * Renders server-defined workflow logic (triggers, conditions, actions),
 * execution statistics, and authorized online-only Activate/Pause/Archive
 * controls with confirmation for high-impact changes.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {Alert, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {activateAutomation, archiveAutomation, pauseAutomation} from '../api/automationsApi';
import {StudioWorkflowOutline} from '../components/StudioWorkflowOutline';
import {WorkflowNodeGraph} from '../components/WorkflowNodeGraph';
import {useAutomationDetail} from '../hooks/useAutomations';
import {basicEditBlockers} from '../types/studioDefinition';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'AutomationDetail'>;

export function AutomationDetailScreen({route, navigation}: Props): React.JSX.Element {
  const {automationId, workspaceId} = route.params;
  const scope = useScope();
  const tokens = useTheme();
  const canManage = useCapability('automations.manage', scope) === 'allowed';
  const {canRead, query, detail, definitionView, refreshAll, isFromCache} = useAutomationDetail(scope, automationId);
  const [mutating, setMutating] = useState(false);

  useEffect(() => {
    if (workspaceId !== scope.workspaceId) {
      navigation.goBack();
    }
  }, [workspaceId, scope.workspaceId, navigation]);

  const handleToggleStatus = useCallback(() => {
    if (detail == null || mutating || isFromCache) {
      return;
    }
    const willActivate = detail.status !== 'ACTIVE';
    const title = willActivate ? 'Activate automation?' : 'Pause automation?';
    const message = willActivate
      ? 'This rule will run automatically on matching workspace events.'
      : 'Pausing stops this workflow from firing until reactivated. Business-critical processes depending on it will halt.';

    Alert.alert(title, message, [
      {text: 'Cancel', style: 'cancel'},
      {
        text: willActivate ? 'Activate' : 'Pause',
        style: willActivate ? 'default' : 'destructive',
        onPress: () => {
          setMutating(true);
          const op = willActivate
            ? activateAutomation(scope, detail.id)
            : pauseAutomation(scope, detail.id);
          void op.then(res => {
            setMutating(false);
            if (!res.stillCurrent) {
              return;
            }
            if (res.result.ok) {
              invalidateScoped(['automations'], scope);
              refreshAll();
            } else {
              Alert.alert('Status change failed', res.result.problem.detail ?? 'Please verify plan entitlements and permissions.');
            }
          });
        },
      },
    ]);
  }, [detail, mutating, isFromCache, scope, refreshAll]);

  const handleArchive = useCallback(() => {
    if (detail == null || mutating || isFromCache) {
      return;
    }
    Alert.alert('Archive automation?', 'Archived rules cannot be triggered again.', [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Archive',
        style: 'destructive',
        onPress: () => {
          setMutating(true);
          void archiveAutomation(scope, detail.id).then(res => {
            setMutating(false);
            if (!res.stillCurrent) {
              return;
            }
            if (res.result.ok) {
              invalidateScoped(['automations'], scope);
              navigation.goBack();
            } else {
              Alert.alert('Archive failed', res.result.problem.detail ?? 'Could not archive rule.');
            }
          });
        },
      },
    ]);
  }, [detail, mutating, isFromCache, scope, navigation]);

  if (!canRead) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="You do not have permission to view this automation." />
      </View>
    );
  }

  if (query.status === 'loading' && detail == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="loading" />
      </View>
    );
  }

  if (detail == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState
          kind={query.status === 'offline' ? 'offline' : 'error'}
          message={query.error}
          onRetry={refreshAll}
        />
      </View>
    );
  }

  const studioDefinition =
    definitionView?.published?.definition ?? definitionView?.draft?.definition ?? null;
  const isStudioEngine =
    definitionView?.engine === 'STUDIO_V1' ||
    detail.activeVersionConfig?.trigger.triggerType === 'STUDIO_V1_ONLY';
  const hasUnpublishedDraft = definitionView?.draft?.definition != null;
  const preferStudioOutline =
    studioDefinition != null &&
    (isStudioEngine || basicEditBlockers(studioDefinition).length > 0);

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={query.refreshing}
          onRefresh={refreshAll}
          tintColor={tokens.brandPrimary}
        />
      }
    >
      {isFromCache && (
        <View style={[styles.banner, {backgroundColor: tokens.semanticInfoSurface}]}>
          <Text variant="bodySm">Offline snapshot · Activation, pausing, and simulation require connectivity.</Text>
        </View>
      )}

      <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
        <View style={styles.titleRow}>
          <Text variant="headingMd" style={styles.flexOne}>
            {detail.name}
          </Text>
          <StatusTag
            label={detail.status}
            semantic={detail.status === 'ACTIVE' ? 'success' : detail.status === 'PAUSED' ? 'warning' : 'neutral'}
          />
        </View>

        {detail.description != null && detail.description !== '' && (
          <Text variant="bodyMd" color="secondary">
            {detail.description}
          </Text>
        )}

        <Text variant="bodySm" color="muted" style={styles.mono}>
          Version {detail.activeVersion} · Scope: {detail.scopeType ?? 'WORKSPACE'} · Policy:{' '}
          {detail.executionPolicy ?? 'STOP_ON_FAILURE'}
        </Text>

        {detail.stats != null && (
          <View style={styles.statsRow}>
            <Text variant="labelSm" color="secondary" style={styles.mono}>
              Runs: {detail.stats.totalRuns}
            </Text>
            <Text variant="labelSm" color="success" style={styles.mono}>
              Succeeded: {detail.stats.successCount}
            </Text>
            {detail.stats.lastStatus != null && (
              <Text variant="labelSm" color="muted" style={styles.mono}>
                Last: {detail.stats.lastStatus}
              </Text>
            )}
          </View>
        )}
      </View>

      <View style={styles.actionsRow}>
        {canManage && (
          <Button
            label={detail.status === 'ACTIVE' ? 'Pause rule' : 'Activate rule'}
            variant={detail.status === 'ACTIVE' ? 'secondary' : 'primary'}
            loading={mutating}
            disabled={isFromCache}
            style={styles.flexOne}
            onPress={handleToggleStatus}
          />
        )}
        <Button
          label="Simulate"
          variant="secondary"
          disabled={isFromCache || detail.activeVersionConfig == null || isStudioEngine}
          style={styles.flexOne}
          onPress={() =>
            navigation.navigate('AutomationSimulate', {
              automationId: detail.id,
              workspaceId: scope.workspaceId,
            })
          }
        />
      </View>

      <View style={styles.actionsRow}>
        <Button
          label="Execution history"
          variant="secondary"
          style={styles.flexOne}
          onPress={() =>
            navigation.navigate('AutomationExecutions', {
              automationId: detail.id,
              workspaceId: scope.workspaceId,
            })
          }
        />
        {canManage && isStudioEngine && (
          <Button
            label="Edit"
            variant="secondary"
            disabled={isFromCache}
            style={styles.flexOne}
            onPress={() =>
              navigation.navigate('AutomationEdit', {automationId: detail.id, workspaceId: scope.workspaceId})
            }
          />
        )}
        {canManage && (
          <Button
            label="Archive"
            variant="ghost"
            disabled={isFromCache || mutating}
            onPress={handleArchive}
          />
        )}
      </View>

      <Text variant="labelSm" color="secondary">
        Workflow logic
      </Text>
      {preferStudioOutline && studioDefinition != null ? (
        <StudioWorkflowOutline
          definition={studioDefinition}
          engine={definitionView?.engine}
          hasDraft={hasUnpublishedDraft}
        />
      ) : detail.activeVersionConfig != null && !isStudioEngine ? (
        <WorkflowNodeGraph
          trigger={detail.activeVersionConfig.trigger}
          conditions={detail.activeVersionConfig.conditions}
          actions={detail.activeVersionConfig.actions}
        />
      ) : studioDefinition != null ? (
        <StudioWorkflowOutline
          definition={studioDefinition}
          engine={definitionView?.engine}
          hasDraft={hasUnpublishedDraft}
        />
      ) : (
        <ScreenState kind="empty" message="No active rule configuration found." />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl']},
  banner: {padding: spacing.md, borderRadius: radius.md},
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.xs,
  },
  titleRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm},
  flexOne: {flex: 1},
  mono: {fontFamily: fontFamilies.monoRegular, fontSize: 12},
  statsRow: {flexDirection: 'row', gap: spacing.md, marginTop: spacing.xs},
  actionsRow: {flexDirection: 'row', gap: spacing.sm},
});
