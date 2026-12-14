import React, {useCallback, useEffect, useRef, useState} from 'react';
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
import {acknowledgeHrmsPolicy, fetchHrmsPolicies, fetchHrmsPolicy, type HrmsPolicy} from '../api';

export function HrmsPoliciesScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.policies') === 'allowed';
  const [policies, setPolicies] = useState<HrmsPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const openIdRef = useRef<string | null>(null);
  openIdRef.current = openId;
  const [selectedPolicy, setSelectedPolicy] = useState<HrmsPolicy | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [readToEnd, setReadToEnd] = useState(false);
  const viewportHeight = useRef(0);
  const contentHeight = useRef(0);
  // Short enough to be completely visible without scrolling
  const checkFits = (): void => {
    if (viewportHeight.current > 0 && contentHeight.current > 0 && contentHeight.current <= viewportHeight.current + END_TOLERANCE) {
      setReadToEnd(true);
    }
  };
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

  // The list is only an index. The text is loaded for the version that was opened, and only that text can be acknowledged.
  const openPolicy = useCallback(
    async (policyId: string): Promise<void> => {
      setOpenId(policyId);
      setSelectedPolicy(null);
      setReadToEnd(false);
      setOpenError(null);
      const res = await fetchHrmsPolicy(scope, policyId);
      if (openIdRef.current !== policyId) {
        return;
      }
      if (res?.ok) {
        setSelectedPolicy(res.data);
      } else {
        setOpenError(res != null && !res.ok ? res.problem.detail ?? res.problem.title : 'The policy could not be loaded.');
      }
    },
    [scope],
  );
  const closePolicy = (): void => {
    setOpenId(null);
    setSelectedPolicy(null);
    setOpenError(null);
  };

  const handleAcknowledge = async (): Promise<void> => {
    if (selectedPolicy?.contentHash == null || !readToEnd || busyId != null) {
      return;
    }
    setBusyId(selectedPolicy.id);
    try {
      const res = await acknowledgeHrmsPolicy(scope, selectedPolicy.id, {
        version: selectedPolicy.version,
        contentHash: selectedPolicy.contentHash,
      });
      if (res.result.ok) {
        setToastMessage(`Acknowledged ${selectedPolicy.title}.`);
        closePolicy();
        await load();
      } else {
        setOpenError(res.result.problem.detail ?? res.result.problem.title);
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
                accessibilityHint={needsAck ? 'Opens the full policy to read and acknowledge' : 'Opens the full policy'}
                onPress={() => void openPolicy(pol.id)}
              />
            );
          })
        )}
      </ScrollView>

      {openId != null && (
        <Sheet
          title={selectedPolicy?.title ?? 'Policy'}
          subtitle={
            selectedPolicy != null
              ? `Version ${selectedPolicy.version} · Effective ${selectedPolicy.effectiveFrom.slice(0, 10)}`
              : undefined
          }
          maxHeight="90%"
          onClose={closePolicy}
          footer={
            selectedPolicy?.canAcknowledge ? (
              <Button
                label={readToEnd ? 'I have read and acknowledge' : 'Scroll to the end to acknowledge'}
                icon="check-circle"
                size="lg"
                loading={busyId === selectedPolicy.id}
                disabled={!readToEnd || busyId != null}
                accessibilityLabel={`Acknowledge version ${selectedPolicy.version} of ${selectedPolicy.title}`}
                onPress={() => void handleAcknowledge()}
              />
            ) : (
              <Button label="Close" variant="secondary" onPress={closePolicy} />
            )
          }
        >
          {openError != null && (
            <View style={styles.sheetBody}>
              <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
                {openError}
              </Text>
              {selectedPolicy == null && <Button label="Try again" variant="secondary" onPress={() => void openPolicy(openId)} />}
            </View>
          )}
          {selectedPolicy == null ? (
            openError == null && (
              <View style={styles.pad}>
                <SkeletonList rows={4} />
              </View>
            )
          ) : (
            <ScrollView
              nestedScrollEnabled
              style={styles.reader}
              contentContainerStyle={styles.sheetBody}
              scrollEventThrottle={64}
              onLayout={e => {
                viewportHeight.current = e.nativeEvent.layout.height;
                checkFits();
              }}
              onContentSizeChange={(_w, h) => {
                contentHeight.current = h;
                checkFits();
              }}
              onScroll={e => {
                const {contentOffset, contentSize, layoutMeasurement} = e.nativeEvent;
                if (contentOffset.y + layoutMeasurement.height >= contentSize.height - END_TOLERANCE) {
                  setReadToEnd(true);
                }
              }}
            >
              <StatusTag
                label={
                  selectedPolicy.acknowledgedByMe
                    ? `Acknowledged ${selectedPolicy.myAcknowledgedAt?.slice(0, 10) ?? ''}`.trim()
                    : selectedPolicy.canAcknowledge
                      ? 'Acknowledgment required'
                      : 'For information'
                }
                semantic={selectedPolicy.acknowledgedByMe ? 'success' : selectedPolicy.canAcknowledge ? 'warning' : 'info'}
              />
              {selectedPolicy.summary ? (
                <Text variant="bodySm" color="secondary">
                  {selectedPolicy.summary}
                </Text>
              ) : null}
              {selectedPolicy.hasContent === false ? (
                <Text variant="bodySm" color="danger">
                  This policy has no text yet, so it cannot be acknowledged. Ask HR to publish it again.
                </Text>
              ) : (
                <Text variant="bodySm" selectable>
                  {selectedPolicy.content}
                </Text>
              )}
            </ScrollView>
          )}
        </Sheet>
      )}

      {toastMessage != null && (
        <Toast message={toastMessage} actionLabel="Dismiss" onAction={() => setToastMessage(null)} />
      )}
    </View>
  );
}

/** Rounding differences between devices when deciding that the end is on screen. */
const END_TOLERANCE = 24;

const styles = StyleSheet.create({
  flex: {flex: 1},
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  pad: {padding: spacing.base},
  reader: {maxHeight: 460},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
});
