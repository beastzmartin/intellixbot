'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BookmarkPlus,
  Database,
  Download,
  GitMerge,
  Plus,
  Search,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  EmptyState,
  PageHero,
  PremiumPage,
  SegmentedTabs,
  StatCard,
  StatusPill,
  premiumCard,
} from '@/components/premium/kit';
import { triggerBrowserBlobDownload } from '@/lib/api/client';
import {
  resourcesApi,
  type DuplicateGroup,
  type ResourceFieldDefinition,
  type ResourceRecord,
  type ResourceRecordType,
  type ResourceSavedView,
} from '@/lib/api/resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function RecordsWorkspacePage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canCreate = Boolean(activeWorkspace?.isOwner) || hasPermission('records.create');
  const canManageTypes = Boolean(activeWorkspace?.isOwner) || hasPermission('records.types.manage');
  const canImport = Boolean(activeWorkspace?.isOwner) || hasPermission('records.import');
  const canExport = Boolean(activeWorkspace?.isOwner) || hasPermission('records.export');
  const canMerge = Boolean(activeWorkspace?.isOwner) || hasPermission('records.merge');

  const [recordTypes, setRecordTypes] = useState<ResourceRecordType[]>([]);
  const [selectedTypeId, setSelectedTypeId] = useState<string>('');
  const [fields, setFields] = useState<ResourceFieldDefinition[]>([]);
  const [records, setRecords] = useState<ResourceRecord[]>([]);
  const [views, setViews] = useState<ResourceSavedView[]>([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newExternalCode, setNewExternalCode] = useState('');
  const [newCustomValues, setNewCustomValues] = useState<Record<string, string>>({});

  const [dupOpen, setDupOpen] = useState(false);
  const [dupGroups, setDupGroups] = useState<DuplicateGroup[]>([]);
  const [loadingDups, setLoadingDups] = useState(false);

  const selectedType = useMemo(
    () => recordTypes.find((rt) => rt.id === selectedTypeId) || recordTypes[0] || null,
    [recordTypes, selectedTypeId],
  );

  const loadTypesAndViews = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const [rts, savedViews] = await Promise.all([
        resourcesApi.listRecordTypes(activeWorkspaceId),
        resourcesApi.listSavedViews(activeWorkspaceId, 'RECORDS').catch(() => []),
      ]);
      setRecordTypes(rts);
      setViews(savedViews);
      if (rts.length > 0 && (!selectedTypeId || !rts.some((r) => r.id === selectedTypeId))) {
        setSelectedTypeId(rts[0].id);
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to load record types.' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, selectedTypeId]);

  const loadRecordsForType = useCallback(async () => {
    if (!activeWorkspaceId || !selectedType?.id) {
      setRecords([]);
      setFields([]);
      setTotalRecords(0);
      return;
    }
    try {
      const [recRes, fieldRes] = await Promise.all([
        resourcesApi.listRecords(activeWorkspaceId, {
          recordTypeId: selectedType.id,
          search: search.trim() || undefined,
          status: statusFilter || undefined,
          limit: 50,
        }),
        resourcesApi.listFields(activeWorkspaceId, {
          scopeKind: 'RECORD_TYPE',
          recordTypeId: selectedType.id,
        }),
      ]);
      setRecords(recRes.items);
      setTotalRecords(recRes.total);
      setFields(fieldRes);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to load records.' });
    }
  }, [activeWorkspaceId, selectedType?.id, search, statusFilter]);

  useEffect(() => {
    void loadTypesAndViews();
  }, [loadTypesAndViews]);

  useEffect(() => {
    void loadRecordsForType();
  }, [loadRecordsForType]);

  const handleCreateRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !selectedType) return;
    setCreating(true);
    setStatusMsg(null);
    try {
      const fieldValues: Record<string, string> = {};
      for (const [k, v] of Object.entries(newCustomValues)) {
        if (v !== '') fieldValues[k] = v;
      }
      await resourcesApi.createRecord(activeWorkspaceId, {
        recordTypeId: selectedType.id,
        title: newTitle.trim(),
        summary: newSummary.trim() || undefined,
        primaryEmail: newEmail.trim() || undefined,
        primaryPhone: newPhone.trim() || undefined,
        externalCode: newExternalCode.trim() || undefined,
        fieldValues,
      });
      setCreateOpen(false);
      setNewTitle('');
      setNewSummary('');
      setNewEmail('');
      setNewPhone('');
      setNewExternalCode('');
      setNewCustomValues({});
      await loadRecordsForType();
      setStatusMsg({ type: 'success', text: `${selectedType.singularName} created successfully.` });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to create record.' });
    } finally {
      setCreating(false);
    }
  };

  const handleExport = async (format: 'csv' | 'xlsx') => {
    if (!activeWorkspaceId || !selectedType) return;
    setStatusMsg(null);
    try {
      const { blob, filename } = await resourcesApi.exportRecords(activeWorkspaceId, selectedType.id, format);
      triggerBrowserBlobDownload(blob, filename || `${selectedType.key}-export.${format}`);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Export failed.' });
    }
  };

  const handleDetectDuplicates = async () => {
    if (!activeWorkspaceId || !selectedType) return;
    setDupOpen(true);
    setLoadingDups(true);
    try {
      const res = await resourcesApi.detectDuplicates(activeWorkspaceId, selectedType.id);
      setDupGroups(res.groups || []);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Duplicate scan unavailable.' });
      setDupOpen(false);
    } finally {
      setLoadingDups(false);
    }
  };

  const handleMergePair = async (primaryId: string, duplicateId: string) => {
    if (!activeWorkspaceId) return;
    try {
      await resourcesApi.mergeRecords(activeWorkspaceId, { primaryRecordId: primaryId, duplicateRecordId: duplicateId });
      await Promise.all([handleDetectDuplicates(), loadRecordsForType()]);
      setStatusMsg({ type: 'success', text: 'Duplicate merged into primary record with audit preservation.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Merge failed.' });
    }
  };

  const handleSaveCurrentView = async () => {
    if (!activeWorkspaceId || !selectedType) return;
    const name = `${selectedType.pluralName} View (${views.length + 1})`;
    try {
      await resourcesApi.createSavedView(activeWorkspaceId, {
        scopeKind: 'RECORDS',
        recordTypeId: selectedType.id,
        name,
        visibility: 'WORKSPACE',
        filters: { search, status: statusFilter },
      });
      await loadTypesAndViews();
      setStatusMsg({ type: 'success', text: `Saved view "${name}".` });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to save view.' });
    }
  };

  return (
    <PremiumPage>
        <PageHero
          icon={Database}
          tone="primary"
          title={selectedType ? selectedType.pluralName : 'Universal Records'}
          description="Configured business entities, custom fields, relationships, deduplication, and sanitized bulk import/export."
          actions={
            <>
              {canManageTypes && (
                <Link href="/records/types">
                  <Button variant="outline" size="sm">
                    <Settings2 className="h-3.5 w-3.5" />
                    <span>Types &amp; Fields</span>
                  </Button>
                </Link>
              )}
              {canImport && (
                <Link href="/records/import">
                  <Button variant="outline" size="sm">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Bulk Import</span>
                  </Button>
                </Link>
              )}
              {canExport && selectedType && (
                <Button variant="outline" size="sm" onClick={() => void handleExport('csv')}>
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV</span>
                </Button>
              )}
              {canMerge && selectedType && (
                <Button variant="outline" size="sm" onClick={() => void handleDetectDuplicates()}>
                  <GitMerge className="h-3.5 w-3.5" />
                  <span>Find Duplicates</span>
                </Button>
              )}
              {canCreate && selectedType && (
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>New {selectedType.singularName}</span>
                </Button>
              )}
            </>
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

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Configured Record Types" value={recordTypes.length} icon={Database} tone="primary" />
          <StatCard label="Matching Records" value={totalRecords} icon={Database} tone="info" />
          <StatCard label="Custom Fields (Selected)" value={fields.length} icon={Settings2} tone="neutral" />
        </div>

        {loading ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : recordTypes.length === 0 ? (
          <EmptyState
            icon={Database}
            title="No record types configured yet"
            description="Create your first Record Type or run the 8-step setup wizard to seed industry entities."
            action={
              <Link href="/records/types">
                <Button size="sm">Create Record Type</Button>
              </Link>
            }
          />
        ) : (
          <>
            <SegmentedTabs
              label="Record Types"
              value={selectedType?.id || ''}
              onChange={(val) => setSelectedTypeId(val)}
              items={recordTypes.map((rt) => ({
                id: rt.id,
                label: rt.pluralName,
                count: rt._count?.records,
              }))}
            />

            <div className={`${premiumCard} p-4 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <input
                      aria-label="Search records"
                      placeholder="Search by number, title, email, code..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="h-9 w-full rounded-lg border border-input-border bg-input pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground"
                    />
                  </div>
                  <select
                    aria-label="Filter record status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="h-9 rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
                  >
                    <option value="">All Statuses</option>
                    <option value="ACTIVE">Active</option>
                    <option value="DRAFT">Draft</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {views
                    .filter((v) => !v.recordTypeId || v.recordTypeId === selectedType?.id)
                    .map((v) => {
                      let parsedFilters: any = {};
                      try {
                        parsedFilters = v.filtersJson ? JSON.parse(v.filtersJson) : {};
                      } catch {}
                      return (
                        <div key={v.id} className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2 py-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              setSearch(parsedFilters.search || '');
                              setStatusFilter(parsedFilters.status || '');
                            }}
                            className="font-medium text-foreground hover:text-primary-ink"
                          >
                            {v.name}
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete saved view ${v.name}`}
                            onClick={async () => {
                              if (!activeWorkspaceId) return;
                              await resourcesApi.deleteSavedView(activeWorkspaceId, v.id);
                              await loadTypesAndViews();
                            }}
                            className="text-muted-foreground hover:text-destructive-ink"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  <Button variant="ghost" size="sm" onClick={() => void handleSaveCurrentView()}>
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    <span>Save View</span>
                  </Button>
                </div>
              </div>

              {records.length === 0 ? (
                <EmptyState
                  icon={Database}
                  title={`No ${selectedType?.pluralName || 'records'} found`}
                  description="Adjust your filters or create a new record."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <caption className="sr-only">Workspace records table</caption>
                    <thead>
                      <tr className="border-b border-border text-muted-foreground">
                        <th scope="col" className="py-2.5 pr-3 font-medium">Number</th>
                        <th scope="col" className="py-2.5 pr-3 font-medium">Title</th>
                        <th scope="col" className="py-2.5 pr-3 font-medium">Contact / Code</th>
                        <th scope="col" className="py-2.5 pr-3 font-medium">Status</th>
                        <th scope="col" className="py-2.5 pr-3 font-medium">Custom Fields</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {records.map((rec) => (
                        <tr key={rec.id} className="hover:bg-muted/30">
                          <td className="py-3 pr-3 font-mono text-[11px] text-muted-foreground">{rec.recordNumber}</td>
                          <td className="py-3 pr-3 font-medium text-foreground">
                            <Link href={`/records/${rec.id}`} className="hover:text-primary-ink hover:underline">
                              {rec.title}
                            </Link>
                          </td>
                          <td className="py-3 pr-3 text-muted-foreground">
                            {rec.primaryEmail || rec.primaryPhone || rec.externalCode || '—'}
                          </td>
                          <td className="py-3 pr-3">
                            <StatusPill tone={rec.status === 'ACTIVE' ? 'success' : 'neutral'}>
                              {rec.status}
                            </StatusPill>
                          </td>
                          <td className="py-3 pr-3">
                            <div className="flex flex-wrap gap-1">
                              {(rec.fieldValues || []).slice(0, 3).map((fv) => (
                                <Badge key={fv.id} variant="outline">
                                  {fv.label || fv.fieldKey}: {String(fv.typedValue ?? fv.rawValue ?? '—')}
                                </Badge>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        <Dialog
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          title={`Create ${selectedType?.singularName || 'Record'}`}
          description="Typed custom fields are validated against workspace schemas."
        >
          <form onSubmit={handleCreateRecord} className="space-y-3.5">
            <Input
              label="Title"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={`Enter ${selectedType?.singularName || 'record'} name`}
            />
            <Input
              label="Summary / Notes"
              value={newSummary}
              onChange={(e) => setNewSummary(e.target.value)}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Input label="Email" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
              <Input label="Phone" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
              <Input label="External Code" value={newExternalCode} onChange={(e) => setNewExternalCode(e.target.value)} />
            </div>

            {fields.length > 0 && (
              <div className="space-y-2.5 border-t border-border/70 pt-3">
                <div className="text-xs font-semibold text-foreground">Custom Fields</div>
                {fields.map((f) => (
                  <Input
                    key={f.id}
                    label={`${f.label}${f.isRequired ? ' *' : ''} (${f.fieldType})`}
                    required={f.isRequired}
                    placeholder={f.placeholder || ''}
                    value={newCustomValues[f.key] || ''}
                    onChange={(e) =>
                      setNewCustomValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                    }
                  />
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" loading={creating}>
                Create
              </Button>
            </div>
          </form>
        </Dialog>

        <Dialog
          open={dupOpen}
          onClose={() => setDupOpen(false)}
          title="Potential Duplicate Records"
          description="Merge preserves audit logs, custom fields, and relationships."
          className="max-w-2xl"
        >
          {loadingDups ? (
            <Skeleton className="h-32 rounded-xl" />
          ) : dupGroups.length === 0 ? (
            <EmptyState
              icon={GitMerge}
              title="No duplicates found"
              description="All active records in this entity have unique normalized keys."
            />
          ) : (
            <div className="space-y-3">
              {dupGroups.map((g, idx) => (
                <div key={`${g.matchKey}-${idx}`} className="rounded-xl border border-border bg-background p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">
                      Match on {g.matchReason}: <span className="font-mono">{g.matchKey}</span>
                    </span>
                    <Badge variant="warning">{g.candidates.length} matches</Badge>
                  </div>
                  <div className="space-y-1.5">
                    {g.candidates.map((c, ci) => (
                      <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2">
                        <div>
                          <span className="font-mono text-[11px] text-muted-foreground mr-2">{c.recordNumber}</span>
                          <span className="font-medium text-foreground">{c.title}</span>
                        </div>
                        {ci > 0 && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleMergePair(g.candidates[0].id, c.id)}
                          >
                            Merge into {g.candidates[0].recordNumber}
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Dialog>
      </PremiumPage>
  );
}
