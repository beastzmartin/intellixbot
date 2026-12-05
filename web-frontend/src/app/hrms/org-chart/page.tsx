'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Plus,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsApi, type HrmsOrgStructure, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import {
  EmployeeCodeTag,
  EmployeeStatusBadge,
  HrmsAccessBanner,
  HrmsPageHeader,
} from '@/components/hrms/HrmsShell';
import { cn } from '@/lib/utils';

type OrgTab = 'chart' | 'departments' | 'units';

function OrgTreeNode({
  node,
  depth = 0,
  query,
  expandedAll,
}: {
  node: any;
  depth?: number;
  query: string;
  expandedAll: boolean;
}) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    setOpen(expandedAll);
  }, [expandedAll]);

  const hasChildren = Array.isArray(node.children) && node.children.length > 0;
  const matched =
    query.trim().length > 0 &&
    (node.fullName?.toLowerCase().includes(query.toLowerCase()) ||
      node.employeeCode?.toLowerCase().includes(query.toLowerCase()) ||
      node.designation?.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className={cn(depth > 0 && 'ml-6 border-l border-border pl-4')}>
      <div
        className={cn(
          'my-2 flex flex-col gap-2 rounded-xl border bg-surface p-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between',
          matched ? 'border-primary bg-primary/5' : 'border-border hover:border-border-strong',
        )}
      >
        <div className="flex items-start gap-2.5 min-w-0">
          {hasChildren ? (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-label={open ? 'Collapse direct reports' : 'Expand direct reports'}
              className="mt-0.5 rounded p-0.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            >
              {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          ) : (
            <span className="mt-1.5 ml-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-border-strong" />
          )}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/hrms/employees/${node.id}`} className="text-sm font-medium text-foreground hover:text-primary-ink hover:underline">
                {node.fullName}
              </Link>
              <EmployeeCodeTag code={node.employeeCode} />
              <EmployeeStatusBadge status={node.status} />
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {node.designation || 'No designation'}
              {node.department ? ` · ${node.department.name}` : ''}
              {node.branch ? ` · ${node.branch.name}` : ''}
              {node.jobGrade ? ` · ${node.jobGrade.code}` : ''}
            </p>
            {node.secondaryManager && (
              <p className="mt-1 inline-flex items-center gap-1 rounded border border-dashed border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">
                <GitBranch className="h-3 w-3" strokeWidth={1.5} />
                <span>Secondary manager: {node.secondaryManager.fullName}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
          {hasChildren && (
            <span className="rounded-md bg-muted/70 px-2 py-0.5 font-mono text-[11px]">
              {node.directReportCount} {node.directReportCount === 1 ? 'report' : 'reports'}
            </span>
          )}
          <Link href={`/hrms/employees/${node.id}`} className="text-primary-ink hover:underline">
            Profile
          </Link>
        </div>
      </div>

      {hasChildren && open && (
        <div>
          {node.children.map((child: any) => (
            <OrgTreeNode key={child.id} node={child} depth={depth + 1} query={query} expandedAll={expandedAll} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function HrmsOrgChartPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [chart, setChart] = useState<any | null>(null);
  const [structure, setStructure] = useState<HrmsOrgStructure | null>(null);
  const [tab, setTab] = useState<OrgTab>('chart');
  const [query, setQuery] = useState('');
  const [expandedAll, setExpandedAll] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Quick add unit form
  const [unitKind, setUnitKind] = useState<'legal-entities' | 'branches' | 'designations' | 'job-grades' | 'teams'>('branches');
  const [unitName, setUnitName] = useState('');
  const [unitCode, setUnitCode] = useState('');
  const [unitBusy, setUnitBusy] = useState(false);

  const canManage = subState?.access === 'FULL' && hasPermission('hrms.org.manage');

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const st = await hrmsApi.getStatus(activeWorkspaceId);
      setSubState(st);
      if (st.isPersonal || !st.available || st.access === 'BLOCKED') return;
      const [c, s] = await Promise.all([
        hrmsApi.getOrgChart(activeWorkspaceId),
        hrmsApi.getStructure(activeWorkspaceId),
      ]);
      setChart(c);
      setStructure(s);
    } catch (e: any) {
      setError(e?.message || 'Unable to load organization chart');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !unitName.trim()) return;
    setUnitBusy(true);
    setError(null);
    try {
      await hrmsApi.saveOrgUnit(activeWorkspaceId, unitKind, {
        name: unitName.trim(),
        code: unitCode.trim() || (unitKind === 'job-grades' ? unitName.trim().slice(0, 6).toUpperCase() : undefined),
      });
      setUnitName('');
      setUnitCode('');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Unable to create unit');
    } finally {
      setUnitBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-6">
      <HrmsPageHeader
        title="Organization chart & structure"
        subtitle="Reporting hierarchy, departments, branches, legal entities, designations, job grades, and teams"
      />

      <HrmsAccessBanner state={subState} />

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-surface px-4 py-3 text-sm text-destructive">{error}</div>
      )}

      {subState?.available && subState.access !== 'BLOCKED' && (
        <>
          <div className="border-b border-border">
            <div role="tablist" aria-label="Organization views" className="flex gap-1 overflow-x-auto">
              {([
                { key: 'chart', label: `Reporting hierarchy (${chart?.totalEmployees ?? 0})` },
                { key: 'departments', label: `Departments (${chart?.totalDepartments ?? 0})` },
                { key: 'units', label: 'Branches, entities, grades & teams' },
              ] as const).map((t) => {
                const selected = tab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTab(t.key)}
                    className={cn(
                      'relative shrink-0 px-3.5 py-2.5 text-sm font-medium transition-colors',
                      selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t.label}
                    {selected && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 border-b-2 border-primary" />}
                  </button>
                );
              })}
            </div>
          </div>

          {loading ? (
            <div className="space-y-3 rounded-xl border border-border bg-surface p-6">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 rounded-lg bg-muted/60" />
              ))}
            </div>
          ) : tab === 'chart' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Highlight person, ID, or designation"
                    className="h-9 w-full rounded-lg border border-input-border bg-input pl-9 pr-3 text-sm"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedAll(true)}
                    className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-hover"
                  >
                    Expand all
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandedAll(false)}
                    className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-hover"
                  >
                    Collapse all
                  </button>
                </div>
              </div>

              {(chart?.reportingTree || []).length === 0 ? (
                <div className="rounded-xl border border-dashed border-border bg-surface p-10 text-center">
                  <p className="text-sm font-medium text-foreground">No reporting structure yet</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Add employees in People Directory and assign primary or secondary managers to build the chart.
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-border bg-muted/20 p-4">
                  {chart.reportingTree.map((root: any) => (
                    <OrgTreeNode key={root.id} node={root} query={query} expandedAll={expandedAll} />
                  ))}
                </div>
              )}
            </div>
          ) : tab === 'departments' ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {(structure?.departments || []).length === 0 ? (
                <p className="col-span-full rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted-foreground">
                  No departments configured yet. Create departments from the Departments workspace section.
                </p>
              ) : (
                (structure?.departments || []).map((d: any) => (
                  <div key={d.id} className="rounded-xl border border-border bg-surface p-5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                        <h3 className="text-sm font-semibold text-foreground">{d.name}</h3>
                      </div>
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {d._count?.employees ?? 0} emp
                      </span>
                    </div>
                    {d.parentDepartment && (
                      <p className="mt-1 text-xs text-muted-foreground">Sub-department of {d.parentDepartment.name}</p>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">
                      Head: {d.manager?.displayName || 'Unassigned'}
                    </p>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {canManage && (
                <form onSubmit={handleAddUnit} className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface p-4">
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground">Unit type</label>
                    <select
                      value={unitKind}
                      onChange={(e) => setUnitKind(e.target.value as any)}
                      className="mt-1 h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                    >
                      <option value="branches">Branch</option>
                      <option value="legal-entities">Legal entity</option>
                      <option value="designations">Designation</option>
                      <option value="job-grades">Job grade</option>
                      <option value="teams">HR team</option>
                    </select>
                  </div>
                  <div className="flex-1 min-w-[200px]">
                    <label className="block text-xs font-medium text-muted-foreground">Name *</label>
                    <input
                      required
                      value={unitName}
                      onChange={(e) => setUnitName(e.target.value)}
                      placeholder="e.g. Bengaluru HQ / Staff Engineer / L5"
                      className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                    />
                  </div>
                  <div className="w-36">
                    <label className="block text-xs font-medium text-muted-foreground">Code</label>
                    <input
                      value={unitCode}
                      onChange={(e) => setUnitCode(e.target.value)}
                      placeholder="BLR-HQ"
                      className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={unitBusy}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
                  >
                    <Plus className="h-4 w-4" strokeWidth={1.5} />
                    <span>Add</span>
                  </button>
                </form>
              )}

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {([
                  { title: 'Legal entities', kind: 'legal-entities' as const, items: structure?.legalEntities || [] },
                  { title: 'Branches', kind: 'branches' as const, items: structure?.branches || [] },
                  { title: 'Designations', kind: 'designations' as const, items: structure?.designations || [] },
                  { title: 'Job grades', kind: 'job-grades' as const, items: structure?.jobGrades || [] },
                  { title: 'HR teams', kind: 'teams' as const, items: structure?.teams || [] },
                ]).map((section) => (
                  <section key={section.kind} className="rounded-xl border border-border bg-surface p-5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-medium text-foreground">{section.title}</h3>
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">{section.items.length}</span>
                    </div>
                    {section.items.length === 0 ? (
                      <p className="mt-3 text-xs text-muted-foreground">None configured yet.</p>
                    ) : (
                      <ul className="mt-3 divide-y divide-border">
                        {section.items.map((item: any) => (
                          <li key={item.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                            <div className="min-w-0">
                              <span className="font-medium text-foreground">{item.name}</span>
                              {item.code && (
                                <span className="ml-2 font-mono text-[11px] text-muted-foreground">{item.code}</span>
                              )}
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="inline-flex items-center gap-1 font-mono text-muted-foreground tabular-nums">
                                <Users className="h-3 w-3" />
                                {item._count?.employees ?? 0}
                              </span>
                              {canManage && (
                                <button
                                  type="button"
                                  aria-label={`Archive ${item.name}`}
                                  onClick={() => activeWorkspaceId && void hrmsApi.deleteOrgUnit(activeWorkspaceId, section.kind, item.id).then(load)}
                                  className="text-muted-foreground hover:text-destructive"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
