/**
 * Integrations hub — Mobile Part 15.
 *
 * Backed only by the integrations-hub API: the catalog lists the five integrations the backend actually has
 * (Google Calendar, WhatsApp Business, SMTP, MCP servers, Intellix MCP server), with availability, the
 * person's rights and server-computed health. On the phone people can:
 *  - see connections, health, last success/failure, token expiry, credential hints (never secrets);
 *  - run the provider's own connection test, pause/resume and disconnect (with the consequence stated);
 *  - connect/resync their personal Google Calendar (consent opens in the browser: state + PKCE are kept
 *    on the server; the result shows on the web dashboard and this screen refreshes on return);
 *  - read the activity log and approve or reject pending MCP tool calls.
 * Entering credentials (WhatsApp token, SMTP password, MCP auth), template mapping and MCP tool policy stay on
 * the web, where the full forms preserve every provider field.
 */

import React, {useCallback, useEffect, useState} from 'react';
import {Alert, AppState, Linking, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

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
import {useScope} from '../workspaces';

import {
  decideMcpExecution,
  disconnectConnection,
  loadActivity,
  loadCatalog,
  loadConnections,
  loadJobs,
  loadMyCalendar,
  loadPendingMcpApprovals,
  resyncCalendar,
  setConnectionEnabled,
  startCalendarConnect,
  testConnection,
} from './api';
import {activityTone, catalogState, categoryLabel, disconnectConsequence, groupCatalog, healthView, NOT_AVAILABLE_YET, when} from './logic';
import type {CatalogEntry, Connection} from './schemas';

type Tab = 'catalog' | 'connected' | 'activity' | 'approvals';

export function IntegrationsHubScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canRead = useCapability('integrations.read') === 'allowed';
  const canManage = useCapability('integrations.manage') === 'allowed';
  const [tab, setTab] = useState<Tab>('catalog');
  const [query, setQuery] = useState('');
  const [entry, setEntry] = useState<CatalogEntry | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);

  const catalog = useScopedQuery({scope, key: ['integrations', 'catalog'], enabled: true, load: useCallback((s: AbortSignal) => loadCatalog(scope, s), [scope])});
  const connections = useScopedQuery({scope, key: ['integrations', 'connections'], enabled: true, load: useCallback((s: AbortSignal) => loadConnections(scope, s), [scope])});

  const refresh = useCallback((): void => {
    invalidateScoped(['integrations'], scope);
    catalog.refresh();
    connections.refresh();
  }, [scope, catalog, connections]);

  // Coming back from the Google consent page in the browser: re-read the state from the server.
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') {
        refresh();
      }
    });
    return () => sub.remove();
  }, [refresh]);

  const tabs: Array<{value: Tab; label: string}> = [
    {value: 'catalog', label: 'Integrations'},
    {value: 'connected', label: 'Connected'},
    {value: 'activity', label: 'Activity'},
    ...(canManage ? [{value: 'approvals' as const, label: 'Tool approvals'}] : []),
  ];

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={catalog.refreshing || connections.refreshing} onRefresh={refresh} />}
      keyboardShouldPersistTaps="handled"
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityRole="tablist">
        {tabs.map(t => (
          <Chip key={t.value} label={t.label} role="radio" selected={tab === t.value} onPress={() => setTab(t.value)} />
        ))}
      </ScrollView>

      {tab === 'catalog' && (
        <>
          <SearchField value={query} onChangeText={setQuery} placeholder="Search integrations" accessibilityLabel="Search integrations" />
          {catalog.data == null ? (
            catalog.status === 'loading' ? (
              <SkeletonList rows={5} label="Loading integrations" />
            ) : (
              <ScreenState kind={catalog.status === 'denied' || catalog.status === 'offline' ? catalog.status : 'error'} message={catalog.error} onRetry={catalog.refresh} />
            )
          ) : (
            groupCatalog(catalog.data, query).map(g => (
              <View key={g.category} style={styles.group}>
                <Text variant="labelSm" color="secondary">
                  {categoryLabel(g.category)}
                </Text>
                <ListGroup>
                  {g.items.map(e => (
                    <ListRow key={e.key} title={e.name} subtitle={e.summary} meta={catalogState(e).label} showChevron onPress={() => setEntry(e)} testID={`integration-${e.key}`} />
                  ))}
                </ListGroup>
              </View>
            ))
          )}
          <Text variant="caption" color="muted">
            {`Not available yet: ${NOT_AVAILABLE_YET.join('; ')}.`}
          </Text>
        </>
      )}

      {tab === 'connected' &&
        (connections.data == null ? (
          connections.status === 'loading' ? (
            <SkeletonList rows={4} label="Loading connections" />
          ) : (
            <ScreenState kind={connections.status === 'offline' ? 'offline' : 'error'} message={connections.error} onRetry={connections.refresh} />
          )
        ) : connections.data.length === 0 ? (
          <ScreenState kind="empty" message={canRead ? 'Nothing is connected yet.' : 'You have no personal connections. Workspace connections need integration access.'} />
        ) : (
          <ListGroup>
            {connections.data.map(c => (
              <ListRow
                key={c.id}
                title={c.name ?? c.providerName}
                subtitle={`${c.providerName} · ${c.scope === 'PERSONAL' ? 'yours' : 'workspace'}${c.externalAccount ? ` · ${c.externalAccount}` : ''}`}
                meta={healthView(c.health).label}
                showChevron
                onPress={() => setConnection(c)}
                testID={`connection-${c.id}`}
              />
            ))}
          </ListGroup>
        ))}

      {tab === 'activity' && <ActivityList />}
      {tab === 'approvals' && canManage && <McpApprovals />}

      {entry != null && (
        <CatalogSheet
          entry={entry}
          connections={(connections.data ?? []).filter(c => c.providerKey === entry.key)}
          onOpenConnection={c => {
            setEntry(null);
            setConnection(c);
          }}
          onClose={() => setEntry(null)}
        />
      )}
      {connection != null && (
        <ConnectionSheet
          connection={connection}
          canManage={connection.scope === 'PERSONAL' || canManage}
          onClose={() => setConnection(null)}
          onChanged={next => {
            refresh();
            setConnection(next);
          }}
        />
      )}
    </ScrollView>
  );
}

