import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {acknowledgeHrmsDocument, fetchHrmsDocuments, type HrmsDocument} from '../api';

export function HrmsDocumentsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canDocs = useCapability('hrms.documents') === 'allowed';
  const [docs, setDocs] = useState<HrmsDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  if (!canDocs) {
    return <ScreenState kind="denied" message="Employee documents aren’t available for your role." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <View style={styles.pad}>
          <Text variant="bodySm" color="secondary">
            {error}
          </Text>
        </View>
      )}
      <SectionHeader title={`Employee documents (${docs.length})`} />
      {!loading && docs.length === 0 ? (
        <ScreenState kind="empty" message="No employee documents uploaded yet." />
      ) : (
        docs.map(doc => (
          <ListRow
            key={doc.id}
            title={doc.title}
            subtitle={`${doc.employee?.fullName ?? 'Employee'} · ${doc.category} · v${doc.currentVersion}${doc.expiryDate ? ` · Exp ${doc.expiryDate.slice(0, 10)}` : ''}`}
            meta={doc.acknowledgedAt ? 'Ack' : doc.requiresAcknowledgment ? 'Tap to ack' : doc.computedStatus ?? undefined}
            onPress={
              doc.requiresAcknowledgment && !doc.acknowledgedAt
                ? (): void => {
                    void acknowledgeHrmsDocument(scope, doc.id).then(load);
                  }
                : undefined
            }
          />
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  pad: {padding: spacing.md},
});
