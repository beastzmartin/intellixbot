'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Gauge, AlertTriangle, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import {
  WorkspaceTaskSettingsBundle,
  ORIGIN_LABELS,
  taskSettingsApi,
} from '@/lib/api/task-settings.api';

interface WorkloadTabProps {
  workspaceId: string;
  bundle: WorkspaceTaskSettingsBundle;
  onUpdated: (bundle: WorkspaceTaskSettingsBundle, msg?: string) => void;
  onStatusChange: (status: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => void;
}

export function WorkloadTab({ workspaceId, bundle, onUpdated, onStatusChange }: WorkloadTabProps) {
  const router = useRouter();
  const canManage = bundle.capabilities?.canManageWorkload ?? false;
  const eff = bundle.effective;

  const [freeMax, setFreeMax] = useState(eff.workloadFreeMax);
  const [balMin, setBalMin] = useState(eff.workloadBalancedMin);
  const [balMax, setBalMax] = useState(eff.workloadBalancedMax);
  const [busyMin, setBusyMin] = useState(eff.workloadBusyMin);
  const [busyMax, setBusyMax] = useState(eff.workloadBusyMax);
  const [overMin, setOverMin] = useState(eff.workloadOverloadedMin);
  const [calcMode, setCalcMode] = useState(eff.workloadCalculationMode);
  const [includedCats, setIncludedCats] = useState<string[]>(eff.workloadIncludedCategories);
  const [includeSubtasks, setIncludeSubtasks] = useState(eff.workloadIncludeSubtasks);
  const [overloadAction, setOverloadAction] = useState(eff.workloadOverloadAction);

  useEffect(() => {
    setFreeMax(bundle.effective.workloadFreeMax);
    setBalMin(bundle.effective.workloadBalancedMin);
    setBalMax(bundle.effective.workloadBalancedMax);
    setBusyMin(bundle.effective.workloadBusyMin);
    setBusyMax(bundle.effective.workloadBusyMax);
    setOverMin(bundle.effective.workloadOverloadedMin);
    setCalcMode(bundle.effective.workloadCalculationMode);
    setIncludedCats(bundle.effective.workloadIncludedCategories);
    setIncludeSubtasks(bundle.effective.workloadIncludeSubtasks);
    setOverloadAction(bundle.effective.workloadOverloadAction);
  }, [bundle]);

  const validationError = (() => {
    if (freeMax < 0 || balMin < 1) return 'Free max must be >= 0 and Balanced min must be >= 1.';
    if (balMin <= freeMax) return 'Balanced min must be strictly greater than Free max.';
    if (balMax < balMin) return 'Balanced max must be >= Balanced min.';
    if (busyMin <= balMax) return 'Busy min must be strictly greater than Balanced max.';
    if (busyMax < busyMin) return 'Busy max must be >= Busy min.';
    if (overMin <= busyMax) return 'Overloaded min must be strictly greater than Busy max.';
    return null;
  })();

  const handleSave = async () => {
    if (validationError || !canManage) return;
    try {
      onStatusChange('saving');
      const updated = await taskSettingsApi.updateWorkload(workspaceId, {
        workloadFreeMax: Number(freeMax),
        workloadBalancedMin: Number(balMin),
        workloadBalancedMax: Number(balMax),
        workloadBusyMin: Number(busyMin),
        workloadBusyMax: Number(busyMax),
        workloadOverloadedMin: Number(overMin),
        workloadCalculationMode: calcMode,
        workloadIncludedCategories: includedCats,
        workloadIncludeSubtasks: includeSubtasks,
        workloadOverloadAction: overloadAction,
      });
      onUpdated(updated, 'Workload criteria saved');
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'Failed to update workload settings');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-foreground">Workload Criteria & Capacity Thresholds</h2>
            <Badge variant="outline" className="text-[10px]">
              {ORIGIN_LABELS[bundle.sources.workloadBalancedMin]}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Powers Free, Balanced, Busy, and Overloaded indicators across Tasks, Projects, Departments, and Workload views.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => router.push('/workload')} className="text-xs gap-1.5">
            <ExternalLink className="w-3.5 h-3.5" /> Open Workload Matrix
          </Button>
          {canManage && (
            <Button size="sm" disabled={Boolean(validationError)} onClick={handleSave}>
              Save Workload Rules
            </Button>
          )}
        </div>
      </div>

      {validationError && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {/* 4-Tier Criteria Ranges */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <div className="flex items-center gap-2">
          <Gauge className="w-4 h-4 text-primary" />
          <h3 className="text-sm font-bold text-foreground">Workload Classification Criteria</h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-xl border border-sky-500/30 bg-sky-500/5 space-y-2">
            <span className="font-bold text-sky-600 dark:text-sky-400 block">FREE (Available)</span>
            <div className="flex items-center gap-1.5">
              <span>0 to</span>
              <Input
                type="number"
                min="0"
                disabled={!canManage}
                value={freeMax}
                onChange={(e) => {
                  const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                  setFreeMax(val);
                  if (balMin <= val) setBalMin(val + 1);
                }}
                className="w-16 h-7 text-xs"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 space-y-2">
            <span className="font-bold text-emerald-600 dark:text-emerald-400 block">BALANCED (Optimal)</span>
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                min="1"
                disabled={!canManage}
                value={balMin}
                onChange={(e) => setBalMin(parseInt(e.target.value, 10) || 1)}
                className="w-14 h-7 text-xs"
              />
              <span>–</span>
              <Input
                type="number"
                min="1"
                disabled={!canManage}
                value={balMax}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10) || 1;
                  setBalMax(val);
                  if (busyMin <= val) setBusyMin(val + 1);
                }}
                className="w-14 h-7 text-xs"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-2">
            <span className="font-bold text-amber-600 dark:text-amber-400 block">BUSY (Approaching Cap)</span>
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                min="2"
                disabled={!canManage}
                value={busyMin}
                onChange={(e) => setBusyMin(parseInt(e.target.value, 10) || 2)}
                className="w-14 h-7 text-xs"
              />
              <span>–</span>
              <Input
                type="number"
                min="2"
                disabled={!canManage}
                value={busyMax}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10) || 2;
                  setBusyMax(val);
                  if (overMin <= val) setOverMin(val + 1);
                }}
                className="w-14 h-7 text-xs"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/5 space-y-2">
            <span className="font-bold text-rose-600 dark:text-rose-400 block">OVERLOADED (Alert)</span>
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                min="3"
                disabled={!canManage}
                value={overMin}
                onChange={(e) => setOverMin(parseInt(e.target.value, 10) || 3)}
                className="w-16 h-7 text-xs"
              />
              <span>+</span>
            </div>
          </div>
        </div>
      </div>

      {/* Calculation Mode & Overload Action */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4 text-xs">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="font-bold text-foreground block mb-1">Workload Calculation Mode</label>
            <select
              value={calcMode}
              disabled={!canManage}
              onChange={(e) => setCalcMode(e.target.value as any)}
              className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
            >
              <option value="TASK_COUNT">Active Task Count</option>
              <option value="ESTIMATED_HOURS">Estimated Hours Assigned</option>
              <option value="REMAINING_HOURS">Remaining Estimated Hours</option>
              <option value="PRIORITY_WEIGHTED">Priority-Weighted Task Score</option>
              <option value="CAPACITY_BASED">Capacity Utilization Score</option>
            </select>
          </div>

          <div>
            <label className="font-bold text-foreground block mb-1">
              Assignment Behavior When Employee Is Overloaded
            </label>
            <select
              value={overloadAction}
              disabled={!canManage}
              onChange={(e) => setOverloadAction(e.target.value as any)}
              className="w-full h-9 px-3 rounded-xl border border-border bg-input text-foreground"
            >
              <option value="WARN">Warn Assigner (Soft Warning + Suggestions)</option>
              <option value="CONFIRM">Require Explicit Confirmation Override</option>
              <option value="BLOCK">Strictly Block Assigning Overloaded Employee</option>
            </select>
          </div>
        </div>

        <div className="pt-3 border-t border-border/60 space-y-2">
          <span className="font-bold text-foreground block">Task Status Categories Counted Toward Workload</span>
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'NOT_STARTED', label: 'Not Started / To Do' },
              { id: 'ACTIVE', label: 'In Progress / Active' },
              { id: 'DONE', label: 'Completed' },
              { id: 'CANCELLED', label: 'Cancelled' },
            ].map((cat) => {
              const sel = includedCats.includes(cat.id);
              return (
                <button
                  key={cat.id}
                  type="button"
                  disabled={!canManage}
                  onClick={() => {
                    const next = sel
                      ? includedCats.filter((c) => c !== cat.id)
                      : [...includedCats, cat.id];
                    if (next.length > 0) setIncludedCats(next);
                  }}
                  className={`px-3 py-1.5 rounded-xl border font-medium cursor-pointer ${
                    sel ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-muted-foreground'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex items-center gap-2 pt-2 border-t border-border/60 cursor-pointer">
          <input
            type="checkbox"
            checked={includeSubtasks}
            disabled={!canManage}
            onChange={(e) => setIncludeSubtasks(e.target.checked)}
          />
          <span>Include nested subtasks separately in employee workload calculation</span>
        </label>
      </div>
    </div>
  );
}
