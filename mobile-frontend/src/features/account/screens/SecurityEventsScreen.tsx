/**
 * The signed-in account's security history (GET /account/security-events, paged,
 * newest first), grouped by day. Only recorded fields are shown. The contract
 * has no filter parameters, so none are offered.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {RefreshControl, SectionList, StyleSheet, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import {failureText} from '../hooks';
import {eventIcon, groupByDay, METHOD_LABEL} from '../logic';
import {loadSecurityEvents, type SecurityEvents} from '../security';
import {Message, Row, Skeleton} from '../ui';

type Item = SecurityEvents['items'][number];

export function eventDetail(item: Item): string {
  const method = typeof item.metadata?.method === 'string' ? METHOD_LABEL[item.metadata.method] : null;
  const device = [item.os, item.browser].filter(v => v != null && v !== '' && !/^unknown/i.test(v)).join(' · ');
  return [new Date(item.createdAt).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'}), method, device, item.ipAddress != null && item.ipAddress !== '' ? `IP ${item.ipAddress}` : null]
    .filter(Boolean)
    .join(' · ');
}

export function SecurityEventsScreen(): React.JSX.Element {
  const tokens = useTheme();
  const [rows, setRows] = useState<Item[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<{kind: 'offline' | 'error'; message: string} | null>(null);
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  useEffect(() => () => void (sequence.current += 1), []);

  const load = useCallback(async (p: number) => {
    const mine = ++sequence.current;
    setLoading(true);
    const r = await loadSecurityEvents(p);
    if (mine !== sequence.current) {
      return;
    }
    setLoading(false);
    if (!r.ok) {
      setError({kind: r.isNetworkError ? 'offline' : 'error', message: failureText(r)});
      return;
    }
    setError(null);
    setPage(p);
    setHasMore(r.data.hasMore);
    // Offset paging can repeat a row when new events arrive, so ids are de-duplicated.
    setRows(prev => (p === 1 ? r.data.items : [...(prev ?? []), ...r.data.items.filter(i => !(prev ?? []).some(x => x.id === i.id))]));
  }, []);

  useEffect(() => {
    void load(1);
  }, [load]);

  if (rows == null) {
    return error != null ? <ScreenState kind={error.kind} message={error.message} onRetry={() => void load(1)} /> : <Skeleton rows={6} />;
  }
  if (rows.length === 0) {
    return <ScreenState kind="empty" message="No security events yet." />;
  }
  return (
    <SectionList
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      sections={groupByDay(rows)}
      keyExtractor={r => r.id}
      stickySectionHeadersEnabled={false}
      refreshControl={<RefreshControl refreshing={loading && page === 1} onRefresh={() => void load(1)} />}
      renderSectionHeader={({section}) => (
        <Text variant="labelSm" color="secondary" accessibilityRole="header" style={styles.day}>
          {section.title}
        </Text>
      )}
      renderItem={({item}) => (
        <View style={{backgroundColor: tokens.surface, borderBottomWidth: hairlineWidth, borderBottomColor: tokens.hairline}}>
          <Row icon={eventIcon(item.type)} label={item.label} detail={eventDetail(item)} status={item.result === 'FAILURE' ? {tone: 'warning', label: 'Failed'} : null} />
        </View>
      )}
      ListFooterComponent={
        <View style={styles.footer}>
          <Message tone="danger" text={error?.message ?? null} />
          {hasMore && <Button label="Show more" variant="ghost" loading={loading} disabled={loading} onPress={() => void load(page + 1)} />}
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  content: {width: '100%', maxWidth: 640, alignSelf: 'center', paddingBottom: spacing['3xl']},
  day: {paddingHorizontal: spacing.base, paddingTop: spacing.lg, paddingBottom: spacing.sm},
  footer: {padding: spacing.base, gap: spacing.sm},
});
