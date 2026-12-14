'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  Eye,
  GitBranch,
  History,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  AttendancePolicyAssignment,
  AttendancePolicyItem,
  AttendancePolicyMetadata,
  AttendancePolicySimulationResult,
  AttendancePolicyWaiver,
  hrApi,
  PolicyConflictItem,
} from '@/lib/api/hr.api';
import { Badge } from '@/components/ui/Badge';
import { TIMEZONE_NOT_LOADED, useAttendanceTimezone } from '@/lib/attendance/useAttendanceTimezone';
import { wallTimeToUtcIso } from '@/lib/attendance/wallTime';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { PolicyRuleEditor } from './PolicyRuleEditor';

interface AttendancePoliciesHubProps {
  workspaceId: string;
  canManage: boolean;
  fallbackTabContent: React.ReactNode;
}

const HUB_TABS = [
  { id: 'directory', label: 'Policies & Rules' },
  { id: 'hierarchy', label: 'Hierarchy & Conflicts' },
  { id: 'inspector', label: 'Inspector & Waivers' },
  { id: 'simulator', label: 'Simulator & Recalc' },
  { id: 'fallback', label: 'Workspace Defaults' },
] as const;

export function AttendancePoliciesHub({
  workspaceId,
  canManage,
  fallbackTabContent,
}: AttendancePoliciesHubProps) {
  const timezone = useAttendanceTimezone(workspaceId);
  const [tab, setTab] = useState<(typeof HUB_TABS)[number]['id']>('directory');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [policies, setPolicies] = useState<AttendancePolicyItem[]>([]);
  const [conflicts, setConflicts] = useState<PolicyConflictItem[]>([]);
  const [totalEmployees, setTotalEmployees] = useState(0);
  const [meta, setMeta] = useState<AttendancePolicyMetadata | null>(null);
  const [waivers, setWaivers] = useState<AttendancePolicyWaiver[]>([]);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [scopeFilter, setScopeFilter] = useState('ALL');

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    code: '',
    name: '',
    description: '',
    color: '#2563EB',
    templateKey: '',
    activateImmediately: false,
  });

  // Policy Builder / Versions Drawer
  const [editingPolicy, setEditingPolicy] = useState<AttendancePolicyItem | null>(null);
  const [draftRules, setDraftRules] = useState<Record<string, any>>({});
  const [changeReason, setChangeReason] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [compareVerId, setCompareVerId] = useState<string>('');

  // Assignment Form
  const [assignPolicyId, setAssignPolicyId] = useState('');
  const [assignScopeType, setAssignScopeType] = useState('DEPARTMENT');
  const [assignTargetId, setAssignTargetId] = useState('');
  const [assignPriority, setAssignPriority] = useState(300);
  const [assignEffFrom, setAssignEffFrom] = useState('');
  const [assignEffTo, setAssignEffTo] = useState('');

  // Effective Inspector
  const [inspectEmployeeId, setInspectEmployeeId] = useState('');
  const [inspectDate, setInspectDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [inspectResult, setInspectResult] = useState<{ effectivePolicy: any; shift: any; employee: any } | null>(null);

  // Waiver Form
  const [waiverEmpId, setWaiverEmpId] = useState('');
  const [waiverType, setWaiverType] = useState('GRACE_OVERRIDE');
  const [waiverGraceMins, setWaiverGraceMins] = useState(45);
  const [waiverAllowWfh, setWaiverAllowWfh] = useState(true);
  const [waiverLocationIds, setWaiverLocationIds] = useState<string[]>([]);
  const [waiverFrom, setWaiverFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [waiverTo, setWaiverTo] = useState('');
  const [waiverReason, setWaiverReason] = useState('');

  // Simulator & Unlocked Recalc
  const [simEmployeeId, setSimEmployeeId] = useState('');
  const [simDate, setSimDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [simCheckIn, setSimCheckIn] = useState('09:22');
  const [simCheckOut, setSimCheckOut] = useState('18:35');
  const [simWorkMode, setSimWorkMode] = useState('ON_SITE');
  const [simMethod, setSimMethod] = useState('GPS');
  const [simGps, setSimGps] = useState(true);
  const [simQr, setSimQr] = useState(false);
  const [simSelfie, setSimSelfie] = useState(false);
  const [simHoliday, setSimHoliday] = useState(false);
  const [simWeeklyOff, setSimWeeklyOff] = useState(false);
  const [simProposedPolicyId, setSimProposedPolicyId] = useState('');
  const [simResult, setSimResult] = useState<AttendancePolicySimulationResult | null>(null);

  const [recalcFrom, setRecalcFrom] = useState(() => new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10));
  const [recalcTo, setRecalcTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [recalcPreview, setRecalcPreview] = useState<{
    dryRun: boolean;
    totalRecordsInRange?: number;
    unlockedEligibleCount?: number;
    recalculatedCount?: number;
    lockedSkippedCount: number;
  } | null>(null);

  const notify = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 5500);
  };

  const loadAll = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [polRes, metaRes, waiverRes] = await Promise.all([
        hrApi.listAttendancePolicies(workspaceId, {
          status: statusFilter,
          search: search.trim() || undefined,
          scopeType: scopeFilter,
        }),
        hrApi.getAttendancePolicyMetadata(workspaceId),
        hrApi.listPolicyWaivers(workspaceId).catch(() => []),
      ]);
      setPolicies(polRes.policies || []);
      setConflicts(polRes.conflicts || []);
      setTotalEmployees(polRes.totalActiveEmployees || 0);
      setMeta(metaRes);
      setWaivers(Array.isArray(waiverRes) ? waiverRes : []);
      if (!assignPolicyId && polRes.policies?.length) {
        setAssignPolicyId(polRes.policies[0].id);
      }
      if (!inspectEmployeeId && metaRes.employees?.length) {
        setInspectEmployeeId(metaRes.employees[0].id);
        setWaiverEmpId(metaRes.employees[0].id);
        setSimEmployeeId(metaRes.employees[0].id);
      }
    } catch (err: any) {
      notify('error', err?.message || 'Unable to load Attendance Policies.');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, statusFilter, search, scopeFilter, assignPolicyId, inspectEmployeeId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openEditorForPolicy = async (pol: AttendancePolicyItem) => {
    setBusy(true);
    try {
      const detail = await hrApi.getAttendancePolicyDetail(workspaceId, pol.id);
      const latest = detail.versions?.[0] || detail.currentVersion;
      setEditingPolicy(detail);
      setDraftRules(latest?.rules || {});
      setChangeReason('');
      setScheduledFor('');
      setCompareVerId(detail.versions?.[1]?.id || '');
    } catch (err: any) {
      notify('error', err?.message || 'Could not load policy details.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.code.trim() || !createForm.name.trim()) return;
    setBusy(true);
    try {
      const created = await hrApi.createAttendancePolicy(workspaceId, {
        code: createForm.code.trim(),
        name: createForm.name.trim(),
        description: createForm.description.trim() || undefined,
        color: createForm.color,
        templateKey: createForm.templateKey || undefined,
        activateImmediately: createForm.activateImmediately,
      });
      setCreateOpen(false);
      setCreateForm({ code: '', name: '', description: '', color: '#2563EB', templateKey: '', activateImmediately: false });
      notify('success', `Policy "${created.name}" created (${created.status}).`);
      await loadAll();
      await openEditorForPolicy(created);
    } catch (err: any) {
      notify('error', err?.message || 'Failed creating policy.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateFromTemplate = async (templateKey: string) => {
    setBusy(true);
    try {
      const created = await hrApi.createAttendancePolicyFromTemplate(workspaceId, { templateKey });
      notify('success', `Initialized draft policy "${created.name}" from template.`);
      await loadAll();
      await openEditorForPolicy(created);
    } catch (err: any) {
      notify('error', err?.message || 'Template initialization failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDraftVersion = async (activateNow: boolean) => {
    if (!editingPolicy) return;
    setBusy(true);
    try {
      const schedIso = !activateNow && scheduledFor ? new Date(scheduledFor).toISOString() : undefined;
      await hrApi.createAttendancePolicyVersion(workspaceId, editingPolicy.id, {
        rules: draftRules,
        changeReason: changeReason.trim() || (activateNow ? 'Activated updated rule version' : 'Saved draft version'),
        scheduledFor: schedIso || null,
        activateImmediately: activateNow,
      });
      notify('success', activateNow ? 'New policy version activated cleanly.' : schedIso ? 'Policy version scheduled.' : 'Draft version saved.');
      await loadAll();
      await openEditorForPolicy(editingPolicy);
    } catch (err: any) {
      notify('error', err?.message || 'Failed saving policy version.');
    } finally {
      setBusy(false);
    }
  };

  const handleActivateVersion = async (versionId: string) => {
    if (!editingPolicy) return;
    setBusy(true);
    try {
      await hrApi.activateAttendancePolicyVersion(workspaceId, editingPolicy.id, versionId, {
        changeReason: changeReason.trim() || 'Activated selected version',
      });
      notify('success', 'Policy version activated cleanly.');
      await loadAll();
      await openEditorForPolicy(editingPolicy);
    } catch (err: any) {
      notify('error', err?.message || 'Could not activate version.');
    } finally {
      setBusy(false);
    }
  };

  const handleDuplicate = async (pol: AttendancePolicyItem) => {
    setBusy(true);
    try {
      const copy = await hrApi.duplicateAttendancePolicy(workspaceId, pol.id, {});
      notify('success', `Duplicated into draft "${copy.name}".`);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed duplicating policy.');
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async (pol: AttendancePolicyItem) => {
    setBusy(true);
    try {
      await hrApi.archiveAttendancePolicy(workspaceId, pol.id);
      notify('success', `Archived policy "${pol.name}".`);
      if (editingPolicy?.id === pol.id) setEditingPolicy(null);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Could not archive policy.');
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefault = async (pol: AttendancePolicyItem) => {
    setBusy(true);
    try {
      await hrApi.updateAttendancePolicyMeta(workspaceId, pol.id, { isDefault: true });
      notify('success', `"${pol.name}" is now workspace default.`);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Could not change workspace default.');
    } finally {
      setBusy(false);
    }
  };

  const targetOptionsForScope = useMemo(() => {
    if (!meta) return [];
    switch (assignScopeType) {
      case 'DEPARTMENT':
        return meta.departments.map((d) => ({ id: d.id, label: d.name }));
      case 'TEAM':
        return meta.teams.map((t) => ({ id: t.id, label: t.name }));
      case 'BRANCH':
        return meta.branches.map((b) => ({ id: b.id, label: b.name }));
      case 'LOCATION':
        return meta.locations.map((l) => ({ id: l.id, label: l.name }));
      case 'DESIGNATION':
        return meta.designations.map((d) => ({ id: d.id, label: d.name }));
      case 'CATEGORY':
        return meta.categories.map((c) => ({ id: c.id, label: c.name }));
      case 'EMPLOYMENT_TYPE':
        return meta.employmentTypes.map((e) => ({ id: e, label: e.replace('_', ' ') }));
      case 'WORK_MODE':
        return meta.workModes.map((m) => ({ id: m, label: m.replace('_', ' ') }));
      case 'EMPLOYEE':
        return meta.employees.map((e) => ({
          id: e.id,
          label: `${e.fullName} (${e.employeeCode})${e.userId ? '' : ' [Accountless]'}`,
        }));
      default:
        return [];
    }
  }, [meta, assignScopeType]);

  const allAssignments: AttendancePolicyAssignment[] = useMemo(() => {
    return policies.flatMap((p) =>
      (p.assignments || []).map((a) => ({
        ...a,
        policy: { id: p.id, name: p.name, code: p.code, status: p.status, color: p.color },
      })),
    );
  }, [policies]);

  const handleAddAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignPolicyId) return;
    setBusy(true);
    try {
      await hrApi.createPolicyAssignment(workspaceId, assignPolicyId, {
        scopeType: assignScopeType,
        scopeTargetId: assignScopeType === 'WORKSPACE' ? 'DEFAULT' : assignTargetId || targetOptionsForScope[0]?.id || null,
        priority: Number(assignPriority) || 300,
        effectiveFrom: assignEffFrom || null,
        effectiveTo: assignEffTo || null,
      });
      notify('success', 'Policy assignment added.');
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Assignment conflict or invalid target.');
    } finally {
      setBusy(false);
    }
  };

  const handleMovePriority = async (index: number, dir: -1 | 1) => {
    if (!meta || !canManage) return;
    const editable = meta.scopePriorityOrder.filter((s) => s !== 'WORKSPACE');
    const targetIdx = index + dir;
    if (targetIdx < 0 || targetIdx >= editable.length) return;
    const next = [...editable];
    [next[index], next[targetIdx]] = [next[targetIdx], next[index]];
    const fullNext = [...next, 'WORKSPACE'];
    setBusy(true);
    try {
      const updated = await hrApi.updateScopePriorityOrder(workspaceId, fullNext);
      setMeta({ ...meta, scopePriorityOrder: updated.scopePriorityOrder });
      notify('success', 'Scope precedence updated (Platform & RBAC remain enforced).');
    } catch (err: any) {
      notify('error', err?.message || 'Could not update precedence.');
    } finally {
      setBusy(false);
    }
  };

  const handleInspectEmployee = async () => {
    if (!inspectEmployeeId) return;
    setBusy(true);
    try {
      const res = await hrApi.inspectEffectivePolicy(workspaceId, inspectEmployeeId, inspectDate);
      setInspectResult(res);
    } catch (err: any) {
      notify('error', err?.message || 'Inspection failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWaiver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waiverEmpId || !waiverReason.trim()) return;
    setBusy(true);
    try {
      const overrideRules: Record<string, any> =
        waiverType === 'GRACE_OVERRIDE'
          ? { graceMinutes: Number(waiverGraceMins) }
          : waiverType === 'WORK_MODE_OVERRIDE'
            ? { allowRemoteCheckIn: waiverAllowWfh, allowWfh: waiverAllowWfh }
            : waiverType === 'LOCATION_EXCEPTION'
              ? {
                  geofenceEnforcement: 'WARN',
                  ...(waiverLocationIds.length > 0 ? { allowedLocationIds: waiverLocationIds } : { gpsMode: 'OPTIONAL' }),
                }
              : waiverType === 'VERIFICATION_EXEMPTION'
                ? { selfieVerificationMode: 'OFF', qrVerificationMode: 'OFF', gpsMode: 'OPTIONAL' }
                : { maxRegularizationRequestsPerMonth: 20 };

      await hrApi.createPolicyWaiver(workspaceId, {
        employeeId: waiverEmpId,
        waiverType,
        overrideRules,
        effectiveFrom: new Date(waiverFrom).toISOString(),
        effectiveTo: waiverTo ? new Date(waiverTo).toISOString() : null,
        reason: waiverReason.trim(),
      });
      setWaiverReason('');
      notify('success', 'Employee policy waiver activated.');
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed creating waiver.');
    } finally {
      setBusy(false);
    }
  };

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (!timezone) throw new Error(TIMEZONE_NOT_LOADED);
      const simIn = wallTimeToUtcIso(simDate, simCheckIn, timezone);
      const simOut = wallTimeToUtcIso(simDate, simCheckOut, timezone, simIn);
      if (!simIn || !simOut) throw new Error('Enter both times to simulate.');
      const out = await hrApi.simulateAttendancePolicy(workspaceId, {
        employeeId: simEmployeeId || undefined,
        date: simDate,
        checkInAt: simIn,
        checkOutAt: simOut,
        workMode: simWorkMode,
        method: simMethod,
        hasValidCoords: simGps,
        hasQr: simQr,
        hasSelfie: simSelfie,
        isHoliday: simHoliday,
        isWeeklyOff: simWeeklyOff,
        proposedPolicyId: simProposedPolicyId || undefined,
      });
      setSimResult(out);
    } catch (err: any) {
      notify('error', err?.message || 'Simulation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecalcRange = async (dryRun: boolean) => {
    setBusy(true);
    try {
      const res = await hrApi.recalculateUnlockedRange(workspaceId, {
        from: recalcFrom,
        to: recalcTo,
        applyCurrentPolicyVersion: true,
        dryRun,
      });
      setRecalcPreview(res);
      notify(
        'success',
        dryRun
          ? `Preview: ${res.unlockedEligibleCount} unlocked record(s) eligible; ${res.lockedSkippedCount} locked skipped.`
          : `Recalculated ${res.recalculatedCount} unlocked record(s); skipped ${res.lockedSkippedCount} locked record(s).`,
      );
    } catch (err: any) {
      notify('error', err?.message || 'Recalculation failed.');
    } finally {
      setBusy(false);
    }
  };

  const versionDiffRows = useMemo(() => {
    if (!editingPolicy || !compareVerId) return [];
    const compareVer = editingPolicy.versions.find((v) => v.id === compareVerId);
    if (!compareVer) return [];
    const oldRules = compareVer.rules || {};
    const keys = Array.from(new Set([...Object.keys(oldRules), ...Object.keys(draftRules)]));
    return keys
      .filter((k) => JSON.stringify(oldRules[k]) !== JSON.stringify(draftRules[k]))
      .map((k) => ({ key: k, before: JSON.stringify(oldRules[k]), after: JSON.stringify(draftRules[k]) }));
  }, [editingPolicy, compareVerId, draftRules]);

  return (
    <div className="space-y-6">
      <div
        role="tablist"
        aria-label="Attendance policy engine views"
        className="flex gap-2 overflow-x-auto pb-1 border-b border-border"
      >
        {HUB_TABS.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={`shrink-0 px-3.5 py-2 rounded-t-lg text-xs font-medium transition-colors border-b-2 ${
                active
                  ? 'border-foreground text-foreground bg-surface'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {t.label}
              {t.id === 'hierarchy' && conflicts.filter((c) => c.severity === 'ERROR').length > 0 && (
                <span className="ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] bg-destructive/15 text-destructive">
                  {conflicts.filter((c) => c.severity === 'ERROR').length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
            notice.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-400'
              : 'bg-destructive/10 border-destructive/20 text-destructive'
          }`}
        >
          {notice.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {tab === 'directory' && (
        <div className="space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <search className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                <label htmlFor="pol-search" className="sr-only">Search policies</label>
                <Input
                  id="pol-search"
                  type="search"
                  placeholder="Search policies by name or code..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 h-8 text-xs"
                />
              </div>
              <label htmlFor="pol-status-filter" className="sr-only">Status filter</label>
              <select
                id="pol-status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-8 rounded-md border border-border bg-input px-2 text-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="DRAFT">Draft</option>
                <option value="SCHEDULED">Scheduled</option>
                <option value="ARCHIVED">Archived</option>
              </select>
              <label htmlFor="pol-scope-filter" className="sr-only">Scope filter</label>
              <select
                id="pol-scope-filter"
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
                className="h-8 rounded-md border border-border bg-input px-2 text-xs"
              >
                <option value="ALL">All Scopes</option>
                {(meta?.scopeTypes || []).map((s) => (
                  <option key={s} value={s}>{s.replace('_', ' ')}</option>
                ))}
              </select>
            </search>

            {canManage && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => setCreateOpen(true)} className="h-8 text-xs gap-1.5">
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Policy Profile</span>
                </Button>
              </div>
            )}
          </div>

          {canManage && (meta?.templates?.length ?? 0) > 0 && (
            <Card className="bg-muted/20 border-dashed">
              <CardHeader className="py-3">
                <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" /> Quick-Start Policy Templates
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pb-4">
                {meta!.templates.map((tpl) => (
                  <div key={tpl.key} className="rounded-lg border border-border bg-card p-3 flex flex-col justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 font-medium text-xs text-foreground">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tpl.color }} />
                        <span>{tpl.name}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2">{tpl.description}</p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void handleCreateFromTemplate(tpl.key)}
                      className="h-7 text-[11px] w-full"
                    >
                      Use Template
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {loading ? (
            <Card className="p-8 text-center text-xs text-muted-foreground">Loading Attendance Policy Directory...</Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {policies.map((p) => (
                <Card key={p.id} className={editingPolicy?.id === p.id ? 'ring-2 ring-foreground/40' : ''}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                          <CardTitle className="text-sm">{p.name}</CardTitle>
                          <span className="text-[10px] font-mono text-muted-foreground">{p.code}</span>
                          <Badge variant={p.status === 'ACTIVE' ? 'success' : p.status === 'SCHEDULED' ? 'warning' : 'outline'} className="text-[10px]">
                            {p.status} v{p.currentVersion?.version || p.latestVersionNumber}
                          </Badge>
                          {p.isDefault && <Badge variant="default" className="text-[10px]">Default</Badge>}
                        </div>
                        {p.description && <CardDescription className="text-xs mt-1">{p.description}</CardDescription>}
                      </div>
                      {(p.conflictCount ?? 0) > 0 && (
                        <Badge variant="destructive" className="text-[10px] shrink-0">
                          {p.conflictCount} Conflict(s)
                        </Badge>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="flex flex-wrap gap-3 text-muted-foreground">
                      <span>Assignments: <strong className="text-foreground">{p.activeAssignmentCount ?? 0}</strong></span>
                      <span>Affected Workforce: <strong className="text-foreground">{p.affectedEmployeeCount ?? 0}</strong> / {totalEmployees}</span>
                      <span>Versions: <strong className="text-foreground">{p.versions?.length ?? 1}</strong></span>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button type="button" size="sm" variant="secondary" onClick={() => void openEditorForPolicy(p)} className="h-7 text-[11px]">
                        Configure Rules & Versions
                      </Button>
                      {canManage && (
                        <>
                          <Button type="button" size="sm" variant="outline" onClick={() => void handleDuplicate(p)} className="h-7 text-[11px] gap-1">
                            <Copy className="w-3 h-3" /> Duplicate
                          </Button>
                          {!p.isDefault && p.status === 'ACTIVE' && (
                            <Button type="button" size="sm" variant="outline" onClick={() => void handleSetDefault(p)} className="h-7 text-[11px]">
                              Set Default
                            </Button>
                          )}
                          {!p.isDefault && p.status !== 'ARCHIVED' && (
                            <Button type="button" size="sm" variant="ghost" onClick={() => void handleArchive(p)} className="h-7 text-[11px] text-destructive gap-1">
                              <Archive className="w-3 h-3" /> Archive
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {editingPolicy && (
            <Card className="border-2 border-border">
              <CardHeader className="border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Layers className="w-4 h-4" />
                    <span>Rule Builder: {editingPolicy.name} ({editingPolicy.code})</span>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Saving creates a new immutable version (v{editingPolicy.latestVersionNumber + 1}). Historical attendance records stay pinned to their recorded version.
                  </CardDescription>
                </div>
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditingPolicy(null)} className="h-7 text-xs">
                  Close Builder
                </Button>
              </CardHeader>
              <CardContent className="space-y-6 pt-4">
                <PolicyRuleEditor
                  rules={draftRules}
                  onChange={setDraftRules}
                  locations={meta?.locations || []}
                  platformPolicy={meta?.platformPolicy}
                  disabled={!canManage}
                />

                {canManage && (
                  <div className="rounded-lg border border-border bg-muted/20 p-3 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs items-end">
                    <div>
                      <label htmlFor="pol-change-reason" className="block font-medium mb-1">Version Change Reason</label>
                      <Input
                        id="pol-change-reason"
                        placeholder="e.g. Q1 hybrid grace adjustment..."
                        value={changeReason}
                        onChange={(e) => setChangeReason(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="pol-sched-for" className="block font-medium mb-1">Optional Schedule Date/Time</label>
                      <Input
                        id="pol-sched-for"
                        type="datetime-local"
                        value={scheduledFor}
                        onChange={(e) => setScheduledFor(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2 justify-end">
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleSaveDraftVersion(false)} className="h-8 text-xs">
                        {scheduledFor ? 'Schedule New Version' : 'Save as Draft'}
                      </Button>
                      <Button type="button" size="sm" disabled={busy} onClick={() => void handleSaveDraftVersion(true)} className="h-8 text-xs">
                        Publish & Activate Now
                      </Button>
                    </div>
                  </div>
                )}

                <div className="space-y-3 border-t border-border pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5" /> Version History & Diff Compare
                    </h3>
                    {editingPolicy.versions.length > 1 && (
                      <div className="flex items-center gap-2 text-xs">
                        <label htmlFor="pol-diff-select">Compare current editor vs:</label>
                        <select
                          id="pol-diff-select"
                          value={compareVerId}
                          onChange={(e) => setCompareVerId(e.target.value)}
                          className="h-7 rounded border border-border bg-input px-2 text-xs"
                        >
                          <option value="">None</option>
                          {editingPolicy.versions.map((v) => (
                            <option key={v.id} value={v.id}>v{v.version} ({v.status})</option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {versionDiffRows.length > 0 && (
                    <div className="rounded border border-border bg-muted/20 p-2.5 text-[11px] space-y-1 max-h-40 overflow-y-auto">
                      <div className="font-semibold text-foreground">Changed Rule Keys ({versionDiffRows.length}):</div>
                      {versionDiffRows.map((d) => (
                        <div key={d.key} className="font-mono break-all">
                          <span className="text-foreground">{d.key}</span>: <span className="text-destructive">{d.before}</span> → <span className="text-emerald-600 dark:text-emerald-400">{d.after}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="divide-y divide-border rounded border border-border">
                    {editingPolicy.versions.map((v) => (
                      <div key={v.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold">v{v.version}</span>
                            <Badge variant={v.status === 'ACTIVE' ? 'success' : v.status === 'SCHEDULED' ? 'warning' : 'outline'} className="text-[10px]">
                              {v.status}
                            </Badge>
                            {v.scheduledFor && (
                              <span className="text-[11px] text-muted-foreground">Scheduled: {new Date(v.scheduledFor).toLocaleString()}</span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground">{v.changeReason || 'No reason logged'}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button type="button" size="sm" variant="ghost" onClick={() => setDraftRules(v.rules || {})} className="h-7 text-[11px]">
                            Load Into Editor
                          </Button>
                          {canManage && v.status !== 'ACTIVE' && (
                            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleActivateVersion(v.id)} className="h-7 text-[11px]">
                              Activate v{v.version}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {tab === 'hierarchy' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-border bg-muted/30 p-3 flex items-start gap-2.5 text-xs">
            <ShieldCheck className="w-4 h-4 text-foreground shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-foreground">Non-Overridable Governance Layers</div>
              <p className="text-muted-foreground mt-0.5">
                Precedence always enforces: <strong>Platform Restrictions &rarr; RBAC Permissions &rarr; Employee Waivers &rarr; Custom Scope Priority Order &rarr; Workspace Default</strong>. Scope configuration never weakens platform method caps or payroll locks.
              </p>
            </div>
          </div>

          {conflicts.length > 0 && (
            <Card className="border-destructive/40">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm text-destructive flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" /> Assignment Conflict & Overlap Analyzer ({conflicts.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {conflicts.map((c, idx) => (
                  <div key={`${c.code}-${idx}`} className="p-2.5 rounded border border-border flex items-start justify-between gap-2 bg-card">
                    <div>
                      <Badge variant={c.severity === 'ERROR' ? 'destructive' : 'warning'} className="text-[10px] mr-2">
                        {c.severity} · {c.code}
                      </Badge>
                      <span>{c.message}</span>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-1.5">
                  <GitBranch className="w-4 h-4" /> Workspace Precedence Order
                </CardTitle>
                <CardDescription className="text-xs">Higher items override lower items when multiple scopes match one employee.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-1.5 text-xs">
                {(meta?.scopePriorityOrder || []).map((scopeKey, idx, arr) => {
                  const isPinnedLast = scopeKey === 'WORKSPACE';
                  return (
                    <div key={scopeKey} className="flex items-center justify-between px-2.5 py-1.5 rounded border border-border bg-surface">
                      <span className="font-medium">
                        {idx + 1}. {scopeKey.replace('_', ' ')}
                        {isPinnedLast && <span className="text-[10px] text-muted-foreground ml-1.5">(Pinned Fallback)</span>}
                      </span>
                      {canManage && !isPinnedLast && (
                        <div className="flex gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={idx === 0 || busy}
                            onClick={() => void handleMovePriority(idx, -1)}
                            aria-label={`Move ${scopeKey} higher`}
                            className="h-6 w-6 p-0"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={idx >= arr.length - 2 || busy}
                            onClick={() => void handleMovePriority(idx, 1)}
                            aria-label={`Move ${scopeKey} lower`}
                            className="h-6 w-6 p-0"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-sm">Create Scope Assignment</CardTitle>
                <CardDescription className="text-xs">Assign policies independently of HRMS shift rosters across branches, locations, teams, or individuals.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleAddAssignment} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label htmlFor="assign-pol" className="block font-medium mb-1">Policy</label>
                    <select
                      id="assign-pol"
                      disabled={!canManage}
                      value={assignPolicyId}
                      onChange={(e) => setAssignPolicyId(e.target.value)}
                      className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
                    >
                      {policies.map((p) => (
                        <option key={p.id} value={p.id}>{p.name} ({p.code})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="assign-scope" className="block font-medium mb-1">Scope Type</label>
                    <select
                      id="assign-scope"
                      disabled={!canManage}
                      value={assignScopeType}
                      onChange={(e) => {
                        setAssignScopeType(e.target.value);
                        setAssignTargetId('');
                      }}
                      className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
                    >
                      {(meta?.scopeTypes || []).map((s) => (
                        <option key={s} value={s}>{s.replace('_', ' ')}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="assign-target" className="block font-medium mb-1">Target</label>
                    {assignScopeType === 'WORKSPACE' ? (
                      <Input id="assign-target" disabled value="Entire Workspace" className="h-9 text-xs" />
                    ) : (
                      <select
                        id="assign-target"
                        disabled={!canManage}
                        value={assignTargetId || targetOptionsForScope[0]?.id || ''}
                        onChange={(e) => setAssignTargetId(e.target.value)}
                        className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
                      >
                        {targetOptionsForScope.length === 0 ? (
                          <option value="">No targets configured</option>
                        ) : (
                          targetOptionsForScope.map((t) => (
                            <option key={t.id} value={t.id}>{t.label}</option>
                          ))
                        )}
                      </select>
                    )}
                  </div>
                  <div>
                    <label htmlFor="assign-prio" className="block font-medium mb-1">Tie-Break Priority (Lower Wins)</label>
                    <Input
                      id="assign-prio"
                      type="number"
                      min={1}
                      max={9999}
                      disabled={!canManage}
                      value={assignPriority}
                      onChange={(e) => setAssignPriority(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label htmlFor="assign-from" className="block font-medium mb-1">Effective From</label>
                    <Input id="assign-from" type="date" disabled={!canManage} value={assignEffFrom} onChange={(e) => setAssignEffFrom(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="assign-to" className="block font-medium mb-1">Effective To</label>
                    <Input id="assign-to" type="date" disabled={!canManage} value={assignEffTo} onChange={(e) => setAssignEffTo(e.target.value)} />
                  </div>
                  <div className="flex items-end">
                    <Button type="submit" size="sm" disabled={!canManage || busy} className="w-full h-9 text-xs">
                      Assign Policy
                    </Button>
                  </div>
                </form>

                <div className="mt-5">
                  <div tabIndex={0} role="region" aria-labelledby="assignments-table-cap" className="overflow-x-auto border border-border rounded-lg">
                    <table className="w-full text-xs text-left">
                      <caption id="assignments-table-cap" className="sr-only">Active attendance policy scope assignments</caption>
                      <thead className="bg-muted/40 border-b border-border text-muted-foreground">
                        <tr>
                          <th className="p-2.5">Policy</th>
                          <th className="p-2.5">Scope</th>
                          <th className="p-2.5">Target</th>
                          <th className="p-2.5">Priority</th>
                          <th className="p-2.5">Effective</th>
                          <th className="p-2.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {allAssignments.map((a) => (
                          <tr key={a.id}>
                            <td className="p-2.5 font-medium">{a.policy?.name}</td>
                            <td className="p-2.5"><Badge variant="outline" className="text-[10px]">{a.scopeType}</Badge></td>
                            <td className="p-2.5">{a.scopeTargetLabel || a.scopeTargetId || 'Workspace'}</td>
                            <td className="p-2.5 font-mono">{a.priority}</td>
                            <td className="p-2.5 text-muted-foreground">
                              {a.effectiveFrom ? a.effectiveFrom.slice(0, 10) : 'Always'}
                              {a.effectiveTo ? ` → ${a.effectiveTo.slice(0, 10)}` : ''}
                            </td>
                            <td className="p-2.5 text-right">
                              {canManage && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={busy}
                                  onClick={async () => {
                                    await hrApi.deletePolicyAssignment(workspaceId, a.id);
                                    notify('success', 'Assignment removed.');
                                    await loadAll();
                                  }}
                                  aria-label={`Delete assignment for ${a.policy?.name}`}
                                  className="h-7 px-2 text-destructive"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {tab === 'inspector' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-1.5">
                <Eye className="w-4 h-4" /> Effective Policy Inspector
              </CardTitle>
              <CardDescription className="text-xs">See exactly which policy, version, scope rank, and waiver govern any employee on a date.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="sm:col-span-2">
                  <label htmlFor="insp-emp" className="block font-medium mb-1">Employee</label>
                  <select
                    id="insp-emp"
                    value={inspectEmployeeId}
                    onChange={(e) => setInspectEmployeeId(e.target.value)}
                    className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
                  >
                    {(meta?.employees || []).map((e) => (
                      <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="insp-date" className="block font-medium mb-1">Date</label>
                  <Input id="insp-date" type="date" value={inspectDate} onChange={(e) => setInspectDate(e.target.value)} />
                </div>
              </div>
              <Button type="button" size="sm" disabled={busy || !inspectEmployeeId} onClick={() => void handleInspectEmployee()} className="text-xs">
                Inspect Resolved Policy
              </Button>

              {inspectResult && (
                <div className="space-y-3 rounded-lg border border-border p-3 bg-muted/20">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-sm">{inspectResult.effectivePolicy.policyName || 'Workspace Default Policy'}</span>
                    <Badge variant="default" className="text-[10px]">
                      v{inspectResult.effectivePolicy.policyVersion ?? 1} · {inspectResult.effectivePolicy.scopeType}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div>Grace: <strong>{inspectResult.effectivePolicy.graceMinutes}m</strong></div>
                    <div>Rounding: <strong>{inspectResult.effectivePolicy.punchRoundingIntervalMinutes || 0}m ({inspectResult.effectivePolicy.punchRoundingDirection || 'NONE'})</strong></div>
                    <div>Schedule Model: <strong>{inspectResult.effectivePolicy.workModeScheduleType}</strong></div>
                    <div>Absence Mode: <strong>{inspectResult.effectivePolicy.absencePolicy}</strong></div>
                    <div>Max Reg/Mo: <strong>{inspectResult.effectivePolicy.maxRegularizationRequestsPerMonth ?? 'Unlimited'}</strong></div>
                    <div>Comp-Off Half/Full: <strong>{inspectResult.effectivePolicy.compOffHalfDayThresholdMinutes}m / {inspectResult.effectivePolicy.compOffFullDayThresholdMinutes}m</strong></div>
                  </div>
                  <div className="rounded-md border border-border bg-card p-2.5 space-y-1.5 text-[11px]">
                    <div className="font-semibold text-foreground">Effective Verification Preview</div>
                    <div className="grid grid-cols-2 gap-1.5 text-muted-foreground">
                      <div>GPS: <strong className="text-foreground">{inspectResult.effectivePolicy.gpsMode || 'OPTIONAL'}</strong> ({inspectResult.effectivePolicy.geofenceEnforcement || 'FLAG_DISCREPANCY'}{inspectResult.effectivePolicy.geofenceBoundaryToleranceMeters ? ` ±${inspectResult.effectivePolicy.geofenceBoundaryToleranceMeters}m` : ''})</div>
                      <div>Check-Out Rule: <strong className="text-foreground">{inspectResult.effectivePolicy.checkOutVerificationPolicy || 'GPS_ONLY'}</strong></div>
                      <div>QR: <strong className="text-foreground">{inspectResult.effectivePolicy.qrVerificationMode || 'OFF'}</strong> · Mock GPS: <strong className="text-foreground">{inspectResult.effectivePolicy.mockLocationPolicy || 'BLOCK'}</strong></div>
                      <div>Selfie: <strong className="text-foreground">{inspectResult.effectivePolicy.selfieVerificationMode || 'OFF'}</strong> ({inspectResult.effectivePolicy.selfieRequireLiveCapture ? 'Live Only' : 'Any'}, Liveness {inspectResult.effectivePolicy.livenessMode || 'OFF'})</div>
                      <div>Device Trust: <strong className="text-foreground">{inspectResult.effectivePolicy.deviceTrustMode || 'OFF'}</strong>{inspectResult.effectivePolicy.deviceTrustExpiryDays ? ` (${inspectResult.effectivePolicy.deviceTrustExpiryDays}d expiry)` : ''}</div>
                      <div>Network: <strong className="text-foreground">{inspectResult.effectivePolicy.networkVerificationMode || 'OFF'}</strong> ({Array.isArray(inspectResult.effectivePolicy.allowedNetworkCidrs) ? inspectResult.effectivePolicy.allowedNetworkCidrs.length : 0} CIDRs)</div>
                      <div>Allowed Locations: <strong className="text-foreground">{Array.isArray(inspectResult.effectivePolicy.allowedLocationIds) && inspectResult.effectivePolicy.allowedLocationIds.length > 0 ? `${inspectResult.effectivePolicy.allowedLocationIds.length} scoped` : 'All workspace locations'}</strong></div>
                      <div>Offline Limit: <strong className="text-foreground">{inspectResult.effectivePolicy.allowOfflineCheckIn === false ? 'Disabled' : `${inspectResult.effectivePolicy.offlineMaxAgeHours ?? 72}h`}</strong></div>
                    </div>
                  </div>
                  <div className="space-y-1 border-t border-border pt-2">
                    <div className="font-semibold">Resolution Trace:</div>
                    {(inspectResult.effectivePolicy.resolutionTrace || []).map((t: any, i: number) => (
                      <div key={i} className="text-[11px] text-muted-foreground">
                        <Badge variant="outline" className="text-[9px] mr-1.5">{t.layer}</Badge>
                        {t.reason}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Time-Bounded Employee Waivers</CardTitle>
              <CardDescription className="text-xs">Grant audited temporary grace, WFH, verification exemption, or regularization quota waivers.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              {canManage && (
                <form onSubmit={handleCreateWaiver} className="space-y-3 rounded-lg border border-border p-3">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="waiver-emp" className="block font-medium mb-1">Employee</label>
                      <select
                        id="waiver-emp"
                        value={waiverEmpId}
                        onChange={(e) => setWaiverEmpId(e.target.value)}
                        className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
                      >
                        {(meta?.employees || []).map((e) => (
                          <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="waiver-type" className="block font-medium mb-1">Waiver Type</label>
                      <select
                        id="waiver-type"
                        value={waiverType}
                        onChange={(e) => setWaiverType(e.target.value)}
                        className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
                      >
                        <option value="GRACE_OVERRIDE">Extended Grace Period</option>
                        <option value="WORK_MODE_OVERRIDE">Remote / WFH Allowance</option>
                        <option value="LOCATION_EXCEPTION">Temporary Authorized Location Exception</option>
                        <option value="VERIFICATION_EXEMPTION">QR/Selfie Exemption</option>
                        <option value="REGULARIZATION_QUOTA_BOOST">Boost Regularization Quota (20/mo)</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {waiverType === 'GRACE_OVERRIDE' && (
                      <div>
                        <label htmlFor="waiver-grace" className="block font-medium mb-1">Grace (mins)</label>
                        <Input id="waiver-grace" type="number" min={0} max={240} value={waiverGraceMins} onChange={(e) => setWaiverGraceMins(Number(e.target.value))} />
                      </div>
                    )}
                    {waiverType === 'WORK_MODE_OVERRIDE' && (
                      <label className="flex items-center gap-2 self-end pb-2">
                        <input type="checkbox" checked={waiverAllowWfh} onChange={(e) => setWaiverAllowWfh(e.target.checked)} />
                        <span>Allow WFH</span>
                      </label>
                    )}
                    {waiverType === 'LOCATION_EXCEPTION' && (meta?.locations?.length ?? 0) > 0 && (
                      <div className="col-span-3 space-y-1">
                        <span className="block font-medium">Authorized Exception Locations (optional; leave empty to relax geofence)</span>
                        <div className="flex flex-wrap gap-1.5">
                          {meta!.locations.map((loc) => {
                            const checked = waiverLocationIds.includes(loc.id);
                            return (
                              <label key={loc.id} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setWaiverLocationIds((prev) =>
                                      checked ? prev.filter((x) => x !== loc.id) : [...prev, loc.id],
                                    )
                                  }
                                />
                                <span>{loc.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <div>
                      <label htmlFor="waiver-from" className="block font-medium mb-1">From</label>
                      <Input id="waiver-from" type="date" required value={waiverFrom} onChange={(e) => setWaiverFrom(e.target.value)} />
                    </div>
                    <div>
                      <label htmlFor="waiver-to" className="block font-medium mb-1">To (Optional)</label>
                      <Input id="waiver-to" type="date" value={waiverTo} onChange={(e) => setWaiverTo(e.target.value)} />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="waiver-reason" className="block font-medium mb-1">Approval Reason</label>
                    <Input id="waiver-reason" required placeholder="Medical / transit / field exception reason..." value={waiverReason} onChange={(e) => setWaiverReason(e.target.value)} />
                  </div>
                  <Button type="submit" size="sm" disabled={busy} className="text-xs">Grant Time-Bounded Waiver</Button>
                </form>
              )}

              <div className="divide-y divide-border rounded border border-border">
                {waivers.length === 0 ? (
                  <div className="p-4 text-center text-muted-foreground">No active or past policy waivers.</div>
                ) : (
                  waivers.map((w) => (
                    <div key={w.id} className="p-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium">
                          {w.employee?.fullName || w.employeeId} · <Badge variant={w.status === 'ACTIVE' ? 'success' : 'outline'} className="text-[10px]">{w.status}</Badge>
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {w.waiverType} ({w.effectiveFrom.slice(0, 10)}{w.effectiveTo ? ` → ${w.effectiveTo.slice(0, 10)}` : '+'}) — {w.reason}
                        </div>
                      </div>
                      {canManage && w.status === 'ACTIVE' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={async () => {
                            await hrApi.revokePolicyWaiver(workspaceId, w.id);
                            notify('success', 'Waiver revoked.');
                            await loadAll();
                          }}
                          className="h-7 text-[11px] text-destructive"
                        >
                          Revoke
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'simulator' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-1.5">
                <Play className="w-4 h-4" /> Zero-Side-Effect Policy What-If Simulator
              </CardTitle>
              <CardDescription className="text-xs">
                Test check-in/out timings, rounding, work modes, verification combos, and compare current vs proposed policies without creating attendance records, payroll runs, or notifications.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <form onSubmit={handleSimulate} className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="sim-emp" className="block font-medium mb-1">Employee</label>
                  <select id="sim-emp" value={simEmployeeId} onChange={(e) => setSimEmployeeId(e.target.value)} className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs">
                    <option value="">Generic Workspace Member</option>
                    {(meta?.employees || []).map((e) => (
                      <option key={e.id} value={e.id}>{e.fullName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="sim-date" className="block font-medium mb-1">Date</label>
                  <Input id="sim-date" type="date" value={simDate} onChange={(e) => setSimDate(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="sim-in" className="block font-medium mb-1">Check-In (UTC)</label>
                  <Input id="sim-in" type="time" value={simCheckIn} onChange={(e) => setSimCheckIn(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="sim-out" className="block font-medium mb-1">Check-Out (UTC)</label>
                  <Input id="sim-out" type="time" value={simCheckOut} onChange={(e) => setSimCheckOut(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="sim-mode" className="block font-medium mb-1">Work Mode</label>
                  <select id="sim-mode" value={simWorkMode} onChange={(e) => setSimWorkMode(e.target.value)} className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs">
                    <option value="ON_SITE">ON_SITE</option>
                    <option value="HYBRID">HYBRID</option>
                    <option value="REMOTE">REMOTE</option>
                    <option value="FIELD">FIELD</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sim-method" className="block font-medium mb-1">Capture Method</label>
                  <select id="sim-method" value={simMethod} onChange={(e) => setSimMethod(e.target.value)} className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs">
                    <option value="GPS">GPS</option>
                    <option value="QR">QR</option>
                    <option value="SELFIE">SELFIE</option>
                    <option value="WEB">WEB</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="sim-prop" className="block font-medium mb-1">Compare Against Proposed Policy (Optional)</label>
                  <select id="sim-prop" value={simProposedPolicyId} onChange={(e) => setSimProposedPolicyId(e.target.value)} className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs">
                    <option value="">Baseline only</option>
                    {policies.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} ({p.code})</option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-4 flex flex-wrap gap-4 items-center">
                  <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={simGps} onChange={(e) => setSimGps(e.target.checked)} /> Valid GPS</label>
                  <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={simQr} onChange={(e) => setSimQr(e.target.checked)} /> QR Verified</label>
                  <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={simSelfie} onChange={(e) => setSimSelfie(e.target.checked)} /> Selfie Attached</label>
                  <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={simHoliday} onChange={(e) => setSimHoliday(e.target.checked)} /> Holiday</label>
                  <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={simWeeklyOff} onChange={(e) => setSimWeeklyOff(e.target.checked)} /> Weekly Off</label>
                  <Button type="submit" size="sm" disabled={busy} className="ml-auto text-xs gap-1.5">
                    <Play className="w-3.5 h-3.5" /> Run Simulation
                  </Button>
                </div>
              </form>

              {simResult && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  {[
                    { title: 'Current Effective Policy', block: simResult.baseline },
                    ...(simResult.simulated ? [{ title: 'Proposed Policy Comparison', block: simResult.simulated }] : []),
                  ].map((pane) => (
                    <div key={pane.title} className="rounded-lg border border-border p-3 space-y-2 bg-muted/20">
                      <div className="font-semibold flex items-center justify-between">
                        <span>{pane.title}</span>
                        <Badge variant={pane.block.verification.ok ? 'success' : 'destructive'} className="text-[10px]">
                          {pane.block.verification.ok ? 'Verification Pass' : pane.block.verification.code}
                        </Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                        <div>Status: <strong>{pane.block.outcome.status}</strong></div>
                        <div>Payable Units: <strong>{pane.block.outcome.payableUnits}</strong></div>
                        <div>Worked: <strong>{pane.block.outcome.workMinutes}m</strong></div>
                        <div>Late: <strong>{pane.block.outcome.lateMinutes}m</strong></div>
                        <div>Raw / App OT: <strong>{pane.block.outcome.rawOvertimeMinutes}m / {pane.block.outcome.approvedOvertimeMinutes}m</strong></div>
                        <div>OT Category: <strong>{pane.block.outcome.calculationMeta?.overtimeBreakdown?.category} ({pane.block.outcome.calculationMeta?.overtimeBreakdown?.multiplier}x)</strong></div>
                        <div>Comp-Off Eligible: <strong>{pane.block.outcome.calculationMeta?.overtimeBreakdown?.compOffEligibleDays ?? 0}d</strong></div>
                        <div>Flags: <strong>{(pane.block.outcome.calculationMeta?.policyFlags || []).join(', ') || 'None'}</strong></div>
                      </div>
                      {!pane.block.verification.ok && (
                        <p className="text-[11px] text-destructive">{pane.block.verification.message}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {canManage && (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-1.5">
                  <RefreshCw className="w-4 h-4" /> Authorized Unlocked-Period Re-Evaluation
                </CardTitle>
                <CardDescription className="text-xs">
                  Preview or re-apply active policy rules strictly across unlocked dates. Locked attendance periods and finalized payroll records remain permanently untouched.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label htmlFor="recalc-from" className="block font-medium mb-1">From Date</label>
                    <Input id="recalc-from" type="date" value={recalcFrom} onChange={(e) => setRecalcFrom(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="recalc-to" className="block font-medium mb-1">To Date</label>
                    <Input id="recalc-to" type="date" value={recalcTo} onChange={(e) => setRecalcTo(e.target.value)} />
                  </div>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleRecalcRange(true)} className="h-9 text-xs">
                    Preview Unlocked Impact
                  </Button>
                  <Button type="button" size="sm" disabled={busy} onClick={() => void handleRecalcRange(false)} className="h-9 text-xs">
                    Re-Evaluate Unlocked Days
                  </Button>
                </div>
                {recalcPreview && (
                  <div className="rounded border border-border p-2.5 bg-muted/20 text-[11px]">
                    {recalcPreview.dryRun ? (
                      <>Preview complete: <strong>{recalcPreview.unlockedEligibleCount}</strong> unlocked records eligible, <strong>{recalcPreview.lockedSkippedCount}</strong> locked/payroll-frozen skipped.</>
                    ) : (
                      <>Applied policy re-evaluation to <strong>{recalcPreview.recalculatedCount}</strong> unlocked records; <strong>{recalcPreview.lockedSkippedCount}</strong> locked records safely skipped.</>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {tab === 'fallback' && fallbackTabContent}

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} title="Create Attendance Policy Profile">
        <form onSubmit={handleCreatePolicy} className="space-y-3 text-xs">
          <div>
            <label htmlFor="new-pol-code" className="block font-medium mb-1">Policy Code</label>
            <Input
              id="new-pol-code"
              required
              placeholder="e.g. ENG_HYBRID"
              value={createForm.code}
              onChange={(e) => setCreateForm({ ...createForm, code: e.target.value.toUpperCase() })}
            />
          </div>
          <div>
            <label htmlFor="new-pol-name" className="block font-medium mb-1">Policy Name</label>
            <Input
              id="new-pol-name"
              required
              placeholder="e.g. Engineering Hybrid Schedule"
              value={createForm.name}
              onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="new-pol-desc" className="block font-medium mb-1">Description</label>
            <Input
              id="new-pol-desc"
              placeholder="Summary of rules and eligible workforce..."
              value={createForm.description}
              onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="new-pol-tpl" className="block font-medium mb-1">Base Template</label>
              <select
                id="new-pol-tpl"
                value={createForm.templateKey}
                onChange={(e) => setCreateForm({ ...createForm, templateKey: e.target.value })}
                className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
              >
                <option value="">Blank Default</option>
                {(meta?.templates || []).map((t) => (
                  <option key={t.key} value={t.key}>{t.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="new-pol-color" className="block font-medium mb-1">Color Tag</label>
              <Input
                id="new-pol-color"
                type="color"
                value={createForm.color}
                onChange={(e) => setCreateForm({ ...createForm, color: e.target.value })}
                className="h-9 p-1"
              />
            </div>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={createForm.activateImmediately}
              onChange={(e) => setCreateForm({ ...createForm, activateImmediately: e.target.checked })}
            />
            <span>Activate v1 immediately</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={busy}>Create Policy</Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
