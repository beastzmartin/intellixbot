/**
 * Repo unit 15 — the signed-in account's own security history
 * (GET /account/security-events, paged, newest first). Read only.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {FlatList, StyleSheet} from 'react-native';

import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {spacing, useTheme} from '../../../design/theme';
import {loadSecurityEvents, type SecurityEvents} from '../security';

type Row = SecurityEvents['items'][number];

export function SecurityEventsScreen(): React.JSX.Element {
  const tokens = useTheme();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<{kind: 'offline' | 'error'; message: string | null} | null>(null);
  const [loading, setLoading] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const load = useCallback(async (p: number) => {
    setLoading(true);
    const r = await loadSecurityEvents(p);
    if (!mounted.current) {
      return;
    }
    setLoading(false);
    if (!r.ok) {
      setError({kind: r.isNetworkError ? 'offline' : 'error', message: r.isNetworkError ? null : r.problem.detail ?? null});
      return;
    }
    setError(null);
    setPage(p);
    setHasMore(r.data.hasMore);
    setRows(prev => (p === 1 ? r.data.items : [...(prev ?? []), ...r.data.items.filter(i => !(prev ?? []).some(x => x.id === i.id))]));
  }, []);

  useEffect(() => {
    void load(1);
  }, [load]);

  if (rows == null) {
    return error != null ? <ScreenState kind={error.kind} message={error.message} onRetry={() => void load(1)} /> : <ScreenState kind="loading" />;
  }
  if (rows.length === 0) {
    return <ScreenState kind="empty" message="No security events yet." />;
  }
  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      contentInsetAdjustmentBehavior="automatic"
      data={rows}
      keyExtractor={r => r.id}
      renderItem={({item}) => (
        <ListRow
          title={item.label}
          subtitle={[new Date(item.createdAt).toLocaleString(), [item.os, item.browser].filter(Boolean).join(' · '), item.ipAddress].filter(v => v != null && v !== '').join(' · ')}
          meta={item.result != null && item.result !== 'SUCCESS' ? item.result.toLowerCase() : null}
        />
      )}
      ListFooterComponent={hasMore ? <Button label="Show more" variant="ghost" loading={loading} onPress={() => void load(page + 1)} style={styles.more} /> : null}
    />
  );
}

const styles = StyleSheet.create({
  more: {margin: spacing.base},
});
