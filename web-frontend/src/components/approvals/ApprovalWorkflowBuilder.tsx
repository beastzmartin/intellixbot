'use client';

import React, { useState } from 'react';
import {
  Plus,
  Layers,
  Copy,
  Trash2,
  CheckCircle2,
  XCircle,
  Play,
  Archive,
  ArrowRight,
  Shield,
  Edit2,
  Clock,
  ChevronDown,
  Filter,
  Check,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  ApprovalWorkflow,
  ApprovalStage,
  ApprovalModuleType,
  ApproverType,
  StagePolicy,
  CreateApprovalWorkflowDto,
  approvalsApi,
} from '@/lib/api/approvals.api';

interface ApprovalWorkflowBuilderProps {
  workflows: ApprovalWorkflow[];
  loading: boolean;
  workspaceId: string;
  onRefresh: () => void;
  users?: Array<{ id: string; displayName: string }>;
  departments?: Array<{ id: string; name: string }>;
  projects?: Array<{ id: string; name: string }>;
}

export function ApprovalWorkflowBuilder({
  workflows,
  loading,
  workspaceId,
  onRefresh,
  users = [],
  departments = [],
  projects = [],
}: ApprovalWorkflowBuilderProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingWorkflow, setEditingWorkflow] = useState<ApprovalWorkflow | null>(null);
  const [simulationModalOpen, setSimulationModalOpen] = useState(false);
  const [simulationResult, setSimulationResult] = useState<any>(null);
  const [isSimulating, setIsSimulating] = useState(false);

  // Form State
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [module, setModule] = useState<ApprovalModuleType>('TASK');
  const [triggerEvent, setTriggerEvent] = useState('TASK_COMPLETION');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE' | 'DRAFT'>('ACTIVE');
  const [isDefault, setIsDefault] = useState(false);
  const [priority, setPriority] = useState(0);
  const [allowSelfApproval, setAllowSelfApproval] = useState(false);
  const [autoCompleteAction, setAutoCompleteAction] = useState(true);
  const [resubmissionMode, setResubmissionMode] = useState<'CURRENT_STAGE' | 'FIRST_STAGE'>('CURRENT_STAGE');
  const [deadlineHours, setDeadlineHours] = useState(48);

  const [stages, setStages] = useState<ApprovalStage[]>([
    {
      stageIndex: 1,
      name: 'Manager Review',
      approverType: 'REPORTING_MANAGER',
      policy: 'ANY_ONE',
      deadlineHours: 48,
    },
  ]);

  const [isSubmitting, setIsSubmitting] = useState(false);

  const openNewWorkflow = () => {
    setEditingWorkflow(null);
    setName('');
    setDescription('');
    setModule('TASK');
    setTriggerEvent('TASK_COMPLETION');
    setStatus('ACTIVE');
    setIsDefault(false);
    setPriority(0);
    setAllowSelfApproval(false);
    setAutoCompleteAction(true);
    setResubmissionMode('CURRENT_STAGE');
    setDeadlineHours(48);
    setStages([
      {
        stageIndex: 1,
        name: 'Manager Review',
        approverType: 'REPORTING_MANAGER',
        policy: 'ANY_ONE',
        deadlineHours: 48,
      },
    ]);
    setEditorOpen(true);
  };

  const openEditWorkflow = (wf: ApprovalWorkflow) => {
    setEditingWorkflow(wf);
    setName(wf.name);
    setDescription(wf.description || '');
    setModule(wf.module);
    setTriggerEvent(wf.triggerEvent || 'TASK_COMPLETION');
    setStatus(wf.status === 'ARCHIVED' ? 'DRAFT' : wf.status);
    setIsDefault(wf.isDefault);
    setPriority(wf.priority);
    setAllowSelfApproval(wf.allowSelfApproval);
    setAutoCompleteAction(wf.autoCompleteAction);
    setResubmissionMode(wf.resubmissionMode);
    setDeadlineHours(wf.deadlineHours || 48);
    setStages(wf.stages && wf.stages.length > 0 ? wf.stages : [
      {
        stageIndex: 1,
        name: 'Manager Review',
        approverType: 'REPORTING_MANAGER',
        policy: 'ANY_ONE',
        deadlineHours: 48,
      },
    ]);
    setEditorOpen(true);
  };

  const handleAddStage = () => {
    const nextIndex = stages.length + 1;
    setStages((prev) => [
      ...prev,
      {
        stageIndex: nextIndex,
        name: `Stage ${nextIndex} Review`,
        approverType: 'DEPARTMENT_HEAD',
        policy: 'ANY_ONE',
        deadlineHours: 48,
      },
    ]);
  };

  const handleRemoveStage = (index: number) => {
    if (stages.length <= 1) return;
    setStages((prev) =>
      prev
        .filter((_, i) => i !== index)
        .map((s, idx) => ({ ...s, stageIndex: idx + 1 })),
    );
  };

  const handleUpdateStage = (index: number, updates: Partial<ApprovalStage>) => {
    setStages((prev) =>
      prev.map((s, i) => (i === index ? { ...s, ...updates } : s)),
    );
  };

  const handleSaveWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    try {
      setIsSubmitting(true);
      const payload: CreateApprovalWorkflowDto = {
        name: name.trim(),
        description: description.trim() || undefined,
        module,
        triggerEvent,
        status,
        isDefault,
        priority: Number(priority),
        allowSelfApproval,
        autoCompleteAction,
        resubmissionMode,
        deadlineHours: Number(deadlineHours),
        stages,
      };

      if (editingWorkflow) {
        await approvalsApi.updateWorkflow(editingWorkflow.id, payload);
      } else {
        await approvalsApi.createWorkflow(workspaceId, payload);
      }

      setEditorOpen(false);
      onRefresh();
    } catch (err: any) {
      alert(err?.message || 'Failed to save approval workflow.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDuplicate = async (wfId: string) => {
    try {
      await approvalsApi.duplicateWorkflow(wfId);
      onRefresh();
    } catch (err: any) {
      alert('Failed to duplicate workflow');
    }
  };

  const handleToggleStatus = async (wf: ApprovalWorkflow) => {
    try {
      if (wf.status === 'ACTIVE') {
        await approvalsApi.deactivateWorkflow(wf.id);
      } else {
        await approvalsApi.activateWorkflow(wf.id);
      }
      onRefresh();
    } catch (err: any) {
      alert('Failed to update workflow status');
    }
  };

  const handleRunSimulation = async () => {
    try {
      setIsSimulating(true);
      const res = await approvalsApi.simulateWorkflow(workspaceId, {
        module: 'TASK',
        priority: 'HIGH',
      });
      setSimulationResult(res);
      setSimulationModalOpen(true);
    } catch (err: any) {
      alert('Simulation failed.');
    } finally {
      setIsSimulating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-foreground flex items-center gap-2">
            <Layers className="w-4 h-4 text-primary" />
            <span>Approval Workflow Definitions</span>
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Configure automated multi-level sign-off rules, dynamic approvers, and escalation deadlines.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={handleRunSimulation}
            disabled={isSimulating}
            className="text-xs gap-1.5"
          >
            <Play className="w-3.5 h-3.5 text-primary" />
            <span>Test / Simulate</span>
          </Button>
          <Button
            size="sm"
            onClick={openNewWorkflow}
            className="text-xs gap-1.5 bg-primary text-primary-foreground font-semibold shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>+ Create Workflow</span>
          </Button>
        </div>
      </div>

      {/* Workflows List */}
      {loading ? (
        <div className="p-12 text-center text-xs text-muted-foreground">
          Loading approval workflows...
        </div>
      ) : workflows.length === 0 ? (
        <div className="border border-dashed border-border rounded-2xl p-12 text-center max-w-sm mx-auto text-xs text-muted-foreground">
          <Layers className="w-8 h-8 mx-auto text-muted-foreground/60 mb-2" />
          <p className="font-semibold text-foreground">No approval workflows configured</p>
          <p className="mt-1">Create your first automated approval pipeline to start standardizing sign-offs.</p>
          <Button size="sm" onClick={openNewWorkflow} className="mt-4 text-xs">
            + New Workflow
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {workflows.map((wf) => {
            const stagesCount = wf.stages?.length ?? 1;

            return (
              <div
                key={wf.id}
                className="border border-border/80 bg-card rounded-2xl p-5 hover:border-primary/40 transition-all shadow-xs flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-foreground text-sm">{wf.name}</h3>
                      <Badge variant="outline" className="text-[10px] font-mono">
                        v{wf.version}
                      </Badge>
                      {wf.isDefault && (
                        <span className="text-[10px] bg-primary/10 text-primary font-bold px-1.5 py-0.5 rounded">
                          Default
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                        wf.status === 'ACTIVE'
                          ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20'
                          : 'bg-muted text-muted-foreground border-border'
                      }`}
                    >
                      {wf.status}
                    </span>
                  </div>

                  <p className="text-xs text-muted-foreground line-clamp-2">
                    {wf.description || 'No description provided.'}
                  </p>

                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground pt-1">
                    <Badge variant="outline" className="text-[10px] font-mono uppercase">
                      {wf.module}
                    </Badge>
                    <span>•</span>
                    <span>{stagesCount} approval stage{stagesCount > 1 ? 's' : ''}</span>
                    <span>•</span>
                    <span>Deadline: {wf.deadlineHours || 48}h</span>
                  </div>

                  {/* Visual Pipeline preview */}
                  <div className="pt-2 flex items-center gap-1.5 overflow-x-auto">
                    {(wf.stages || []).map((st, i) => (
                      <React.Fragment key={i}>
                        <div className="px-2 py-1 rounded bg-muted/50 border border-border text-[10px] font-semibold text-foreground whitespace-nowrap">
                          {st.name}
                        </div>
                        {i < (wf.stages?.length ?? 0) - 1 && (
                          <ArrowRight className="w-3 h-3 text-muted-foreground shrink-0" />
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-border">
                  <button
                    onClick={() => handleToggleStatus(wf)}
                    className="text-xs font-semibold text-muted-foreground hover:text-foreground"
                  >
                    {wf.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                  </button>

                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDuplicate(wf.id)}
                      className="h-7 text-xs text-muted-foreground"
                      title="Duplicate"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openEditWorkflow(wf)}
                      className="h-7 text-xs gap-1 font-semibold"
                    >
                      <Edit2 className="w-3 h-3" />
                      <span>Configure</span>
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Editor Drawer */}
      {editorOpen && (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex justify-end">
          <form
            onSubmit={handleSaveWorkflow}
            className="bg-card border-l border-border w-full max-w-xl h-full shadow-2xl flex flex-col text-xs animate-in slide-in-from-right duration-200"
          >
            {/* Header */}
            <div className="p-5 border-b border-border flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-foreground">
                  {editingWorkflow ? 'Configure Approval Workflow' : 'Create Approval Workflow'}
                </h3>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Define triggers, multi-stage approvers, and stage deadlines.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>

            {/* Form Fields */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div>
                <label className="font-semibold text-foreground block mb-1">Workflow Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Production Task Sign-off"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-8 px-2.5 text-xs bg-background border border-border rounded-lg outline-none focus:ring-1 focus:ring-primary text-foreground font-medium"
                />
              </div>

              <div>
                <label className="font-semibold text-foreground block mb-1">Description</label>
                <textarea
                  rows={2}
                  placeholder="Describe when this approval pipeline is applied..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full p-2.5 text-xs bg-background border border-border rounded-lg outline-none focus:ring-1 focus:ring-primary text-foreground"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-foreground block mb-1">Module</label>
                  <select
                    value={module}
                    onChange={(e) => setModule(e.target.value as any)}
                    className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg outline-none cursor-pointer text-foreground"
                  >
                    <option value="TASK">Task Approvals</option>
                    <option value="PROJECT">Project Approvals</option>
                    <option value="TIME_TRACKING">Time Tracking</option>
                    <option value="ATTENDANCE">Attendance Records</option>
                    <option value="CLIENT">Client Deliverables</option>
                    <option value="GENERAL">General</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-foreground block mb-1">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as any)}
                    className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg outline-none cursor-pointer text-foreground"
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                    <option value="DRAFT">Draft</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-foreground block mb-1">Deadline (Hours)</label>
                  <input
                    type="number"
                    min={1}
                    value={deadlineHours}
                    onChange={(e) => setDeadlineHours(Number(e.target.value))}
                    className="w-full h-8 px-2.5 text-xs bg-background border border-border rounded-lg outline-none text-foreground font-mono"
                  />
                </div>

                <div>
                  <label className="font-semibold text-foreground block mb-1">Resubmission Flow</label>
                  <select
                    value={resubmissionMode}
                    onChange={(e) => setResubmissionMode(e.target.value as any)}
                    className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg outline-none cursor-pointer text-foreground"
                  >
                    <option value="CURRENT_STAGE">Resume at current stage</option>
                    <option value="FIRST_STAGE">Restart from Stage 1</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-border">
                <label className="flex items-center gap-2 text-foreground font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isDefault}
                    onChange={(e) => setIsDefault(e.target.checked)}
                    className="rounded border-border text-primary"
                  />
                  <span>Set as workspace default for this module</span>
                </label>

                <label className="flex items-center gap-2 text-foreground font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowSelfApproval}
                    onChange={(e) => setAllowSelfApproval(e.target.checked)}
                    className="rounded border-border text-primary"
                  />
                  <span>Allow self-approval if approver is the requester</span>
                </label>

                <label className="flex items-center gap-2 text-foreground font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCompleteAction}
                    onChange={(e) => setAutoCompleteAction(e.target.checked)}
                    className="rounded border-border text-primary"
                  />
                  <span>Automatically complete source record upon final approval</span>
                </label>
              </div>

              {/* Stages Configuration */}
              <div className="pt-4 border-t border-border space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="font-bold text-sm text-foreground">Approval Stages</label>
                    <p className="text-[11px] text-muted-foreground">Sequential stages evaluated in order.</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleAddStage}
                    className="h-7 text-xs gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Stage</span>
                  </Button>
                </div>

                <div className="space-y-3">
                  {stages.map((st, idx) => (
                    <div key={idx} className="p-3.5 rounded-xl border border-border bg-muted/30 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-foreground">
                          Stage {st.stageIndex}
                        </span>
                        {stages.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveStage(idx)}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] text-muted-foreground font-medium block mb-0.5">Stage Title</label>
                          <input
                            type="text"
                            required
                            value={st.name}
                            onChange={(e) => handleUpdateStage(idx, { name: e.target.value })}
                            className="w-full h-7 px-2 text-xs bg-background border border-border rounded outline-none"
                          />
                        </div>

                        <div>
                          <label className="text-[11px] text-muted-foreground font-medium block mb-0.5">Approver Type</label>
                          <select
                            value={st.approverType}
                            onChange={(e) => handleUpdateStage(idx, { approverType: e.target.value as any })}
                            className="w-full h-7 px-2 text-xs bg-background border border-border rounded outline-none cursor-pointer"
                          >
                            <option value="REPORTING_MANAGER">Reporting Manager</option>
                            <option value="DEPARTMENT_HEAD">Department Head</option>
                            <option value="PROJECT_OWNER">Project Owner / Lead</option>
                            <option value="WORKSPACE_OWNER">Workspace Owner</option>
                            <option value="WORKSPACE_ADMIN">Workspace Admin</option>
                            <option value="SPECIFIC_USER">Specific Employee</option>
                          </select>
                        </div>
                      </div>

                      {st.approverType === 'SPECIFIC_USER' && (
                        <div>
                          <label className="text-[11px] text-muted-foreground font-medium block mb-0.5">Select Approver User</label>
                          <select
                            value={st.approverId || ''}
                            onChange={(e) => handleUpdateStage(idx, { approverId: e.target.value })}
                            className="w-full h-7 px-2 text-xs bg-background border border-border rounded outline-none cursor-pointer"
                          >
                            <option value="">Choose an employee...</option>
                            {users.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.displayName}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-border flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditorOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isSubmitting}
                className="bg-primary text-primary-foreground font-semibold"
              >
                {editingWorkflow ? 'Save Changes' : 'Create Workflow'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Simulation Result Modal */}
      {simulationModalOpen && simulationResult && (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <Play className="w-4 h-4 text-primary" />
                <span>Workflow Simulation Results</span>
              </h3>
              <button
                type="button"
                onClick={() => setSimulationModalOpen(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div className="p-3 bg-muted/40 rounded-xl space-y-1">
                <div className="flex items-center justify-between font-semibold">
                  <span>Evaluated Workflows:</span>
                  <span>{simulationResult.evaluatedCount}</span>
                </div>
                <div className="flex items-center justify-between font-semibold text-emerald-600">
                  <span>Matched Workflows:</span>
                  <span>{simulationResult.matchedCount}</span>
                </div>
              </div>

              {simulationResult.primaryMatch ? (
                <div className="p-3 border border-emerald-500/30 bg-emerald-500/5 rounded-xl space-y-2">
                  <span className="font-bold text-foreground block">
                    Active Match: {simulationResult.primaryMatch.workflow.name}
                  </span>
                  <div className="space-y-1 text-muted-foreground">
                    {simulationResult.primaryMatch.stages.map((st: any, i: number) => (
                      <div key={i} className="flex items-center justify-between">
                        <span>Stage {st.stageIndex}: {st.name}</span>
                        <span className="font-semibold text-foreground">
                          {st.resolvedApprovers?.[0]?.displayName || 'Resolved Approver'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground text-center py-2">
                  No active workflow matched the simulated criteria.
                </p>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-border">
              <Button size="sm" onClick={() => setSimulationModalOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