function CatalogSheet({
  entry,
  connections,
  onOpenConnection,
  onClose,
}: {
  entry: CatalogEntry;
  connections: ReadonlyArray<Connection>;
  onOpenConnection: (c: Connection) => void;
  onClose: () => void;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = catalogState(entry);

  const connectCalendar = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const r = await startCalendarConnect();
    setBusy(false);
    if (!r.ok) {
      setError(r.problem.detail ?? 'Google Calendar could not be started.');
      return;
    }
    // Only Google's own consent page is opened; anything else is refused.
    if (!/^https:\/\/accounts\.google\.com\//.test(r.data.authorizeUrl)) {
      setError('The sign-in address was not Google’s. Nothing was opened.');
      return;
    }
    await Linking.openURL(r.data.authorizeUrl).catch(() => setError('The browser could not be opened.'));
  };

  return (
    <Sheet title={entry.name} subtitle={`${entry.vendor} · ${entry.scope === 'PERSONAL' ? 'personal' : 'workspace'}`} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.sheetBody}>
        <StatusTag label={state.label} semantic={state.tone} />
        <Text variant="bodyMd">{entry.summary}</Text>
        {!entry.availability.available && entry.availability.reason != null && (
          <Text variant="bodySm" color="secondary">
            {entry.availability.reason}
          </Text>
        )}
        <Text variant="labelSm" color="secondary">
          What it does
        </Text>
        {entry.capabilities.map(c => (
          <Text key={c} variant="bodySm">{`• ${c}`}</Text>
        ))}
        {entry.requirements.length > 0 && (
          <>
            <Text variant="labelSm" color="secondary">
              You need
            </Text>
            {entry.requirements.map(c => (
              <Text key={c} variant="bodySm">{`• ${c}`}</Text>
            ))}
          </>
        )}
        {connections.map(c => (
          <Button key={c.id} label={`Open ${c.name ?? c.providerName}`} variant="secondary" onPress={() => onOpenConnection(c)} />
        ))}
        {error != null && (
          <Text variant="bodySm" color="danger">
            {error}
          </Text>
        )}
        {entry.key === 'GOOGLE_CALENDAR' && entry.availability.available && connections.length === 0 && (
          <Button label="Connect Google Calendar" loading={busy} onPress={() => void connectCalendar()} />
        )}
        {entry.key !== 'GOOGLE_CALENDAR' && entry.availability.available && (
          <Text variant="caption" color="muted">
            {entry.canConfigure
              ? 'Credentials and mappings are entered in Integrations on the web; once saved, the connection appears here with its health and controls.'
              : 'Ask a workspace admin with integration access to set this up.'}
          </Text>
        )}
      </ScrollView>
    </Sheet>
  );
}

