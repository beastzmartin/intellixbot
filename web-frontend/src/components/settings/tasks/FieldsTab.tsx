'use client';

import React, { useState, useEffect } from 'react';
import { Columns3, Plus, Archive, RotateCcw, Lock, Globe } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { WorkspaceTaskSettingsBundle } from '@/lib/api/task-settings.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { projectsApi } from '@/lib/api/projects.api';
import { workspacesApi } from '@/lib/api/workspaces.api';

interface FieldsTabProps {
  workspaceId: string;
  bundle: WorkspaceTaskSettingsBundle;
  onStatusChange: (status: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => void;
}

const CUSTOM_FIELD_TYPES = [
  { id: 'TEXT', label: 'Single-Line Text' },
  { id: 'LONG_TEXT', label: 'Multi-Line Description' },
  { id: 'NUMBER', label: 'Integer / Number' },
  { id: 'DECIMAL', label: 'Decimal' },
  { id: 'CURRENCY', label: 'Currency' },
  { id: 'PERCENTAGE', label: 'Percentage (%)' },
  { id: 'CHECKBOX', label: 'Checkbox' },
  { id: 'BOOLEAN_YES_NO', label: 'Yes / No Toggle' },
  { id: 'SINGLE_SELECT', label: 'Dropdown (Single Select)' },
  { id: 'MULTI_SELECT', label: 'Multi-Select Options' },
  { id: 'DATE', label: 'Date Picker' },
  { id: 'DATETIME', label: 'Date & Time' },
  { id: 'EMAIL', label: 'Email Address' },
  { id: 'PHONE', label: 'Phone Number' },
  { id: 'URL', label: 'Website URL' },
  { id: 'USER', label: 'User Reference' },
  { id: 'DEPARTMENT', label: 'Department Reference' },
  { id: 'PROJECT', label: 'Project Reference' },
  { id: 'CLIENT', label: 'Client Reference' },
  { id: 'FILE', label: 'File Attachment Metadata' },
  { id: 'RATING', label: 'Rating / Score (1-5 or 1-10)' },
  { id: 'DURATION', label: 'Duration (Minutes)' },
  { id: 'FORMULA', label: 'Calculated Formula' },
];

export function FieldsTab({ workspaceId, bundle, onStatusChange }: FieldsTabProps) {
  const canManage = bundle.capabilities?.canManageFields ?? false;

  const [fields, setFields] = useState<any[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [projects, setProjects] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);

  const [showModal, setShowModal] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [fieldType, setFieldType] = useState('TEXT');
  const [scopeType, setScopeType] = useState('WORKSPACE');
  const [scopeTargetId, setScopeTargetId] = useState('');
  const [optionsCsv, setOptionsCsv] = useState('');
  const [currencySymbol, setCurrencySymbol] = useState('$');
  const [formulaExpr, setFormulaExpr] = useState('');
  const [isRequired, setIsRequired] = useState(false);
  const [visibility, setVisibility] = useState<'INTERNAL' | 'CLIENT_SHARED'>('INTERNAL');
  const [showInQuickCreate, setShowInQuickCreate] = useState(true);
  const [showInTaskCard, setShowInTaskCard] = useState(false);

  const loadFields = async () => {
    const [list, projs, depts] = await Promise.all([
      tasksApi.getWorkspaceCustomFields(workspaceId, { includeArchived: showArchived }).catch(() => []),
      projectsApi.getProjects(workspaceId).catch(() => []),
      workspacesApi.getDepartments(workspaceId).catch(() => []),
    ]);
    setFields(list);
    setProjects(projs);
    setDepartments(depts);
  };

  useEffect(() => {
    loadFields();
  }, [workspaceId, showArchived]);

  const handleCreateField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const config: Record<string, any> = {};
    if (fieldType === 'SINGLE_SELECT' || fieldType === 'MULTI_SELECT') {
      config.options = optionsCsv
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (fieldType === 'CURRENCY') {
      config.symbol = currencySymbol || '$';
    }

    try {
      onStatusChange('saving');
      await tasksApi.createCustomField(workspaceId, {
        name: name.trim(),
        description: description.trim() || undefined,
        fieldType,
        configuration: Object.keys(config).length > 0 ? JSON.stringify(config) : undefined,
        scopeType,
        scopeIds: scopeType !== 'WORKSPACE' && scopeTargetId ? [scopeTargetId] : [],
        projectId: scopeType === 'PROJECT' && scopeTargetId ? scopeTargetId : undefined,
        isRequired,
        visibility,
        showInQuickCreate,
        showInTaskCard,
        formulaExpression: fieldType === 'FORMULA' ? formulaExpr : undefined,
      });
      setShowModal(false);
      setName('');
      setDescription('');
      setOptionsCsv('');
      setFormulaExpr('');
      await loadFields();
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'Failed to create custom field');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border">
        <div>
          <h2 className="text-base font-bold text-foreground">Custom Task Fields</h2>
          <p className="text-xs text-muted-foreground mt-1">
            Add structured metadata fields across tasks. Internal-only by default; archived fields preserve all historical task values.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            <span>Show archived</span>
          </label>
          {canManage && (
            <Button size="sm" onClick={() => setShowModal(true)} className="gap-1.5 text-xs">
              <Plus className="w-3.5 h-3.5" /> Add Field
            </Button>
          )}
        </div>
      </div>

      {fields.length === 0 ? (
        <div className="py-12 text-center border border-dashed border-border rounded-2xl bg-card text-xs text-muted-foreground space-y-3">
          <Columns3 className="w-7 h-7 mx-auto opacity-60" />
          <p className="font-medium text-sm text-foreground">No custom fields yet.</p>
          {canManage && (
            <Button size="sm" variant="outline" onClick={() => setShowModal(true)} className="gap-1.5">
              <Plus className="w-3.5 h-3.5" /> Add Field
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {fields.map((f) => (
            <div
              key={f.id}
              className={`p-4 rounded-2xl border border-border bg-card flex items-start justify-between gap-3 ${
                f.isArchived ? 'opacity-65' : ''
              }`}
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-foreground">{f.name}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {f.fieldType}
                  </Badge>
                  {f.isRequired && (
                    <Badge variant="warning" className="text-[10px]">
                      Required
                    </Badge>
                  )}
                  <Badge variant="secondary" className="text-[10px] gap-1">
                    {f.visibility === 'CLIENT_SHARED' ? (
                      <>
                        <Globe className="w-2.5 h-2.5" /> Client Shared
                      </>
                    ) : (
                      <>
                        <Lock className="w-2.5 h-2.5" /> Internal
                      </>
                    )}
                  </Badge>
                  {f.isArchived && (
                    <Badge variant="secondary" className="text-[10px]">
                      Archived
                    </Badge>
                  )}
                </div>
                {f.description && <p className="text-xs text-muted-foreground">{f.description}</p>}
                <p className="text-[11px] text-muted-foreground">
                  Scope: {f.scopeType || 'WORKSPACE'} • Quick Create: {f.showInQuickCreate ? 'Yes' : 'No'}
                </p>
              </div>

              {canManage && (
                <div className="flex items-center gap-1 shrink-0">
                  {f.isArchived ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-xs gap-1"
                      onClick={async () => {
                        await tasksApi.restoreCustomField(f.id);
                        loadFields();
                      }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Restore
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-xs text-muted-foreground hover:text-amber-500"
                      onClick={async () => {
                        await tasksApi.archiveCustomField(f.id);
                        loadFields();
                      }}
                      title="Archive (preserves historical task values)"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Add Field Dialog */}
      <Dialog open={showModal} onOpenChange={(o) => !o && setShowModal(false)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Custom Task Field</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateField} className="space-y-3 text-xs">
            <Input
              label="Field Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Story Points, Client Budget, Deployment Window"
              required
            />
            <Input
              label="Description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Field Type</label>
                <select
                  value={fieldType}
                  onChange={(e) => setFieldType(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
                >
                  {CUSTOM_FIELD_TYPES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Scope</label>
                <select
                  value={scopeType}
                  onChange={(e) => {
                    setScopeType(e.target.value);
                    setScopeTargetId('');
                  }}
                  className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
                >
                  <option value="WORKSPACE">Workspace-wide</option>
                  <option value="PROJECT">Specific Project</option>
                  <option value="DEPARTMENT">Specific Department</option>
                  <option value="TASK_TYPE">Task Type</option>
                </select>
              </div>
            </div>

            {scopeType === 'PROJECT' && (
              <select
                value={scopeTargetId}
                onChange={(e) => setScopeTargetId(e.target.value)}
                required
                className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
              >
                <option value="">Select project...</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}

            {scopeType === 'DEPARTMENT' && (
              <select
                value={scopeTargetId}
                onChange={(e) => setScopeTargetId(e.target.value)}
                required
                className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
              >
                <option value="">Select department...</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}

            {scopeType === 'TASK_TYPE' && (
              <select
                value={scopeTargetId}
                onChange={(e) => setScopeTargetId(e.target.value)}
                required
                className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
              >
                <option value="">Select task type...</option>
                {['TASK', 'BUG', 'FEATURE', 'STORY', 'MILESTONE', 'REQUEST'].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            )}

            {(fieldType === 'SINGLE_SELECT' || fieldType === 'MULTI_SELECT') && (
              <Input
                label="Options (comma-separated)"
                value={optionsCsv}
                onChange={(e) => setOptionsCsv(e.target.value)}
                placeholder="Low Risk, Medium Risk, High Risk"
                required
              />
            )}

            {fieldType === 'CURRENCY' && (
              <Input
                label="Currency Symbol"
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                placeholder="$"
              />
            )}

            {fieldType === 'FORMULA' && (
              <Input
                label="Formula Expression (use {fieldKey} placeholders)"
                value={formulaExpr}
                onChange={(e) => setFormulaExpr(e.target.value)}
                placeholder="{estimatedHours} * {rate}"
                required
              />
            )}

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="font-semibold block mb-1">Visibility</label>
                <select
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as any)}
                  className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
                >
                  <option value="INTERNAL">Internal Employees Only (Default)</option>
                  <option value="CLIENT_SHARED">Visible in Client Portal</option>
                </select>
              </div>
              <div className="space-y-1.5 pt-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isRequired}
                    onChange={(e) => setIsRequired(e.target.checked)}
                  />
                  <span>Mandatory required field</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showInQuickCreate}
                    onChange={(e) => setShowInQuickCreate(e.target.checked)}
                  />
                  <span>Show in task creation</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showInTaskCard}
                    onChange={(e) => setShowInTaskCard(e.target.checked)}
                  />
                  <span>Show on Kanban/Table cards</span>
                </label>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setShowModal(false)}>
                Cancel
              </Button>
              <Button type="submit">Create Field</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
