'use client';

import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/auth/AuthDialogs';
import { Notice } from '@/components/auth/AuthShell';
import { useAdminAccess } from '@/components/admin/AdminShell';
import {
  ActionDialog, Bars, Check, Choice, Columns, Drawer, Facts, Field, LoadState, PageHeader, Panel, PlainTable, Stat, Status,
  adminSend, useAdmin, type Column, type Row,
} from '@/components/admin/kit';
import { bytes, label, num, when } from '@/lib/admin/format';

/**
 * Super Admin → Infrastructure → Databases (Multi-PostgreSQL Phase 1).
 * Every number on this page comes from PostgreSQL itself (pg_stat_activity, pg_database_size, …)
 * or from the registry; nothing is estimated. Workspace routing is not active yet.
 */

interface Provider { key: string; name: string; pooler: string; backups: string }
const PURPOSES: Array<[string, string]> = [
  ['WORKSPACE_SHARD', 'Workspace shard'], ['DEDICATED', 'Dedicated enterprise database'], ['PRIMARY', 'Primary'],
  ['READ_REPLICA', 'Read replica'], ['ANALYTICS', 'Analytics'], ['ARCHIVE', 'Archive'], ['BACKUP', 'Backup destination'],
];
const SSL: Array<[string, string]> = [
  ['REQUIRE', 'Require TLS (encrypted, certificate not checked)'],
  ['VERIFY_FULL', 'Require TLS and verify the certificate'],
  ['DISABLE', 'No TLS (private networks only; server must allow it)'],
];
const POOLER: Array<[string, string]> = [
  ['TRANSACTION', 'Transaction pooling (PgBouncer / Supavisor style)'],
  ['SESSION', 'Session pooling'],
];
const ms = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${num(n)} ms`);
const pct = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${Math.round(n * 100)}%`);

