'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  FileCheck2,
  Plus,
  Play,
  Archive,
  ArrowUp,
  ArrowDown,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import {
  WorkspaceTaskSettingsBundle,
  TaskApprovalRule,
  ORIGIN_LABELS,
  taskSettingsApi,
} from '@/lib/api/task-settings.api';
import { approvalsApi, ApprovalWorkflow } from '@/lib/api/approvals.api';
import { projectsApi } from '@/lib/api/projects.api';
import { workspacesApi } from '@/lib/api/workspaces.api';

interface ApprovalTabProps {
  workspaceId: string;
  bundle: WorkspaceTaskSettingsBundle;
  onUpdated: (bundle: WorkspaceTaskSettingsBundle, msg?: string) => void;
  onStatusChange: (status: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => void;
}

export function ApprovalTab({ workspaceId, bundle, onUpdated, onStatusChange }: ApprovalTabProps) {
  const router = useRouter();
  const canManage = bundle.capabilities?.canManageApprovals ?? false;

  const [masterEnabled, setMasterEnabled] = useState(bundle.effective.approvalMasterEnabled);
  const [defaultWorkflowId, setDefaultWorkflowId] = useState<string>(
    bundle.effective.defaultApprovalWorkflowId || '',
  );
  const [requireCommentApprove, setRequireCommentApprove] = useState(
    bundle.effective.requireCommentOnApprove,
  );
  const [requireCommentReject, setRequireCommentReject] = useState(
    bundle.effective.requireCommentOnReject,
  );
  const [blockPending, setBlockPending] = useState(bundle.effective.blockCompletionOnPendingApproval);

  const [rules, setRules] = useState<TaskApprovalRule[]>([]);
  const [workflows, setWorkflows] = useState<ApprovalWorkflow[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);

  const [showRuleModal, setShowRuleModal] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleName, setRuleName] = useState('');
  const [ruleDescription, setRuleDescription] = useState('');
  const [ruleTriggerMode, setRuleTriggerMode] = useState<'ON_COMPLETION' | 'ON_STATUS_CHANGE' | 'MANUAL_SUBMIT'>('ON_COMPLETION');
  const [ruleWorkflowId, setRuleWorkflowId] = useState('');
  const [ruleProjectIds, setRuleProjectIds] = useState<string[]>([]);
  const [ruleDeptIds, setRuleDeptIds] = useState<string[]>([]);
  const [rulePriorities, setRulePriorities] = useState<string[]>([]);
  const [ruleRecurringOnly, setRuleRecurringOnly] = useState(false);
  const [ruleApproverType, setRuleApproverType] = useState('WORKSPACE_OWNER');
  const [ruleAllowSelf, setRuleAllowSelf] = useState(false);

  const [simResult, setSimResult] = useState<any>(null);

  useEffect(() => {
    setMasterEnabled(bundle.effective.approvalMasterEnabled);
    setDefaultWorkflowId(bundle.effective.defaultApprovalWorkflowId || '');
    setRequireCommentApprove(bundle.effective.requireCommentOnApprove);
    setRequireCommentReject(bundle.effective.requireCommentOnReject);
    setBlockPending(bundle.effective.blockCompletionOnPendingApproval);
  }, [bundle]);

  const loadRulesAndMeta = async () => {
    const [ruleList, wfList, projList, deptList, memList] = await Promise.all([
      taskSettingsApi.listApprovalRules(workspaceId).catch(() => []),
      approvalsApi.listWorkflows(workspaceId).catch(() => []),
      projectsApi.getProjects(workspaceId).catch(() => []),
      workspacesApi.getDepartments(workspaceId).catch(() => []),
      workspacesApi.getMembers(workspaceId).catch(() => []),
    ]);
    setRules(ruleList);
    setWorkflows(wfList);
    setProjects(projList);
    setDepartments(deptList);
    setMembers(memList);
  };

  useEffect(() => {
    loadRulesAndMeta();
  }, [workspaceId]);