type Pending = {kind: 'disconnect'} | {kind: 'pause'} | null;

function ConnectionSheet({
  connection: c,
  canManage,
  onClose,
  onChanged,
}: {
  connection: Connection;
  canManage: boolean;
  onClose: () => void;
  onChanged: (next: Connection | null) => void;
}): React.JSX.Element {
  const scope = useScope();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{tone: 'ok' | 'error'; text: string} | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const isCalendar = c.providerKey === 'GOOGLE_CALENDAR' && c.scope === 'PERSONAL';
  const jobs = useScopedQuery({
    scope,
    key: ['integrations', 'jobs', c.id],
    enabled: c.scope === 'WORKSPACE',
    load: useCallback((s: AbortSignal) => loadJobs(scope, c.id, s), [scope, c.id]),
  });
  const [calendar, setCalendar] = useState<{synced: number; failed: number; pending: number} | null>(null);
  useEffect(() => {
    if (!isCalendar) {
      return;
    }
    void loadMyCalendar().then(r => {
      if (r.ok && r.data.connection?.stats) {
        setCalendar(r.data.connection.stats);
      }
    });
  }, [isCalendar]);

  const h = healthView(c.health);
  const hints = Object.entries(c.credentialHints ?? {});

  const runTest = async (): Promise<void> => {
    setBusy(true);
    setMessage(null);
    const w = await testConnection(scope, c);
    setBusy(false);
    if (!w.stillCurrent) {
      return;
    }
    if (w.result.ok) {
      setMessage({tone: w.result.data.ok ? 'ok' : 'error', text: w.result.data.message});
      onChanged(w.result.data.connection ?? c);
    } else {
      setMessage({tone: 'error', text: w.result.problem.detail ?? 'The test could not run.'});
    }
  };

  const confirm = async (): Promise<void> => {
    if (pending == null) {
      return;
    }
    setBusy(true);
    const w = pending.kind === 'disconnect' ? await disconnectConnection(scope, c) : await setConnectionEnabled(scope, c, false);
    setBusy(false);
    setPending(null);
    if (!w.stillCurrent) {
      return;
    }
    if (!w.result.ok) {
      setMessage({tone: 'error', text: w.result.problem.detail ?? 'The server refused this.'});
      return;
    }
    if (pending.kind === 'disconnect') {
      onChanged(null);
      onClose();
    } else {
      onChanged(w.result.data as Connection);
    }
  };

  const resume = async (): Promise<void> => {
    setBusy(true);
    const w = await setConnectionEnabled(scope, c, true);
    setBusy(false);
    if (w.stillCurrent && w.result.ok) {
      onChanged(w.result.data);
    } else if (w.stillCurrent && !w.result.ok) {
      setMessage({tone: 'error', text: w.result.problem.detail ?? 'Could not resume.'});
    }
  };

  const resync = async (): Promise<void> => {
    setBusy(true);
    const r = await resyncCalendar(c.id);
    setBusy(false);
    setMessage(r.ok ? {tone: 'ok', text: 'Resync queued. Events update in the background.'} : {tone: 'error', text: r.problem.detail ?? 'Resync failed.'});
  };

  return (
    <Sheet title={c.name ?? c.providerName} subtitle={`${c.providerName} · ${c.scope === 'PERSONAL' ? 'yours' : 'workspace'}`} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.sheetBody}>
        <StatusTag label={h.label} semantic={h.tone} />
        <Field label="Status" value={c.status.charAt(0) + c.status.slice(1).toLowerCase().replace(/_/g, ' ')} />
        {c.externalAccount != null && <Field label="Account" value={c.externalAccount} />}
        <Field label="Last success" value={when(c.lastSuccessAt)} />
        {c.lastSyncAt != null && <Field label="Last sync" value={when(c.lastSyncAt)} />}
        <Field label="Last checked" value={when(c.lastCheckedAt)} />
        {c.tokenExpiresAt != null && <Field label="Access expires" value={when(c.tokenExpiresAt)} />}
        {c.lastError != null && <Field label="Last error" value={`${c.lastError}${c.lastErrorAt ? ` (${when(c.lastErrorAt)})` : ''}`} />}
        {c.consecutiveFailures > 0 && <Field label="Failures in a row" value={String(c.consecutiveFailures)} />}
        {hints.map(([k, v]) => (
          <Field key={k} label={k} value={v} />
        ))}
        {calendar != null && <Field label="Events" value={`${calendar.synced} synced · ${calendar.failed} failed · ${calendar.pending} pending`} />}

        {jobs.data != null && jobs.data.length > 0 && (
          <>
            <Text variant="labelSm" color="secondary">
              Recent jobs
            </Text>
            {jobs.data.slice(0, 8).map(j => (
              <Text key={j.id} variant="bodySm" color="secondary">
                {`${j.kind} · ${j.status.toLowerCase()} · ${j.attempts}/${j.maxAttempts} · ${when(j.finishedAt ?? j.createdAt)}${j.lastError ? ` · ${j.lastError}` : ''}`}
              </Text>
            ))}
          </>
        )}

        {message != null && (
          <Text variant="bodySm" color={message.tone === 'ok' ? 'secondary' : 'danger'} accessibilityLiveRegion="polite">
            {message.text}
          </Text>
        )}

        {canManage && (
          <View style={styles.actions}>
            <Button label="Test connection" variant="secondary" loading={busy} onPress={() => void runTest()} />
            {isCalendar && <Button label="Resync now" variant="secondary" disabled={busy} onPress={() => void resync()} />}
            {c.isEnabled ? (
              <Button label="Pause" variant="secondary" disabled={busy} onPress={() => setPending({kind: 'pause'})} />
            ) : (
              <Button label="Resume" variant="secondary" disabled={busy} onPress={() => void resume()} />
            )}
            <Button label="Disconnect" variant="destructive" disabled={busy} onPress={() => setPending({kind: 'disconnect'})} />
          </View>
        )}
        {!canManage && (
          <Text variant="caption" color="muted">
            Changing this connection needs integration management access.
          </Text>
        )}
      </ScrollView>
      <ConfirmActionSheet
        visible={pending != null}
        title={pending?.kind === 'disconnect' ? `Disconnect ${c.providerName}?` : `Pause ${c.providerName}?`}
        summary={pending?.kind === 'disconnect' ? disconnectConsequence(c) : 'Nothing is sent or synced while paused. Credentials are kept so you can resume.'}
        confirmLabel={pending?.kind === 'disconnect' ? 'Disconnect' : 'Pause'}
        destructive={pending?.kind === 'disconnect'}
        busy={busy}
        onConfirm={confirm}
        onClose={() => setPending(null)}
      />
    </Sheet>
  );
}