export function DatabasesPage() {
  const { can } = useAdminAccess();
  const manage = can('databases.manage');
  const { data: d, error, loading, reload } = useAdmin<any>('/databases');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [resealing, setResealing] = useState(false);

  const columns: Column[] = [
    { key: 'name', name: 'Database', render: (r) => <div className="min-w-0"><div className="font-medium">{r.name}</div><div className="truncate text-xs text-muted-foreground">{r.host}:{r.directPort}/{r.databaseName}</div></div> },
    { key: 'providerName', name: 'Provider' },
    { key: 'purpose', name: 'Purpose', render: (r) => label(r.purpose) },
    { key: 'region', name: 'Region', render: (r) => r.region || '—' },
    { key: 'status', name: 'State', render: (r) => <Status value={r.status} /> },
    { key: 'healthStatus', name: 'Health', render: (r) => <Status value={r.healthStatus} /> },
    { key: 'schemaStatus', name: 'Schema', render: (r) => <Status value={r.schemaStatus} /> },
    { key: 'sizeBytes', name: 'Size', right: true, render: (r) => bytes(r.sizeBytes) },
    { key: 'lastHealthCheckAt', name: 'Last check', render: (r) => when(r.lastHealthCheckAt) },
  ];

  return (
    <>
      <PageHeader
        title="Databases"
        hint="PostgreSQL servers registered with the platform, their health and their credentials."
        actions={manage && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setResealing(true)} disabled={!d?.encryptionConfigured}>Re-encrypt secrets</Button>
            <Button size="sm" onClick={() => setAdding(true)} disabled={!d?.encryptionConfigured}>Add database</Button>
          </div>
        )}
      />
      <LoadState error={error} loading={loading} has={Boolean(d)} onRetry={reload}>
        {d && (
          <div className="space-y-6">
            {!d.encryptionConfigured && (
              <Notice>
                Credential encryption is not configured on the server, so databases cannot be added. Set
                <code className="mx-1">DB_REGISTRY_ENCRYPTION_KEYS</code> in the backend environment (see the infrastructure guide).
              </Notice>
            )}
            <Notice tone="info">
              Workspace routing is not switched on yet. All {num(d.controlPlane.workspaces)} workspaces use the control-plane database.
              Registered databases are tested and monitored, but no workspace data is sent to them.
            </Notice>

            <Panel>
              <dl className="grid grid-cols-2 gap-x-6 sm:grid-cols-4 lg:grid-cols-7">
                <Stat name="Registered" value={num(d.totals.registered)} note={`${num(d.totals.active)} active · ${num(d.totals.maintenance)} maintenance`} />
                <Stat name="Healthy" value={num(d.totals.healthy)} note={d.totals.degraded ? `${num(d.totals.degraded)} degraded` : undefined} />
                <Stat name="Offline" value={num(d.totals.offline)} />
                <Stat name="Active connections" value={num(d.totals.activeConnections)} title="From pg_stat_activity at the last check" />
                <Stat name="Storage" value={bytes(d.totals.storageBytes)} title="pg_database_size of each registered database" />
                <Stat name="Avg query latency" value={ms(d.totals.avgQueryLatencyMs)} title="SELECT 1 round trip at the last check" />
                <Stat name="Connection use" value={pct(d.totals.poolUtilization)} title="Open connections ÷ max_connections across checked databases" />
              </dl>
            </Panel>

            <div className="grid gap-6 lg:grid-cols-3">
              <Panel title="Control-plane database" hint="The database this application runs on. Configured by DATABASE_URL, not by this page." className="lg:col-span-2">
                <Facts
                  items={[
                    ['Status', <Status key="s" value={d.controlPlane.healthy ? 'HEALTHY' : 'OFFLINE'} />],
                    ['Endpoint', d.controlPlane.endpoint],
                    ['Provider', d.controlPlane.provider],
                    ['PostgreSQL', d.controlPlane.serverVersion],
                    ['Latency', ms(d.controlPlane.latencyMs)],
                    ['Size', bytes(d.controlPlane.sizeBytes)],
                    ['Connections', d.controlPlane.maxConnections ? `${num(d.controlPlane.activeConnections)} active · ${num(d.controlPlane.idleConnections)} idle of ${num(d.controlPlane.maxConnections)}` : '—'],
                    ['Workspaces', num(d.controlPlane.workspaces)],
                  ]}
                />
              </Panel>
              <Panel title="Regions">
                <Bars items={d.regions} empty="No databases registered yet." />
              </Panel>
            </div>

            <Panel title="Registered databases" hint="Select a database to see its health, settings and history.">
              <PlainTable columns={columns} rows={d.servers} empty="No databases registered yet." onRow={(r) => setOpen(r.id)} />
            </Panel>
          </div>
        )}
      </LoadState>
      {open && <DatabaseDrawer id={open} manage={manage} onClose={() => setOpen(null)} onChanged={reload} />}
      {adding && <AddDatabaseWizard onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void reload(); }} />}
      {resealing && (
        <ActionDialog
          title="Re-encrypt stored passwords"
          description="Seals every stored database password with the first key in DB_REGISTRY_ENCRYPTION_KEYS, so older keys can be removed."
          confirm="Re-encrypt"
          onClose={() => setResealing(false)}
          onConfirm={async (reason) => {
            const r = await adminSend<any>('POST', '/databases/reseal', { reason });
            if (r.failed?.length) throw new Error(`Re-encrypted ${r.resealed}; could not re-encrypt: ${r.failed.join(', ')}`);
            void reload();
          }}
        />
      )}
    </>
  );
}

// ------------------------------------------------------------------ Detail