  const savePolicy = async (overrides?: Partial<{
    approvalMasterEnabled: boolean;
    defaultApprovalWorkflowId: string | null;
    requireCommentOnApprove: boolean;
    requireCommentOnReject: boolean;
    blockCompletionOnPendingApproval: boolean;
  }>) => {
    try {
      onStatusChange('saving');
      const updated = await taskSettingsApi.updateApprovalPolicy(workspaceId, {
        approvalMasterEnabled: overrides?.approvalMasterEnabled ?? masterEnabled,
        defaultApprovalWorkflowId:
          overrides?.defaultApprovalWorkflowId !== undefined
            ? overrides.defaultApprovalWorkflowId
            : defaultWorkflowId || null,
        requireCommentOnApprove: overrides?.requireCommentOnApprove ?? requireCommentApprove,
        requireCommentOnReject: overrides?.requireCommentOnReject ?? requireCommentReject,
        blockCompletionOnPendingApproval: overrides?.blockCompletionOnPendingApproval ?? blockPending,
      });
      onUpdated(updated, 'Approval workflow policy saved');
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'Failed to update approval policy');
    }
  };

  const openCreateModal = () => {
    setEditingRuleId(null);
    setRuleName('');
    setRuleDescription('');
    setRuleTriggerMode('ON_COMPLETION');
    setRuleWorkflowId('');
    setRuleProjectIds([]);
    setRuleDeptIds([]);
    setRulePriorities([]);
    setRuleRecurringOnly(false);
    setRuleApproverType('DEPARTMENT_MANAGER');
    setRuleAllowSelf(false);
    setShowRuleModal(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim()) return;
    try {
      onStatusChange('saving');
      const payload = {
        name: ruleName.trim(),
        description: ruleDescription.trim() || undefined,
        workflowId: ruleWorkflowId || null,
        triggerMode: ruleTriggerMode,
        matchConditions: {
          projectIds: ruleProjectIds,
          departmentIds: ruleDeptIds,
          priorities: rulePriorities,
          recurringOnly: ruleRecurringOnly,
        },
        approverConfig: {
          mode: 'SINGLE',
          approverType: ruleApproverType,
          allowSelfApproval: ruleAllowSelf,
        },
        autoCompleteOnApprove: true,
      };
      if (editingRuleId) {
        await taskSettingsApi.updateApprovalRule(editingRuleId, payload);
      } else {
        await taskSettingsApi.createApprovalRule(workspaceId, payload);
      }
      setShowRuleModal(false);
      await loadRulesAndMeta();
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'Failed to save approval rule');
    }
  };

  const handleMoveRule = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= rules.length) return;
    const copy = [...rules];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    setRules(copy);
    await taskSettingsApi.reorderApprovalRules(workspaceId, copy.map((r) => r.id)).catch(() => null);
  };

  const handleTestRule = async (rule: TaskApprovalRule) => {
    const sample = {
      projectId: projects[0]?.id || undefined,
      departmentId: departments[0]?.id || undefined,
      priority: 'URGENT',
      taskType: 'TASK',
      assigneeIds: members[0]?.userId ? [members[0].userId] : [],
    };
    const res = await taskSettingsApi.simulateApprovalRule(workspaceId, rule.id, sample);
    setSimResult(res);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-foreground">Task Approval Workflow & Rules</h2>
            <Badge variant="outline" className="text-[10px]">
              {ORIGIN_LABELS[bundle.sources.approvalMasterEnabled]}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Control master approval gating and configure deterministic approval rules connected directly to the workspace Approvals engine.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => router.push('/approvals')} className="text-xs gap-1.5">
            <ExternalLink className="w-3.5 h-3.5" /> Open Approvals Inbox
          </Button>
          {canManage && (
            <Button size="sm" onClick={() => savePolicy()}>
              Save Policy
            </Button>
          )}
        </div>
      </div>

      {/* Master Toggle */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <span className="text-sm font-bold text-foreground block">Master Approval Workflow</span>
            <span className="text-xs text-muted-foreground">
              When turned On, tasks across the workspace require approval before final completion. Turning Off preserves existing pending/completed approval records cleanly.
            </span>
          </div>
          <input
            type="checkbox"
            checked={masterEnabled}
            disabled={!canManage}
            onChange={(e) => {
              const next = e.target.checked;
              setMasterEnabled(next);
              savePolicy({ approvalMasterEnabled: next });
            }}
            className="w-5 h-5 rounded border-border text-primary cursor-pointer"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-border/60">
          <div>
            <label className="text-xs font-semibold text-foreground block mb-1">
              Default Multi-Stage Approval Workflow
            </label>
            <select
              value={defaultWorkflowId}
              disabled={!canManage}
              onChange={(e) => setDefaultWorkflowId(e.target.value)}
              className="w-full h-9 px-3 text-xs rounded-xl border border-border bg-input text-foreground"
            >
              <option value="">Workspace Default Reviewer Policy</option>
              {workflows.map((wf) => (
                <option key={wf.id} value={wf.id}>
                  {wf.name} ({wf.stages?.length || 1} stages)
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2 text-xs pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={blockPending}
                disabled={!canManage}
                onChange={(e) => setBlockPending(e.target.checked)}
                className="rounded border-border text-primary"
              />
              <span>Block task completion while internal approval is pending</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={requireCommentReject}
                disabled={!canManage}
                onChange={(e) => setRequireCommentReject(e.target.checked)}
                className="rounded border-border text-primary"
              />
              <span>Require mandatory reason when rejecting or requesting changes</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={requireCommentApprove}
                disabled={!canManage}
                onChange={(e) => setRequireCommentApprove(e.target.checked)}
                className="rounded border-border text-primary"
              />
              <span>Require sign-off comment on approval</span>
            </label>
          </div>
        </div>
      </div>

      {/* Approval Rules Management */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-foreground">Dynamic Approval Rules ({rules.length})</h3>
            <p className="text-xs text-muted-foreground">
              Evaluated top-down in priority order whenever a task is submitted or completed.
            </p>
          </div>
          {canManage && (
            <Button size="sm" variant="outline" onClick={openCreateModal} className="gap-1.5 text-xs">
              <Plus className="w-3.5 h-3.5" /> Add Approval Rule
            </Button>
          )}
        </div>

        {simResult && (
          <div className="p-3 rounded-xl border border-primary/30 bg-primary/5 text-xs flex items-center justify-between">
            <div className="flex items-center gap-2">
              {simResult.matched ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-500" />
              )}
              <span>
                Test simulation for <strong>{simResult.ruleName}</strong>:{' '}
                <strong>{simResult.matched ? 'MATCHED' : 'DID NOT MATCH'}</strong> (Priority:{' '}
                {simResult.evaluatedInput?.priority})
              </span>
            </div>
            <button onClick={() => setSimResult(null)} className="text-muted-foreground hover:text-foreground">
              Dismiss
            </button>
          </div>
        )}

        {rules.length === 0 ? (
          <div className="py-8 text-center border border-dashed border-border rounded-xl text-xs text-muted-foreground">
            <FileCheck2 className="w-6 h-6 mx-auto mb-2 opacity-60" />
            No conditional task approval rules configured yet.
          </div>
        ) : (
          <div className="space-y-2">
            {rules.map((rule, idx) => (
              <div
                key={rule.id}
                className="p-3.5 rounded-xl border border-border bg-surface flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                      #{idx + 1}
                    </span>
                    <span className="text-xs font-bold text-foreground">{rule.name}</span>
                    <Badge variant={rule.isActive ? 'success' : 'secondary'} className="text-[10px]">
                      {rule.isActive ? 'ACTIVE' : 'PAUSED'}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {rule.triggerMode}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Approver: {(rule.approverConfig?.approverType || 'WORKSPACE_OWNER').replace(/_/g, ' ')}
                    {rule.matchConditions?.priorities?.length
                      ? ` • Priorities: ${rule.matchConditions.priorities.join(', ')}`
                      : ''}
                    {rule.matchConditions?.recurringOnly ? ' • Recurring tasks only' : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => handleTestRule(rule)}
                    className="h-7 px-2 text-xs gap-1"
                  >
                    <Play className="w-3 h-3" /> Test
                  </Button>
                  {canManage && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={idx === 0}
                        onClick={() => handleMoveRule(idx, -1)}
                        className="h-7 w-7 p-0"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={idx === rules.length - 1}
                        onClick={() => handleMoveRule(idx, 1)}
                        className="h-7 w-7 p-0"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          await taskSettingsApi.archiveApprovalRule(rule.id);
                          loadRulesAndMeta();
                        }}
                        className="h-7 px-2 text-xs text-rose-500 hover:text-rose-600"
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Rule Creation Dialog */}
      <Dialog open={showRuleModal} onOpenChange={(o) => !o && setShowRuleModal(false)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Task Approval Rule</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveRule} className="space-y-3 text-xs">
            <Input
              label="Rule Name"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              placeholder="e.g., High Priority Engineering Sign-Off"
              required
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-medium block mb-1">Trigger Mode</label>
                <select
                  value={ruleTriggerMode}
                  onChange={(e) => setRuleTriggerMode(e.target.value as any)}
                  className="w-full h-9 px-2.5 rounded-xl border border-border bg-input text-foreground"
                >
                  <option value="ON_COMPLETION">On Task Completion</option>
                  <option value="ON_STATUS_CHANGE">On Status Transition</option>
                  <option value="MANUAL_SUBMIT">Manual Submission Only</option>
                </select>
              </div>
              <div>
                <label className="font-medium block mb-1">Approver Strategy</label>
                <select
                  value={ruleApproverType}
                  onChange={(e) => setRuleApproverType(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-xl border border-border bg-input text-foreground"
                >
                  <option value="DEPARTMENT_MANAGER">Department Manager</option>
                  <option value="PROJECT_OWNER">Project Owner</option>
                  <option value="REPORTING_MANAGER">Reporting Manager</option>
                  <option value="WORKSPACE_OWNER">Workspace Owner</option>
                </select>
              </div>
            </div>
            <div>
              <label className="font-medium block mb-1">Match Priorities (optional)</label>
              <div className="flex flex-wrap gap-1.5">
                {['URGENT', 'HIGH', 'MEDIUM', 'LOW'].map((p) => {
                  const sel = rulePriorities.includes(p);
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() =>
                        setRulePriorities(sel ? rulePriorities.filter((x) => x !== p) : [...rulePriorities, p])
                      }
                      className={`px-2.5 py-1 rounded-lg border text-[11px] ${
                        sel ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface'
                      }`}
                    >
                      {p}
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={ruleRecurringOnly}
                onChange={(e) => setRuleRecurringOnly(e.target.checked)}
              />
              <span>Apply only to recurring task occurrences</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={ruleAllowSelf}
                onChange={(e) => setRuleAllowSelf(e.target.checked)}
              />
              <span>Allow creator/assignee self-approval (not recommended)</span>
            </label>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setShowRuleModal(false)}>
                Cancel
              </Button>
              <Button type="submit">Save Approval Rule</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
