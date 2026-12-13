import React, {useCallback, useEffect, useState} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenContainer} from '../../../design/components/Screen';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {acknowledgeHrmsDocument, fetchHrmsDocuments, type HrmsDocument} from '../api';

export function HrmsDocumentsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canDocs = useCapability('hrms.documents') === 'allowed';
  const [docs, setDocs] = useState<HrmsDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedDoc, setSelectedDoc] = useState<HrmsDocument | null>(null);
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
    const res = await fetchHrmsDocuments(scope);
    if (res?.ok) {
      setDocs(res.data);
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    if (canDocs) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canDocs, load]);

  const handleAcknowledge = async (): Promise<void> => {
    if (selectedDoc == null || busyId != null) {
      return;
    }
    setBusyId(selectedDoc.id);
    try {
      const res = await acknowledgeHrmsDocument(scope, selectedDoc.id);
      if (res.result.ok) {
        setToastMessage(`Acknowledged ${selectedDoc.title}.`);
        setSelectedDoc(null);
        await load();
      } else {
        setError(res.result.problem.detail ?? res.result.problem.title);
      }
    } finally {
      setBusyId(null);
    }
  };

  if (!canDocs) {
    return (
      <ScreenContainer>
        <ScreenState kind="denied" message="Employee documents aren’t available for your role." />
      </ScreenContainer>
    );
  }

  const listHeader = (
    <View>
      {error != null && (
        <View style={styles.pad}>
          <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
            {error}
          </Text>
        </View>
      )}
      <SectionHeader title={`Employee documents (${docs.length})`} />
    </View>
  );

  return (
    <ScreenContainer>
      <FlatList
        data={loading && docs.length === 0 ? [] : docs}
        keyExtractor={doc => doc.id}
        ListHeaderComponent={listHeader}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.brandPrimary} />}
        ListEmptyComponent={
          loading ? (
            <View style={styles.pad}>
              <SkeletonList rows={4} />
            </View>
          ) : (
            <ScreenState kind="empty" message="No employee documents uploaded yet." />
          )
        }
        renderItem={({item: doc}) => {
          const pendingAck = doc.requiresAcknowledgment && !doc.acknowledgedAt;
          return (
            <ListRow
              icon="list"
              title={doc.title}
              subtitle={`${doc.employee?.fullName ?? 'Employee'} · ${doc.category} · v${doc.currentVersion}${doc.expiryDate ? ` · Exp ${doc.expiryDate.slice(0, 10)}` : ''}`}
              trailing={
                <StatusTag
                  label={doc.acknowledgedAt ? 'Acknowledged' : pendingAck ? 'Needs review' : doc.computedStatus ?? 'On file'}
                  semantic={doc.acknowledgedAt ? 'success' : pendingAck ? 'warning' : 'neutral'}
                />
              }
              showChevron
              accessibilityHint={pendingAck ? 'Opens preview sheet to review and acknowledge document' : 'Opens document details'}
              onPress={() => setSelectedDoc(doc)}
            />
          );
        }}
      />

      {selectedDoc != null && (
        <Sheet
          title={selectedDoc.title}
          subtitle={`${selectedDoc.category} · Version ${selectedDoc.currentVersion}`}
          onClose={() => setSelectedDoc(null)}
          footer={
            selectedDoc.requiresAcknowledgment && !selectedDoc.acknowledgedAt ? (
              <Button
                label="Acknowledge document"
                icon="check-circle"
                size="lg"
                loading={busyId === selectedDoc.id}
                disabled={busyId != null}
                accessibilityLabel={`Confirm acknowledgment of ${selectedDoc.title}`}
                onPress={() => void handleAcknowledge()}
              />
            ) : (
              <Button label="Close" variant="secondary" onPress={() => setSelectedDoc(null)} />
            )
          }
        >
          <View style={styles.sheetBody}>
            <StatusTag
              label={
                selectedDoc.acknowledgedAt
                  ? 'Acknowledged'
                  : selectedDoc.requiresAcknowledgment
                    ? 'Acknowledgment required'
                    : selectedDoc.computedStatus ?? 'On file'
              }
              semantic={
                selectedDoc.acknowledgedAt ? 'success' : selectedDoc.requiresAcknowledgment ? 'warning' : 'neutral'
              }
            />
            <ListRow title="Employee" meta={selectedDoc.employee?.fullName ?? '—'} />
            <ListRow title="Category" meta={selectedDoc.category} />
            <ListRow title="Version" meta={`v${selectedDoc.currentVersion}`} />
            {selectedDoc.expiryDate != null && (
              <ListRow title="Expiry date" meta={selectedDoc.expiryDate.slice(0, 10)} />
            )}
            {selectedDoc.acknowledgedAt != null && (
              <ListRow title="Acknowledged on" meta={selectedDoc.acknowledgedAt.slice(0, 10)} />
            )}
            {selectedDoc.requiresAcknowledgment && !selectedDoc.acknowledgedAt && (
              <Text variant="bodySm" color="secondary">
                Confirming acknowledgment records a timestamped legal audit entry on your employee file.
              </Text>
            )}
          </View>
        </Sheet>
      )}

      {toastMessage != null && (
        <Toast message={toastMessage} actionLabel="Dismiss" onAction={() => setToastMessage(null)} />
      )}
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
  pad: {padding: spacing.base},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
});
