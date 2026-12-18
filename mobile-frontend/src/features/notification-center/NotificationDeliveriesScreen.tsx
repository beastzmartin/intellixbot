/**
 * Notification Delivery Center — Mobile Part 14 (B21/B22).
 *
 * GET workspaces/{id}/notifications/deliveries with server-side filters and pagination (needs
 * notifications.logs.view); the detail sheet reads deliveries/{id}, whose `actions` say what this person may
 * do. Retry is offered only for FAILED/EXPIRED (server re-checks notifications.retry and status); an unknown
 * provider outcome needs a decision instead, because the message may have gone out. Addresses and bodies
 * never reach the app; costs appear only when the server includes them (billing rights).
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../api/scoped';
import {ConfirmActionSheet} from '../../design/components/ActionMenuSheet';
import {Button} from '../../design/components/Button';
import {Chip} from '../../design/components/Chip';
import {ListGroup, ListRow} from '../../design/components/ListRow';
import {ScreenState} from '../../design/components/ScreenState';
import {SearchField} from '../../design/components/SearchField';
import {Sheet} from '../../design/components/Sheet';
import {SkeletonList} from '../../design/components/Skeleton';
import {StatusTag} from '../../design/components/StatusTag';
import {Text} from '../../design/components/Text';
import {sizes, spacing, useTheme} from '../../design/theme';
import type {MoreStackParamList} from '../../navigation/types';
import {useScope} from '../workspaces';

import {loadDeliveries, loadDeliveryDetail, resolveUnknownDelivery, retryDelivery} from './api';
import {
  channelLabel,
  DELIVERY_CHANNEL_FILTERS,
  DELIVERY_MODULE_FILTERS,
  DELIVERY_STATUS_FILTERS,
  deliveryErrorLabel,
  deliveryStatusView,
  eventLabel,
  formatMoney,
  pageSummary,
} from './logic';
import type {DeliveryListRow} from './schemas';

type Props = NativeStackScreenProps<MoreStackParamList, 'NotificationDeliveries'>;

const PAGE_SIZE = 25;
const when = (iso?: string | null): string => (iso ? new Date(iso).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'}) : '—');

export function NotificationDeliveriesScreen({route}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('notifications.logs') === 'allowed';
  const [status, setStatus] = useState<string | null>(route.params?.status ?? null);
  const [channel, setChannel] = useState<string | null>(null);
  const [eventPrefix, setEventPrefix] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<DeliveryListRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 300);
    return () => clearTimeout(t);
  }, [searchText]);

  // Any filter change starts again from page 1.
  useEffect(() => {
    setPage(1);
    setRows([]);
  }, [status, channel, eventPrefix, search, scope]);

  const list = useScopedQuery({
    scope,
    key: ['ncc', 'deliveries', status ?? '', channel ?? '', eventPrefix ?? '', search, String(page)],
    enabled: canView,
    load: useCallback(
      (s: AbortSignal) => loadDeliveries(scope, {status, channel, eventPrefix, search, page, pageSize: PAGE_SIZE}, s),
      [scope, status, channel, eventPrefix, search, page],
    ),
  });

  useEffect(() => {
    if (list.data == null) {
      return;
    }
    const incoming = list.data.items;
    setRows(prev => (page === 1 ? [...incoming] : [...prev, ...incoming.filter(i => !prev.some(p => p.id === i.id))]));
  }, [list.data, page]);

  if (!canView) {
    return <ScreenState kind="denied" message="Delivery logs need the “View notification delivery logs” permission." />;
  }

  const total = list.data?.total ?? 0;
  const refresh = (): void => {
    setPage(1);
    invalidateScoped(['ncc', 'deliveries'], scope);
    list.refresh();
  };

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={refresh} />}
      keyboardShouldPersistTaps="handled"
    >
      <SearchField value={searchText} onChangeText={setSearchText} placeholder="Search recipient, event or reference" accessibilityLabel="Search deliveries" />
      <FilterRow label="Status" options={DELIVERY_STATUS_FILTERS} value={status} onChange={setStatus} />
      <FilterRow label="Channel" options={DELIVERY_CHANNEL_FILTERS} value={channel} onChange={setChannel} />
      <FilterRow label="Module" options={DELIVERY_MODULE_FILTERS} value={eventPrefix} onChange={setEventPrefix} />

      {rows.length === 0 ? (
        list.status === 'loading' || (list.data == null && list.status !== 'error' && list.status !== 'denied' && list.status !== 'offline') ? (
          <SkeletonList rows={6} label="Loading deliveries" />
        ) : list.data == null ? (
          <ScreenState kind={list.status === 'denied' || list.status === 'offline' ? list.status : 'error'} message={list.error} onRetry={list.refresh} />
        ) : (
          <ScreenState kind={search !== '' || status != null || channel != null || eventPrefix != null ? 'empty-search' : 'empty'} message="No deliveries match." />
        )
      ) : (
        <>
          <Text variant="caption" color="secondary" accessibilityLiveRegion="polite">
            {pageSummary(rows.length, total)}
          </Text>
          <ListGroup>
            {rows.map(r => {
              const s = deliveryStatusView(r.status);
              return (
                <ListRow
                  key={r.id}
                  title={eventLabel(r.eventKey)}
                  subtitle={`${channelLabel(r.channel)} · ${r.recipientMasked ?? 'recipient hidden'} · ${when(r.createdAt)}${r.errorCode ? ` · ${deliveryErrorLabel(r.errorCode)}` : ''}`}
                  meta={s.label}
                  showChevron
                  onPress={() => setSelected(r.id)}
                  testID={`delivery-${r.id}`}
                />
              );
            })}
          </ListGroup>
          {rows.length < total && (
            <Button label="Load more" variant="secondary" loading={list.status === 'loading'} onPress={() => setPage(p => p + 1)} />
          )}
        </>
      )}
      <Text variant="caption" color="muted">
        “Sent” means the provider accepted the message. Delivered and read are shown only when the provider confirmed them.
      </Text>

      {selected != null && <DeliverySheet id={selected} onClose={() => setSelected(null)} onChanged={refresh} />}
    </ScrollView>
  );
}

function FilterRow({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{value: string | null; label: string}>;
  value: string | null;
  onChange: (v: string | null) => void;
}): React.JSX.Element {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map(o => (
        <Chip key={o.label} label={o.label} role="radio" selected={value === o.value} onPress={() => onChange(o.value)} />
      ))}
    </ScrollView>
  );
}

type Pending = {kind: 'retry'} | {kind: 'resolve'; outcome: 'SENT' | 'NOT_SENT'} | null;

function DeliverySheet({id, onClose, onChanged}: {id: string; onClose: () => void; onChanged: () => void}): React.JSX.Element {
  const scope = useScope();
  const detail = useScopedQuery({
    scope,
    key: ['ncc', 'delivery', id],
    enabled: true,
    load: useCallback((s: AbortSignal) => loadDeliveryDetail(scope, id, s), [scope, id]),
  });
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const d = detail.data;

  const confirm = async (reason: string): Promise<void> => {
    if (pending == null || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    const w = pending.kind === 'retry' ? await retryDelivery(scope, id, reason.trim() || undefined) : await resolveUnknownDelivery(scope, id, pending.outcome);
    setBusy(false);
    if (!w.stillCurrent) {
      return;
    }
    if (w.result.ok) {
      setDone(pending.kind === 'retry' ? 'Queued for another attempt.' : pending.outcome === 'SENT' ? 'Marked as sent; the held charge is kept.' : 'Marked as not sent; the held charge is released.');
      setPending(null);
      invalidateScoped(['ncc'], scope);
      detail.refresh();
      onChanged();
    } else {
      setError(w.result.problem.detail ?? 'The server refused this action.');
    }
  };

  return (
    <Sheet title="Delivery" subtitle={d ? eventLabel(d.eventKey) : null} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.sheetBody}>
        {d == null ? (
          detail.status === 'loading' ? (
            <SkeletonList rows={4} label="Loading delivery" />
          ) : (
            <ScreenState kind={detail.status === 'denied' || detail.status === 'offline' ? detail.status : 'error'} message={detail.error} onRetry={detail.refresh} />
          )
        ) : (
          <>
            <StatusTag label={deliveryStatusView(d.status).label} semantic={deliveryStatusView(d.status).tone === 'neutral' ? 'neutral' : deliveryStatusView(d.status).tone} />
            <Field label="Channel" value={channelLabel(d.channel)} />
            <Field label="Recipient" value={d.recipient ?? 'Hidden'} />
            {d.priority != null && <Field label="Priority" value={d.priority} />}
            <Field label="Created" value={when(d.createdAt)} />
            {d.scheduledFor != null && <Field label="Scheduled for" value={when(d.scheduledFor)} />}
            {d.sentAt != null && <Field label="Accepted by provider" value={when(d.sentAt)} />}
            {d.deliveredAt != null && <Field label="Delivery confirmed" value={when(d.deliveredAt)} />}
            {d.failedAt != null && <Field label="Failed" value={when(d.failedAt)} />}
            {d.route?.actualSender != null && <Field label="Sent by" value={d.route.actualSender === 'WORKSPACE_OWN' ? 'Your own account' : d.route.actualSender === 'INTELLIX_OFFICIAL' ? 'Intellix.Bot official' : 'Platform'} />}
            {d.route?.providerKey != null && <Field label="Provider" value={d.route.providerKey} />}
            {d.route?.fallbackReason != null && <Field label="Fallback" value={d.route.fallbackReason} />}
            {d.template?.id != null && <Field label="Template" value={`${d.template.id.slice(0, 8)}${d.template.version != null ? ` · v${d.template.version}` : ''}`} />}
            {d.correlationId != null && <Field label="Reference" value={d.correlationId} />}
            <Field label="ID" value={d.id} />
            {d.error != null && <Field label="Error" value={[deliveryErrorLabel(d.error.code), d.error.message].filter(Boolean).join(' · ')} />}

            {d.attempts.length > 0 && (
              <>
                <Text variant="labelSm" color="secondary">
                  Attempts
                </Text>
                {d.attempts.map(a => (
                  <Text key={a.number} variant="bodySm" color="secondary">
                    {`#${a.number} ${deliveryStatusView(a.status).label} · ${when(a.at)}${a.durationMs != null ? ` · ${a.durationMs} ms` : ''}${a.errorMessage ? ` · ${a.errorMessage}` : ''}`}
                  </Text>
                ))}
              </>
            )}

            {d.billing != null && (
              <>
                <Text variant="labelSm" color="secondary">
                  Billing
                </Text>
                <Field label="Mode" value={d.billing.mode ?? '—'} />
                {d.billing.amountMinor != null && <Field label="Charge" value={formatMoney(d.billing.amountMinor, d.billing.currency)} />}
                {d.billing.walletTransactionRef != null && <Field label="Wallet reference" value={d.billing.walletTransactionRef} />}
                {d.billing.authorization != null && <Field label="Hold" value={`${d.billing.authorization.status ?? '—'}${d.billing.authorization.reference ? ` · ${d.billing.authorization.reference}` : ''}`} />}
              </>
            )}

            {done != null && (
              <Text variant="bodySm" color="secondary" accessibilityLiveRegion="polite">
                {done}
              </Text>
            )}
            {d.actions.retry && <Button label="Retry delivery" onPress={() => setPending({kind: 'retry'})} />}
            {d.actions.resolveUnknown && (
              <View style={styles.actionRow}>
                <Button label="It was sent" variant="secondary" onPress={() => setPending({kind: 'resolve', outcome: 'SENT'})} />
                <Button label="It was not sent" variant="secondary" onPress={() => setPending({kind: 'resolve', outcome: 'NOT_SENT'})} />
              </View>
            )}
          </>
        )}
      </ScrollView>
      <ConfirmActionSheet
        visible={pending != null}
        title={pending?.kind === 'retry' ? 'Retry this delivery?' : pending?.outcome === 'SENT' ? 'Mark as sent?' : 'Mark as not sent?'}
        summary={
          pending?.kind === 'retry'
            ? 'Only a message that certainly did not go out is queued again, and only once. On a paid channel the new attempt places its own wallet hold and is charged only if it is sent.'
            : pending?.outcome === 'SENT'
              ? 'Use this only when you know the recipient got it. The held charge is kept.'
              : 'Use this only when you know it did not go out. The held charge is released; you can retry afterwards.'
        }
        reasonLabel={pending?.kind === 'retry' ? 'Reason (optional)' : null}
        confirmLabel={pending?.kind === 'retry' ? 'Retry' : 'Confirm'}
        busy={busy}
        error={error}
        onConfirm={confirm}
        onClose={() => {
          setPending(null);
          setError(null);
        }}
      />
    </Sheet>
  );
}

function Field({label, value}: {label: string; value: string}): React.JSX.Element {
  return (
    <View style={styles.field}>
      <Text variant="bodySm" color="secondary">
        {label}
      </Text>
      <Text variant="bodySm" selectable style={styles.fieldValue}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.base,
    gap: spacing.md,
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  chips: {flexDirection: 'row', gap: spacing.xs},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
  field: {flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md},
  fieldValue: {flexShrink: 1, textAlign: 'right'},
  actionRow: {flexDirection: 'row', gap: spacing.sm},
});