function ActivityList(): React.JSX.Element {
  const scope = useScope();
  const [status, setStatus] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const q = useScopedQuery({
    scope,
    key: ['integrations', 'activity', status ?? '', String(page)],
    enabled: true,
    load: useCallback((s: AbortSignal) => loadActivity(scope, {status, page}, s), [scope, status, page]),
  });
  return (
    <View style={styles.group}>
      <View style={styles.chipRow}>
        {[
          {v: null, l: 'All'},
          {v: 'FAILED', l: 'Failed'},
          {v: 'SUCCESS', l: 'Succeeded'},
        ].map(f => (
          <Chip
            key={f.l}
            label={f.l}
            role="radio"
            selected={status === f.v}
            onPress={() => {
              setStatus(f.v);
              setPage(1);
            }}
          />
        ))}
      </View>
      {q.data == null ? (
        q.status === 'loading' ? (
          <SkeletonList rows={5} label="Loading activity" />
        ) : (
          <ScreenState kind={q.status === 'denied' || q.status === 'offline' ? q.status : 'error'} message={q.error} onRetry={q.refresh} />
        )
      ) : q.data.items.length === 0 ? (
        <ScreenState kind="empty" message="No integration activity yet." />
      ) : (
        <>
          <Text variant="caption" color="secondary">{`Page ${q.data.page} · ${q.data.total} entries`}</Text>
          <ListGroup>
            {q.data.items.map(a => (
              <ListRow key={a.id} title={a.summary} subtitle={`${a.providerKey} · ${a.action.toLowerCase().replace(/_/g, ' ')} · ${a.actorLabel ?? 'system'} · ${when(a.createdAt)}`} meta={activityTone(a.status) === 'danger' ? 'Failed' : undefined} />
            ))}
          </ListGroup>
          <View style={styles.chipRow}>
            {page > 1 && <Button label="Newer" variant="ghost" size="sm" onPress={() => setPage(p => p - 1)} />}
            {page * q.data.pageSize < q.data.total && <Button label="Older" variant="ghost" size="sm" onPress={() => setPage(p => p + 1)} />}
          </View>
        </>
      )}
    </View>
  );
}

