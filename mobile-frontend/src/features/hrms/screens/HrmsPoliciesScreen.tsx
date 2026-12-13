import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {acknowledgeHrmsPolicy, fetchHrmsPolicies, type HrmsPolicy} from '../api';

export function HrmsPoliciesScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.policies') === 'allowed';
  const [policies, setPolicies] = useState<HrmsPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedPolicy, setSelectedPolicy] = useState<HrmsPolicy | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const res = await fetchHrmsPolicies(scope);
    if (res?.ok) {
      setPolicies(res.data);
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const handleAcknowledge = async (): Promise<void> => {
    if (selectedPolicy == null || busyId != null) {
      return;
    }
    setBusyId(selectedPolicy.id);
    try {
      const res = await acknowledgeHrmsPolicy(scope, selectedPolicy.id);
      if (res.result.ok) {
        setToastMessage(`Acknowledged ${selectedPolicy.title}.`);
        setSelectedPolicy(null);
        await load();
      } else {
        setError(res.result.problem.detail ?? res.result.problem.title);
      }
    } finally {
      setBusyId(null);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="Workforce policies aren’t available for your role." />;
  }

  return (
    <View style={styles.flex}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.textMuted} />}
      >
        {error != null && (
          <Panel title="Policies error">
            <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
              {error}
            </Text>
          </Panel>
        )}

        <SectionHeader title={`Active policies (${policies.length})`} />
        {loading && policies.length === 0 ? (
          <View style={styles.pad}>
            <SkeletonList rows={4} />
          </View>
        ) : policies.length === 0 && !loading ? (
          <ScreenState kind="empty" message="No workforce policies published yet." />
        ) : (
          policies.map(pol => {
            const needsAck = pol.requiresAcknowledgment && pol.appliesToMe && !pol.acknowledgedByMe;
            return (
              <ListRow
                key={pol.id}
                icon="shield"
                title={`${pol.title} (v${pol.version})`}
                subtitle={`${pol.category} · ${pol.scopeType} · Effective ${pol.effectiveFrom.slice(0, 10)}`}
                meta={pol.acknowledgedByMe ? 'Acknowledged' : needsAck ? 'Needs review' : undefined}
                showChevron
                accessibilityHint={needsAck ? 'Opens policy preview to review and acknowledge' : 'Opens policy summary'}
                onPress={() => setSelectedPolicy(pol)}
              />
            );
          })
        )}
      </ScrollView>

      {selectedPolicy != null && (
        <Sheet
          title={selectedPolicy.title}
          subtitle={`Version ${selectedPolicy.version} · Effective ${selectedPolicy.effectiveFrom.slice(0, 10)}`}
          onClose={() => setSelectedPolicy(null)}
          footer={
            selectedPolicy.requiresAcknowledgment && selectedPolicy.appliesToMe && !selectedPolicy.acknowledgedByMe ? (
              <Button
                label="I have read and acknowledge"
                icon="check-circle"
                size="lg"
                loading={busyId === selectedPolicy.id}
                disabled={busyId != null}
                accessibilityLabel={`Acknowledge policy ${selectedPolicy.title}`}
                onPress={() => void handleAcknowledge()}
              />
            ) : (
              <Button label="Close" variant="secondary" onPress={() => setSelectedPolicy(null)} />
            )
          }
        >
          <View style={styles.sheetBody}>
            <StatusTag
              label={
                selectedPolicy.acknowledgedByMe
                  ? 'Acknowledged'
                  : selectedPolicy.requiresAcknowledgment && selectedPolicy.appliesToMe
                    ? 'Acknowledgment required'
                    : 'Informational'
              }
              semantic={
                selectedPolicy.acknowledgedByMe
                  ? 'success'
                  : selectedPolicy.requiresAcknowledgment && selectedPolicy.appliesToMe
                    ? 'warning'
                    : 'info'
              }
            />
            <ListRow title="Category" meta={selectedPolicy.category} />
            <ListRow title="Scope" meta={selectedPolicy.scopeType} />
            <ListRow title="Effective date" meta={selectedPolicy.effectiveFrom.slice(0, 10)} />
            {selectedPolicy.requiresAcknowledgment && selectedPolicy.appliesToMe && !selectedPolicy.acknowledgedByMe && (
              <Text variant="bodySm" color="secondary">
                Acknowledging confirms you accept this workspace policy version under company compliance rules.
              </Text>
            )}
          </View>
        </Sheet>
      )}

      {toastMessage != null && (
        <Toast message={toastMessage} actionLabel="Dismiss" onAction={() => setToastMessage(null)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  pad: {padding: spacing.base},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
});