function DatabaseDrawer({ id, manage, onClose, onChanged }: { id: string; manage: boolean; onClose: () => void; onChanged: () => void }) {
  const { data: d, error, loading, reload } = useAdmin<any>(`/databases/${id}`);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'edit' | 'rotate' | 'ACTIVE' | 'MAINTENANCE' | 'DISABLED'>(null);
  const s = d?.server;
  const refresh = () => { void reload(); onChanged(); };
  const latest = d?.samples?.[0];
  const trend = useMemo(() => [...(d?.samples || [])].reverse().filter((x: Row) => x.ok).slice(-24), [d]);

  return (
    <Drawer title={s?.name || 'Database'} subtitle={s && <><Status value={s.status} /><Status value={s.healthStatus} /><span>{s.providerName}</span></>} onClose={onClose}>
      <LoadState error={error} loading={loading} has={Boolean(d)} onRetry={reload}>
        {s && (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                loading={checking}
                disabled={s.status === 'DISABLED'}
                onClick={async () => {
                  setChecking(true);
                  setCheckError(null);
                  try {
                    const r = await adminSend<any>('POST', `/databases/${id}/check`);
                    if (r.error) setCheckError(r.error.message);
                    refresh();
                  } catch (e) {
                    setCheckError((e as Error).message);
                  } finally {
                    setChecking(false);
                  }
                }}
              >
                Check now
              </Button>
              {manage && (
                <>
                  <Button size="sm" variant="secondary" onClick={() => setDialog('edit')}>Edit</Button>
                  <Button size="sm" variant="secondary" onClick={() => setDialog('rotate')}>Rotate credentials</Button>
                  {s.status !== 'MAINTENANCE' && s.status !== 'DISABLED' && <Button size="sm" variant="secondary" onClick={() => setDialog('MAINTENANCE')}>Maintenance mode</Button>}
                  {s.status !== 'ACTIVE' && <Button size="sm" variant="secondary" onClick={() => setDialog('ACTIVE')}>Set active</Button>}
                  {s.status !== 'DISABLED' && <Button size="sm" variant="destructive" onClick={() => setDialog('DISABLED')}>Disable</Button>}
                </>
              )}
            </div>
            {checkError && <Notice>{checkError}</Notice>}
            {s.lastError && s.healthStatus === 'OFFLINE' && !checkError && <Notice>{s.lastError}</Notice>}
            {!s.secretKeyLoaded && <Notice>The encryption key “{s.secretKeyId}” for this database is not loaded on the server, so it cannot be checked.</Notice>}
            {s.breaker?.open && <Notice tone="info">Checks are paused after repeated failures until {when(s.breaker.retryAt)}.</Notice>}

            <Panel title="Connection">
              <Facts
                items={[
                  ['Address', <code key="u" className="break-all text-xs">{s.maskedUrl}</code>],
                  ['Pooled endpoint', s.pooledPort ? `Port ${s.pooledPort} · ${label(s.poolerMode)} pooling` : 'None'],
                  ['TLS', label(s.sslMode)],
                  ['Region', s.region],
                  ['Purpose', label(s.purpose)],
                  ['Credentials', `Version ${s.secretVersion} · key ${s.secretKeyId} · rotated ${when(s.secretRotatedAt)}`],
                  ['Pool settings', `${num(s.poolMaxConnections)} connections · connect timeout ${ms(s.connectTimeoutMs)} · idle ${ms(s.idleTimeoutMs)}`],
                  ['Capacity', `${s.workspaceCapacity ? `${num(s.workspaceCapacity)} workspaces` : 'No workspace limit'} · ${s.storageCapacityBytes ? bytes(s.storageCapacityBytes) : 'no storage limit'}`],
                ]}
              />
            </Panel>

            <Panel title="Health" hint={`Last check ${when(s.lastHealthCheckAt)} · last success ${when(s.lastSuccessAt)}`}>
              <Facts
                items={[
                  ['PostgreSQL', s.serverVersion],
                  ['Schema', <span key="sc"><Status value={s.schemaStatus} /> {s.schemaVersion || ''}</span>],
                  ['Size', bytes(s.sizeBytes)],
                  ['Connect latency', ms(latest?.connectLatencyMs)],
                  ['Query latency', ms(latest?.queryLatencyMs)],
                  ['Connections', latest?.maxConnections ? `${num(latest.activeConnections)} active · ${num(latest.idleConnections)} idle of ${num(latest.maxConnections)}` : '—'],
                  ['Waiting locks', num(latest?.waitingLocks)],
                  ['Replica', latest?.inRecovery ? `Yes · lag ${latest.replicationLagSeconds === null ? 'unknown' : `${Math.round(latest.replicationLagSeconds)} s`}` : latest ? 'No (primary)' : '—'],
                ]}
              />
              {trend.length > 1 && (
                <div className="mt-5">
                  <p className="mb-2 text-xs text-muted-foreground">Query latency, recent checks (ms)</p>
                  <Columns labels={trend.map((x: Row) => new Date(x.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))} series={[{ name: 'Query latency', values: trend.map((x: Row) => x.queryLatencyMs ?? 0) }]} height={120} />
                </div>
              )}
            </Panel>

            <Panel title="Provider capabilities" hint="What the provider documents. Nothing here is verified by the platform yet.">
              <Facts items={[['Pooling', d.provider?.pooler], ['Backups', d.provider?.backups]]} />
            </Panel>

            <Panel title="History">
              {d.audit.length ? (
                <ul className="divide-y divide-border text-sm">
                  {d.audit.map((a: Row) => (
                    <li key={a.id} className="py-2.5">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-medium">{label(a.action.replace('database.', ''))}</span>
                        <span className="text-xs text-muted-foreground">{when(a.createdAt)}</span>
                      </div>
                      <div className="text-xs text-muted-foreground">{a.adminLabel}{a.reason ? ` · ${a.reason}` : ''}</div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No changes recorded yet.</p>
              )}
            </Panel>
          </>
        )}
      </LoadState>
      {s && dialog === 'edit' && <EditDialog server={s} onClose={() => setDialog(null)} onSaved={refresh} />}
      {s && dialog === 'rotate' && <RotateDialog server={s} onClose={() => setDialog(null)} onSaved={refresh} />}
      {s && (dialog === 'ACTIVE' || dialog === 'MAINTENANCE' || dialog === 'DISABLED') && (
        <ActionDialog
          title={dialog === 'ACTIVE' ? 'Set active' : dialog === 'MAINTENANCE' ? 'Enter maintenance mode' : 'Disable database'}
          description={
            dialog === 'DISABLED'
              ? 'Stops health checks and closes this server’s open connections. Nothing in the database is changed or deleted.'
              : dialog === 'MAINTENANCE'
                ? 'Marks the database as under maintenance. Health checks continue.'
                : 'Returns the database to normal monitoring.'
          }
          confirm={dialog === 'DISABLED' ? 'Disable' : 'Confirm'}
          danger={dialog === 'DISABLED'}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `/databases/${id}/status`, { status: dialog, reason });
            refresh();
          }}
        />
      )}
    </Drawer>
  );
}