function McpApprovals(): React.JSX.Element {
  const scope = useScope();
  const q = useScopedQuery({scope, key: ['integrations', 'mcp-pending'], enabled: true, load: useCallback((s: AbortSignal) => loadPendingMcpApprovals(scope, s), [scope])});
  const [busy, setBusy] = useState<string | null>(null);

  const decide = (id: string, approve: boolean, tool: string): void => {
    Alert.alert(approve ? `Run ${tool}?` : `Reject ${tool}?`, approve ? 'The tool runs on the external server with the arguments shown. Check them first.' : 'The request is refused and not run.', [
      {text: 'Cancel', style: 'cancel'},
      {
        text: approve ? 'Approve and run' : 'Reject',
        style: approve ? 'default' : 'destructive',
        onPress: () => {
          setBusy(id);
          void decideMcpExecution(scope, id, approve).then(w => {
            setBusy(null);
            if (w.stillCurrent && !w.result.ok) {
              Alert.alert('Not done', w.result.problem.detail ?? 'The server refused this decision.');
            }
            q.refresh();
          });
        },
      },
    ]);
  };

  if (q.data == null) {
    return q.status === 'loading' ? <SkeletonList rows={3} label="Loading tool requests" /> : <ScreenState kind={q.status === 'denied' ? 'denied' : 'error'} message={q.error} onRetry={q.refresh} />;
  }
  if (q.data.items.length === 0) {
    return <ScreenState kind="empty" message="No tool calls are waiting for approval." />;
  }
  return (
    <View style={styles.group}>
      {q.data.items.map(e => (
        <View key={e.id} style={styles.card}>
          <Text variant="labelMd">{e.toolName}</Text>
          <Text variant="caption" color="secondary">{`Requested by ${e.requestedByName ?? 'someone'} · ${when(e.createdAt)}`}</Text>
          <Text variant="bodySm" selectable>
            {/* Arguments are shown as data for the reviewer, never interpreted. */}
            {JSON.stringify(e.arguments ?? {}, null, 2).slice(0, 1200)}
          </Text>
          <View style={styles.chipRow}>
            <Button label="Reject" variant="secondary" size="sm" disabled={busy === e.id} onPress={() => decide(e.id, false, e.toolName)} />
            <Button label="Approve" size="sm" loading={busy === e.id} onPress={() => decide(e.id, true, e.toolName)} />
          </View>
        </View>
      ))}
      <Text variant="caption" color="muted">
        You cannot approve a call you requested yourself unless you own the workspace.
      </Text>
    </View>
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
  content: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl'], width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  chips: {flexDirection: 'row', gap: spacing.xs},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  group: {gap: spacing.sm},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
  field: {flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md},
  fieldValue: {flexShrink: 1, textAlign: 'right'},
  actions: {gap: spacing.sm, marginTop: spacing.sm},
  card: {gap: spacing.xs, padding: spacing.md, borderRadius: 12},
});
