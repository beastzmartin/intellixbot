'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Database, Plus, RotateCcw, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyState, PageHero, PremiumPage, StatusPill, premiumCard } from '@/components/premium/kit';
import {
  resourcesApi,
  type ResourceFieldDefinition,
  type ResourceRecordType,
} from '@/lib/api/resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const FIELD_TYPES = [
  'TEXT',
  'LONG_TEXT',
  'NUMBER',
  'DECIMAL',
  'CURRENCY',
  'PERCENTAGE',
  'CHECKBOX',
  'BOOLEAN_YES_NO',
  'DATE',
  'DATETIME',
  'SINGLE_SELECT',
  'MULTI_SELECT',
  'EMAIL',
  'PHONE',
  'URL',
];

export default function RecordTypesAndSchemaPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission, refreshContext } = useWorkspace();
  const canManageTypes = Boolean(activeWorkspace?.isOwner) || hasPermission('records.types.manage');
  const canManageFields = Boolean(activeWorkspace?.isOwner) || hasPermission('records.fields.manage');

  const [types, setTypes] = useState<ResourceRecordType[]>([]);
  const [selectedScopeKind, setSelectedScopeKind] = useState<'RECORD_TYPE' | 'INVENTORY_ITEM' | 'INVENTORY_VARIANT'>('RECORD_TYPE');
  const [selectedTypeId, setSelectedTypeId] = useState<string>('');
  const [fields, setFields] = useState<ResourceFieldDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [typeModalOpen, setTypeModalOpen] = useState(false);
  const [singularName, setSingularName] = useState('');
  const [pluralName, setPluralName] = useState('');
  const [codePrefix, setCodePrefix] = useState('REC');
  const [enableHierarchy, setEnableHierarchy] = useState(false);

  const [fieldModalOpen, setFieldModalOpen] = useState(false);
  const [fieldLabel, setFieldLabel] = useState('');
  const [fieldType, setFieldType] = useState('TEXT');
  const [fieldRequired, setFieldRequired] = useState(false);
  const [fieldRegex, setFieldRegex] = useState('');
  const [fieldOptionsCsv, setFieldOptionsCsv] = useState('');
  const [fieldViewRoles, setFieldViewRoles] = useState('');

  const loadAll = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const rts = await resourcesApi.listRecordTypes(activeWorkspaceId, true);
      setTypes(rts);
      const activeFirst = rts.find((r) => r.status === 'ACTIVE')?.id || rts[0]?.id || '';
      setSelectedTypeId((prev) => (prev && rts.some((r) => r.id === prev) ? prev : activeFirst));
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to load schema registry.' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  const loadFields = useCallback(async () => {
    if (!activeWorkspaceId) return;
    if (selectedScopeKind === 'RECORD_TYPE' && !selectedTypeId) {
      setFields([]);
      return;
    }
    try {
      const f = await resourcesApi.listFields(activeWorkspaceId, {
        scopeKind: selectedScopeKind,
        recordTypeId: selectedScopeKind === 'RECORD_TYPE' ? selectedTypeId : undefined,
      });
      setFields(f);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to load fields.' });
    }
  }, [activeWorkspaceId, selectedScopeKind, selectedTypeId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    void loadFields();
  }, [loadFields]);

  const handleCreateType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      const created = await resourcesApi.createRecordType(activeWorkspaceId, {
        singularName: singularName.trim(),
        pluralName: pluralName.trim(),
        codePrefix: codePrefix.trim().toUpperCase(),
        enableHierarchy,
      });
      setTypeModalOpen(false);
      setSingularName('');
      setPluralName('');
      await Promise.all([loadAll(), refreshContext()]);
      setSelectedTypeId(created.id);
      setStatusMsg({ type: 'success', text: `Created record type "${created.pluralName}".` });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to create record type.' });
    }
  };

  const handleCreateField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      const options =
        fieldType === 'SINGLE_SELECT' || fieldType === 'MULTI_SELECT'
          ? fieldOptionsCsv
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
              .map((label) => ({
                key: label.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
                label,
                isActive: true,
              }))
          : undefined;
      const viewRoleKeys = fieldViewRoles
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      await resourcesApi.createField(activeWorkspaceId, {
        scopeKind: selectedScopeKind,
        recordTypeId: selectedScopeKind === 'RECORD_TYPE' ? selectedTypeId : undefined,
        label: fieldLabel.trim(),
        fieldType,
        isRequired: fieldRequired,
        config: fieldRegex.trim() ? { pattern: fieldRegex.trim() } : undefined,
        options,
        viewRoleKeys: viewRoleKeys.length > 0 ? viewRoleKeys : undefined,
      });
      setFieldModalOpen(false);
      setFieldLabel('');
      setFieldRegex('');
      setFieldOptionsCsv('');
      setFieldViewRoles('');
      await loadFields();
      setStatusMsg({ type: 'success', text: 'Custom field added safely.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to create field (check regex safety or uniqueness).' });
    }
  };

  return (
    <PremiumPage>
        <PageHero
          icon={Settings2}
          tone="primary"
          crumbs={[{ label: 'Records', href: '/records' }, { label: 'Types & Custom Fields' }]}
          title="Record Types & Schema Builder"
          description="Define entity schemas, numbering prefixes, ReDoS-safe regex validation, and role-restricted field visibility."
          actions={
            canManageTypes ? (
              <Button size="sm" onClick={() => setTypeModalOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span>New Record Type</span>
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

        {loading ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className={`${premiumCard} p-4 space-y-3 lg:col-span-5`}>
              <h2 className="text-sm font-semibold text-foreground">Workspace Record Types</h2>
              {types.length === 0 ? (
                <EmptyState icon={Database} title="No Record Types" description="Create a custom entity schema." />
              ) : (
                <div className="space-y-2">
                  {types.map((rt) => (
                    <div
                      key={rt.id}
                      className={`rounded-xl border p-3 flex items-center justify-between gap-2 ${
                        selectedScopeKind === 'RECORD_TYPE' && selectedTypeId === rt.id
                          ? 'border-primary bg-primary/5'
                          : 'border-border bg-background'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedScopeKind('RECORD_TYPE');
                          setSelectedTypeId(rt.id);
                        }}
                        className="text-left flex-1"
                      >
                        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                          <span>{rt.pluralName}</span>
                          <Badge variant="outline">{rt.codePrefix}-0001</Badge>
                          <StatusPill tone={rt.status === 'ACTIVE' ? 'success' : 'neutral'}>{rt.status}</StatusPill>
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          key: {rt.key} · {rt._count?.records ?? 0} records
                        </div>
                      </button>
                      {canManageTypes && (
                        rt.status === 'ACTIVE' ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Archive ${rt.pluralName}`}
                            onClick={async () => {
                              if (!activeWorkspaceId) return;
                              await resourcesApi.archiveRecordType(activeWorkspaceId, rt.id);
                              await Promise.all([loadAll(), refreshContext()]);
                            }}
                          >
                            <Archive className="h-3.5 w-3.5" />
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Restore ${rt.pluralName}`}
                            onClick={async () => {
                              if (!activeWorkspaceId) return;
                              await resourcesApi.restoreRecordType(activeWorkspaceId, rt.id);
                              await Promise.all([loadAll(), refreshContext()]);
                            }}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </Button>
                        )
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className={`${premiumCard} p-4 space-y-4 lg:col-span-7`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">Custom Field Schema</h2>
                  <p className="text-[11px] text-muted-foreground">
                    Supports schema evolution and per-role visibility controls.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Field target scope"
                    value={selectedScopeKind}
                    onChange={(e) => setSelectedScopeKind(e.target.value as any)}
                    className="h-8 rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground"
                  >
                    <option value="RECORD_TYPE">Selected Record Type</option>
                    <option value="INVENTORY_ITEM">Inventory Items</option>
                    <option value="INVENTORY_VARIANT">Inventory Variants</option>
                  </select>
                  {canManageFields && (
                    <Button size="sm" onClick={() => setFieldModalOpen(true)}>
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Field</span>
                    </Button>
                  )}
                </div>
              </div>

              {fields.length === 0 ? (
                <EmptyState icon={Settings2} title="No custom fields yet" description="Add structured fields for this entity." />
              ) : (
                <div className="space-y-2">
                  {fields.map((f) => (
                    <div key={f.id} className="rounded-xl border border-border bg-background p-3 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="flex items-center gap-2 font-semibold text-foreground">
                          <span>{f.label}</span>
                          <Badge variant="outline">{f.fieldType}</Badge>
                          {f.isRequired && <Badge variant="warning">Required</Badge>}
                          {f.viewRoleKeys && <Badge variant="secondary">Role Restricted</Badge>}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          key: <span className="font-mono">{f.key}</span> · {f.populatedCount ?? 0} populated values
                        </div>
                      </div>
                      {canManageFields && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Archive field ${f.label}`}
                          onClick={async () => {
                            if (!activeWorkspaceId) return;
                            await resourcesApi.archiveField(activeWorkspaceId, f.id);
                            await loadFields();
                          }}
                        >
                          <Archive className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <Dialog open={typeModalOpen} onClose={() => setTypeModalOpen(false)} title="Create Record Type">
          <form onSubmit={handleCreateType} className="space-y-3">
            <Input label="Singular Name" required value={singularName} onChange={(e) => setSingularName(e.target.value)} placeholder="e.g. Vendor" />
            <Input label="Plural Name" required value={pluralName} onChange={(e) => setPluralName(e.target.value)} placeholder="e.g. Vendors" />
            <Input label="Number Prefix" required value={codePrefix} onChange={(e) => setCodePrefix(e.target.value)} maxLength={12} placeholder="VND" />
            <label className="flex items-center gap-2 text-xs text-foreground">
              <input type="checkbox" checked={enableHierarchy} onChange={(e) => setEnableHierarchy(e.target.checked)} />
              <span>Allow parent/child record hierarchy</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setTypeModalOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm">Create Type</Button>
            </div>
          </form>
        </Dialog>

        <Dialog open={fieldModalOpen} onClose={() => setFieldModalOpen(false)} title="Add Custom Field">
          <form onSubmit={handleCreateField} className="space-y-3">
            <Input label="Field Label" required value={fieldLabel} onChange={(e) => setFieldLabel(e.target.value)} placeholder="e.g. GSTIN or Contract Tier" />
            <div className="space-y-1.5">
              <label htmlFor="field-type-select" className="block text-xs font-medium text-foreground">Field Type</label>
              <select
                id="field-type-select"
                value={fieldType}
                onChange={(e) => setFieldType(e.target.value)}
                className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
              >
                {FIELD_TYPES.map((ft) => <option key={ft} value={ft}>{ft}</option>)}
              </select>
            </div>
            {(fieldType === 'SINGLE_SELECT' || fieldType === 'MULTI_SELECT') && (
              <Input
                label="Options (comma-separated)"
                value={fieldOptionsCsv}
                onChange={(e) => setFieldOptionsCsv(e.target.value)}
                placeholder="Gold, Silver, Bronze"
              />
            )}
            <Input
              label="Regex Pattern (optional, ReDoS checked)"
              value={fieldRegex}
              onChange={(e) => setFieldRegex(e.target.value)}
              placeholder="^[A-Z0-9-]+$"
            />
            <Input
              label="Allowed View Role Keys (comma-separated, blank = all)"
              value={fieldViewRoles}
              onChange={(e) => setFieldViewRoles(e.target.value)}
              placeholder="OWNER, ADMIN"
            />
            <label className="flex items-center gap-2 text-xs text-foreground">
              <input type="checkbox" checked={fieldRequired} onChange={(e) => setFieldRequired(e.target.checked)} />
              <span>Required field</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setFieldModalOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm">Create Field</Button>
            </div>
          </form>
        </Dialog>
      </PremiumPage>
  );
}