function EditDialog({ server: s, onClose, onSaved }: { server: Row; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: s.name as string,
    purpose: s.purpose as string,
    region: (s.region || '') as string,
    workspaceCapacity: s.workspaceCapacity ? String(s.workspaceCapacity) : '',
    storageCapacityGb: s.storageCapacityBytes ? String(Math.round((s.storageCapacityBytes / 1024 ** 3) * 10) / 10) : '',
    poolMaxConnections: String(s.poolMaxConnections),
    connectTimeoutMs: String(s.connectTimeoutMs),
    idleTimeoutMs: String(s.idleTimeoutMs),
    sslMode: s.sslMode as string,
    pooledPort: s.pooledPort ? String(s.pooledPort) : '',
    poolerMode: (s.poolerMode === 'NONE' ? 'TRANSACTION' : s.poolerMode) as string,
  });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const optNum = (v: string) => (v.trim() ? Number(v) : null);
  return (
    <ActionDialog
      title="Edit database"
      description="Changing TLS, the pooled endpoint or the timeout tests the connection again before saving."
      confirm="Save"
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('PATCH', `/databases/${s.id}`, {
          name: f.name,
          purpose: f.purpose,
          region: f.region.trim() || null,
          workspaceCapacity: optNum(f.workspaceCapacity),
          storageCapacityGb: optNum(f.storageCapacityGb),
          poolMaxConnections: Number(f.poolMaxConnections),
          connectTimeoutMs: Number(f.connectTimeoutMs),
          idleTimeoutMs: Number(f.idleTimeoutMs),
          sslMode: f.sslMode,
          pooledPort: optNum(f.pooledPort),
          poolerMode: f.pooledPort.trim() ? f.poolerMode : 'NONE',
          reason,
        });
        onSaved();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="Name" value={f.name} onChange={set('name')} required />
        <Choice name="Purpose" value={f.purpose} onChange={set('purpose')} options={PURPOSES} />
        <Field name="Region" value={f.region} onChange={set('region')} />
        <Choice name="TLS" value={f.sslMode} onChange={set('sslMode')} options={SSL} />
        <Field name="Workspace capacity" type="number" value={f.workspaceCapacity} onChange={set('workspaceCapacity')} hint="Empty for no limit" />
        <Field name="Storage capacity (GB)" type="number" value={f.storageCapacityGb} onChange={set('storageCapacityGb')} hint="Empty for no limit" />
        <Field name="Max connections" type="number" value={f.poolMaxConnections} onChange={set('poolMaxConnections')} />
        <Field name="Connect timeout (ms)" type="number" value={f.connectTimeoutMs} onChange={set('connectTimeoutMs')} />
        <Field name="Idle timeout (ms)" type="number" value={f.idleTimeoutMs} onChange={set('idleTimeoutMs')} />
        <Field name="Pooled port" type="number" value={f.pooledPort} onChange={set('pooledPort')} hint="Empty for none" />
        {f.pooledPort.trim() && <Choice name="Pooler mode" value={f.poolerMode} onChange={set('poolerMode')} options={POOLER} />}
      </div>
    </ActionDialog>
  );
}

