'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { Archive, Link2, Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/Skeleton';
import { PageHero, PremiumPage, StatusPill, premiumCard } from '@/components/premium/kit';
import { resourcesApi, type ResourceRecord } from '@/lib/api/resources.api';
import { RecordTasksCard } from '@/components/records/RecordTasksCard';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function RecordDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canUpdate = Boolean(activeWorkspace?.isOwner) || hasPermission('records.update');
  const canDelete = Boolean(activeWorkspace?.isOwner) || hasPermission('records.delete');
  const canRel = Boolean(activeWorkspace?.isOwner) || hasPermission('records.relationships.manage');

  const [record, setRecord] = useState<ResourceRecord | null>(null);
  const [candidates, setCandidates] = useState<ResourceRecord[]>([]);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [status, setStatus] = useState<'DRAFT' | 'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [fieldEdits, setFieldEdits] = useState<Record<string, string>>({});
  const [relTargetId, setRelTargetId] = useState('');
  const [relType, setRelType] = useState('RELATED_TO');
  const [relCardinality, setRelCardinality] = useState<'ONE_TO_ONE' | 'ONE_TO_MANY' | 'MANY_TO_MANY'>('MANY_TO_MANY');
  const [relHierarchy, setRelHierarchy] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadRecord = useCallback(async () => {
    if (!activeWorkspaceId || !params?.id) return;
    setLoading(true);
    try {
      const [rec, listRes] = await Promise.all([
        resourcesApi.getRecord(activeWorkspaceId, params.id),
        resourcesApi.listRecords(activeWorkspaceId, { limit: 50 }),
      ]);
      setRecord(rec);
      setTitle(rec.title);
      setSummary(rec.summary || '');
      if (rec.status === 'DRAFT' || rec.status === 'ACTIVE' || rec.status === 'INACTIVE') {
        setStatus(rec.status);
      }
      const nextVals: Record<string, string> = {};
      for (const fv of rec.fieldValues || []) {
        nextVals[fv.fieldKey] = fv.rawValue ?? (fv.typedValue != null ? String(fv.typedValue) : '');
      }
      setFieldEdits(nextVals);
      setCandidates(listRes.items.filter((x) => x.id !== rec.id));
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to load record.' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, params?.id]);

  useEffect(() => {
    void loadRecord();
  }, [loadRecord]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !record) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await resourcesApi.updateRecord(activeWorkspaceId, record.id, {
        title: title.trim(),
        summary: summary.trim() || undefined,
        status,
        fieldValues: fieldEdits,
        expectedVersion: record.version,
      });
      await loadRecord();
      setStatusMsg({ type: 'success', text: 'Record updated.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Failed to update record.' });
    } finally {
      setSaving(false);
    }
  };

  const handleAddRelationship = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !record || !relTargetId) return;
    setStatusMsg(null);
    try {
      await resourcesApi.addRelationship(activeWorkspaceId, record.id, {
        relationshipType: relType,
        targetRecordId: relTargetId,
        cardinalityMode: relCardinality,
        isHierarchical: relHierarchy,
      });
      setRelTargetId('');
      await loadRecord();
      setStatusMsg({ type: 'success', text: 'Relationship linked cleanly.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to link records.' });
    }
  };

  return (
    <PremiumPage>
        {loading || !record ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : (
          <>
            <PageHero
              crumbs={[
                { label: 'Records', href: '/records' },
                { label: record.recordType?.pluralName || 'Records', href: '/records' },
                { label: record.recordNumber },
              ]}
              title={record.title}
              description={`${record.recordType?.singularName || 'Record'} · ${record.recordNumber}`}
              meta={
                <>
                  <StatusPill tone={record.status === 'ACTIVE' ? 'success' : 'neutral'}>{record.status}</StatusPill>
                  <Badge variant="outline">v{record.version}</Badge>
                </>
              }
              actions={
                canDelete ? (
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={async () => {
                      if (!activeWorkspaceId) return;
                      await resourcesApi.archiveRecord(activeWorkspaceId, record.id);
                      router.push('/records');
                    }}
                  >
                    <Archive className="h-3.5 w-3.5" />
                    <span>Archive</span>
                  </Button>
                ) : undefined
              }
            />

            {statusMsg && (
              <div
                role="status"
                aria-live="polite"
                className={`rounded-xl border px-4 py-3 text-xs font-medium ${
                  statusMsg.type === 'success'
                    ? 'border-success/25 bg-success/10 text-success-ink'
                    : 'border-destructive/25 bg-destructive/10 text-destructive-ink'
                }`}
              >
                {statusMsg.text}
              </div>
            )}

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <form onSubmit={handleSave} className={`${premiumCard} p-5 space-y-4 lg:col-span-7`}>
                <h2 className="text-sm font-semibold text-foreground">Core &amp; Custom Fields</h2>
                <Input label="Title" disabled={!canUpdate} value={title} onChange={(e) => setTitle(e.target.value)} />
                <Input label="Summary" disabled={!canUpdate} value={summary} onChange={(e) => setSummary(e.target.value)} />
                <div className="space-y-1.5">
                  <label htmlFor="rec-status-select" className="block text-xs font-medium text-foreground">Status</label>
                  <select
                    id="rec-status-select"
                    disabled={!canUpdate}
                    value={status}
                    onChange={(e) => setStatus(e.target.value as any)}
                    className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="DRAFT">Draft</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>

                {(record.fieldValues || []).length > 0 && (
                  <div className="space-y-2.5 border-t border-border/70 pt-3">
                    <div className="text-xs font-semibold text-foreground">Custom Fields</div>
                    {record.fieldValues!.map((fv) => (
                      <Input
                        key={fv.id}
                        label={`${fv.label || fv.fieldKey} (${fv.fieldType})`}
                        disabled={!canUpdate || fv.canEdit === false}
                        value={fieldEdits[fv.fieldKey] || ''}
                        onChange={(e) => setFieldEdits((prev) => ({ ...prev, [fv.fieldKey]: e.target.value }))}
                      />
                    ))}
                  </div>
                )}

                {canUpdate && (
                  <Button type="submit" size="sm" loading={saving}>
                    <Save className="h-3.5 w-3.5" />
                    <span>Save Changes</span>
                  </Button>
                )}
              </form>

              <div className={`${premiumCard} p-5 space-y-4 lg:col-span-5`}>
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Link2 className="h-4 w-4 text-primary-ink" />
                  <h2>Relationships &amp; Hierarchy</h2>
                </div>

                <div className="space-y-2 text-xs">
                  {(record.outgoingRelations || []).map((rel) => (
                    <div key={rel.id} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2">
                      <div>
                        <Badge variant="outline" className="mr-1.5">{rel.relationshipType}</Badge>
                        <Link href={`/records/${rel.targetRecordId}`} className="font-medium text-primary-ink hover:underline">
                          {rel.targetRecord?.recordNumber} {rel.targetRecord?.title}
                        </Link>
                      </div>
                      {canRel && (
                        <button
                          type="button"
                          aria-label="Remove relationship"
                          onClick={async () => {
                            if (!activeWorkspaceId) return;
                            await resourcesApi.removeRelationship(activeWorkspaceId, rel.id);
                            await loadRecord();
                          }}
                          className="text-muted-foreground hover:text-destructive-ink"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  {(record.incomingRelations || []).map((rel) => (
                    <div key={rel.id} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2">
                      <div>
                        <Badge variant="secondary" className="mr-1.5">Inbound {rel.relationshipType}</Badge>
                        <Link href={`/records/${rel.sourceRecordId}`} className="font-medium text-primary-ink hover:underline">
                          {rel.sourceRecord?.recordNumber} {rel.sourceRecord?.title}
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>

                {canRel && (
                  <form onSubmit={handleAddRelationship} className="space-y-2.5 border-t border-border/70 pt-3">
                    <div className="text-xs font-semibold text-foreground">Add Typed Link</div>
                    <select
                      aria-label="Target record"
                      required
                      value={relTargetId}
                      onChange={(e) => setRelTargetId(e.target.value)}
                      className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
                    >
                      <option value="">Select target record...</option>
                      {candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.recordNumber} — {c.title}
                        </option>
                      ))}
                    </select>
                    <div className="grid grid-cols-2 gap-2">
                      <Input label="Relation Type" value={relType} onChange={(e) => setRelType(e.target.value)} />
                      <div className="space-y-1.5">
                        <label htmlFor="rel-card" className="block text-xs font-medium text-foreground">Cardinality</label>
                        <select
                          id="rel-card"
                          value={relCardinality}
                          onChange={(e) => setRelCardinality(e.target.value as any)}
                          className="h-9 w-full rounded-lg border border-input-border bg-input px-2 text-xs text-foreground"
                        >
                          <option value="MANY_TO_MANY">Many-to-Many</option>
                          <option value="ONE_TO_MANY">One-to-Many</option>
                          <option value="ONE_TO_ONE">One-to-One</option>
                        </select>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-foreground">
                      <input type="checkbox" checked={relHierarchy} onChange={(e) => setRelHierarchy(e.target.checked)} />
                      <span>Enforce cycle-safe hierarchical link</span>
                    </label>
                    <Button type="submit" size="sm">Link Record</Button>
                  </form>
                )}
              </div>
            </div>
            {activeWorkspaceId && <RecordTasksCard workspaceId={activeWorkspaceId} recordId={record.id} />}
          </>
        )}
      </PremiumPage>
  );
}