function RotateDialog({ server: s, onClose, onSaved }: { server: Row; onClose: () => void; onSaved: () => void }) {
  const [username, setUsername] = useState<string>(s.username);
  const [password, setPassword] = useState('');
  return (
    <ActionDialog
      title="Rotate credentials"
      description="The new username and password are tested before they replace the current ones. Change the password at the provider first."
      confirm="Test and save"
      disabled={!password}
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('POST', `/databases/${s.id}/rotate-credentials`, { username, password, reason });
        onSaved();
      }}
    >
      <Field name="Username" value={username} onChange={setUsername} required />
      <Field name="New password" type="password" value={password} onChange={setPassword} required />
    </ActionDialog>
  );
}

// ------------------------------------------------------------------ Wizard

const STEPS = ['Provider', 'Connection', 'TLS and pooling', 'Test', 'Compatibility', 'Purpose and capacity', 'Review'];

function AddDatabaseWizard({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { data: meta } = useAdmin<{ providers: Provider[] }>('/databases/providers');
  const [step, setStep] = useState(0);
  const [useUrl, setUseUrl] = useState(false);
  const [f, setF] = useState({
    provider: 'VOROA', connectionUrl: '', host: '', directPort: '5432', databaseName: '', username: '', password: '',
    sslMode: 'REQUIRE', usePooled: false, pooledPort: '', poolerMode: 'TRANSACTION', connectTimeoutMs: '10000',
    name: '', purpose: 'WORKSPACE_SHARD', region: '', workspaceCapacity: '', storageCapacityGb: '', poolMaxConnections: '10', reason: '',
  });
  const [test, setTest] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string | boolean) => {
    setF((x) => ({ ...x, [k]: v }));
    if (step <= 3) setTest(null);
  };
  const provider = meta?.providers.find((p) => p.key === f.provider);

  const connection = () => ({
    provider: f.provider,
    ...(useUrl
      ? { connectionUrl: f.connectionUrl }
      : { host: f.host.trim(), directPort: Number(f.directPort), databaseName: f.databaseName.trim(), username: f.username.trim(), password: f.password }),
    sslMode: f.sslMode,
    pooledPort: f.usePooled && f.pooledPort ? Number(f.pooledPort) : null,
    poolerMode: f.usePooled && f.pooledPort ? f.poolerMode : 'NONE',
    connectTimeoutMs: Number(f.connectTimeoutMs),
  });

  const canNext = [
    Boolean(f.provider),
    useUrl ? /^postgres(ql)?:\/\//.test(f.connectionUrl.trim()) : Boolean(f.host && f.directPort && f.databaseName && f.username && f.password),
    !f.usePooled || Boolean(f.pooledPort),
    Boolean(test?.ok && (!test.pooled || test.pooled.ok)),
    Boolean(test?.ok),
    f.name.trim().length >= 2,
    f.reason.trim().length >= 5,
  ][step];

  const runTest = async () => {
    setBusy(true);
    setErr(null);
    try {
      setTest(await adminSend<any>('POST', '/databases/test', connection()));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const optNum = (v: string) => (v.trim() ? Number(v) : undefined);
      await adminSend('POST', '/databases', {
        ...connection(),
        name: f.name.trim(),
        purpose: f.purpose,
        region: f.region.trim() || undefined,
        workspaceCapacity: optNum(f.workspaceCapacity),
        storageCapacityGb: optNum(f.storageCapacityGb),
        poolMaxConnections: Number(f.poolMaxConnections),
        reason: f.reason.trim(),
      });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const p = test?.probe;
  return (
    <Modal title="Add database" description={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`} onClose={() => !busy && onClose()}>
      <ol className="mb-5 flex gap-1" aria-label="Progress">
        {STEPS.map((name, i) => (
          <li key={name} title={name} className={`h-1.5 flex-1 rounded-full ${i <= step ? 'bg-primary' : 'bg-muted'}`} />
        ))}
      </ol>
      <div className="space-y-4">
        {step === 0 && (
          <>
            <Choice name="Provider" value={f.provider} onChange={set('provider')} options={(meta?.providers || []).map((x) => [x.key, x.name] as [string, string])} />
            {provider && <Facts items={[['Pooling', provider.pooler], ['Backups', provider.backups]]} />}
          </>
        )}
        {step === 1 && (
          <>
            <Check name="Paste a connection URL instead" checked={useUrl} onChange={(v) => { setUseUrl(v); setTest(null); }} />
            {useUrl ? (
              <Field name="Connection URL" type="password" value={f.connectionUrl} onChange={set('connectionUrl')} placeholder="postgresql://user:password@host:5432/database?sslmode=require" hint="Sent once to the server, encrypted there, and never shown again." />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field name="Host" value={f.host} onChange={set('host')} placeholder="db.example.com" required />
                <Field name="Direct port" type="number" value={f.directPort} onChange={set('directPort')} required />
                <Field name="Database name" value={f.databaseName} onChange={set('databaseName')} required />
                <Field name="Username" value={f.username} onChange={set('username')} hint="Use a least-privilege role, not postgres." required />
                <Field name="Password" type="password" value={f.password} onChange={set('password')} required />
              </div>
            )}
          </>
        )}
        {step === 2 && (
          <>
            <Choice name="TLS" value={f.sslMode} onChange={set('sslMode')} options={SSL} />
            <Field name="Connect timeout (ms)" type="number" value={f.connectTimeoutMs} onChange={set('connectTimeoutMs')} />
            <Check name="This provider has a pooled endpoint" checked={f.usePooled} onChange={set('usePooled')} hint="Migrations and session features always use the direct port." />
            {f.usePooled && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field name="Pooled port" type="number" value={f.pooledPort} onChange={set('pooledPort')} required />
                <Choice name="Pooler mode" value={f.poolerMode} onChange={set('poolerMode')} options={POOLER} />
              </div>
            )}
          </>
        )}
        {step === 3 && (
          <>
            <p className="text-sm text-muted-foreground">Connects with a read-only transaction. Nothing in the database is created, changed or migrated.</p>
            <Button variant="secondary" onClick={runTest} loading={busy}>{test ? 'Test again' : 'Test connection'}</Button>
            {test && !test.ok && <Notice>{test.error.message}</Notice>}
            {test?.ok && (
              <Notice tone="success">
                Connected to {test.target} in {ms(p.connectLatencyMs)}.
                {test.pooled && (test.pooled.ok ? ` Pooled endpoint answered in ${ms(test.pooled.latencyMs)}.` : ` Pooled endpoint failed: ${test.pooled.error.message}`)}
              </Notice>
            )}
          </>
        )}
        {step === 4 && p && (
          <>
            <Facts
              items={[
                ['PostgreSQL', p.serverVersion],
                ['Signed in as', `${p.currentUser}${p.isSuperuser ? ' (superuser)' : ''}`],
                ['Can create objects', p.canCreateInDatabase ? 'Yes' : 'No'],
                ['TLS in use', p.sslInUse === null ? 'Not reported by the provider' : p.sslInUse ? 'Yes' : 'No'],
                ['Schema', <span key="s"><Status value={p.schema.status} /> {p.schema.appliedCount} migrations · {p.schema.tableCount} tables</span>],
                ['Size', bytes(p.sizeBytes)],
                ['Connections', `${num(p.activeConnections + p.idleConnections)} open of ${num(p.maxConnections)}`],
                ['Role', p.inRecovery ? 'Read replica' : 'Primary'],
              ]}
            />
            {p.schema.status === 'BEHIND' && <Notice tone="info">{p.schema.missing} migrations are missing. They are not applied automatically.</Notice>}
            {p.schema.status === 'EMPTY' && <Notice tone="info">The database is empty. Migrations are not applied automatically.</Notice>}
            {p.warnings.map((w: string) => <Notice key={w}>{w}</Notice>)}
          </>
        )}
        {step === 5 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="Display name" value={f.name} onChange={set('name')} placeholder="Mumbai shard 1" required />
            <Choice name="Purpose" value={f.purpose} onChange={set('purpose')} options={PURPOSES} />
            <Field name="Region" value={f.region} onChange={set('region')} placeholder="Mumbai, India" />
            <Field name="Max connections" type="number" value={f.poolMaxConnections} onChange={set('poolMaxConnections')} hint="Starting value; not a verified provider limit." />
            <Field name="Workspace capacity" type="number" value={f.workspaceCapacity} onChange={set('workspaceCapacity')} hint="Empty for no limit" />
            <Field name="Storage capacity (GB)" type="number" value={f.storageCapacityGb} onChange={set('storageCapacityGb')} hint="Empty for no limit" />
          </div>
        )}
        {step === 6 && (
          <>
            <Facts
              items={[
                ['Provider', provider?.name],
                ['Address', test?.target],
                ['TLS', label(f.sslMode)],
                ['Pooled endpoint', f.usePooled ? `Port ${f.pooledPort} · ${label(f.poolerMode)}` : 'None'],
                ['Name', f.name],
                ['Purpose', label(f.purpose)],
                ['Region', f.region || '—'],
                ['Capacity', `${f.workspaceCapacity || 'No'} workspace limit · ${f.storageCapacityGb ? `${f.storageCapacityGb} GB` : 'no storage limit'}`],
              ]}
            />
            <Field name="Reason" rows={2} value={f.reason} onChange={set('reason')} hint="Saved in the audit log. At least 5 characters." required />
            <p className="text-xs text-muted-foreground">The connection is tested again on save. The password is encrypted on the server and never shown again.</p>
          </>
        )}
        {err && <Notice>{err}</Notice>}
      </div>
      <div className="mt-6 flex justify-between gap-2">
        <Button variant="secondary" onClick={() => (step ? setStep(step - 1) : onClose())} disabled={busy}>{step ? 'Back' : 'Cancel'}</Button>
        {step < STEPS.length - 1 ? (
          <Button onClick={() => { setErr(null); setStep(step + 1); }} disabled={!canNext || busy}>Next</Button>
        ) : (
          <Button onClick={save} loading={busy} disabled={!canNext}>Save database</Button>
        )}
      </div>
    </Modal>
  );
}
