'use client';

import React, { useState, useEffect } from 'react';
import {
  Zap,
  Plus,
  Play,
  Pause,
  Clock,
  CheckCircle2,
  AlertCircle,
  XCircle,
  History,
  Sparkles,
  Sliders,
  Trash2,
  FileCode,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  automationsApi,
  AutomationRule,
  AutomationExecution,
  CreateAutomationRuleDto,
} from '@/lib/api/automations.api';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

export default function AutomationsPage() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRule, setSelectedRule] = useState<AutomationRule | null>(null);
  const [executions, setExecutions] = useState<AutomationExecution[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showSimulateModal, setShowSimulateModal] = useState(false);
  const [simulatingRule, setSimulatingRule] = useState<AutomationRule | null>(null);
  const [simulationResult, setSimulationResult] = useState<any>(null);

  // Form states for Create Rule
  const [ruleName, setRuleName] = useState('');
  const [ruleDescription, setRuleDescription] = useState('');
  const [triggerType, setTriggerType] = useState('TASK_CREATED');
  const [conditionField, setConditionField] = useState('priority');
  const [conditionOperator, setConditionOperator] = useState('EQUALS');
  const [conditionValue, setConditionValue] = useState('URGENT');
  const [actionType, setActionType] = useState('UPDATE_TASK_STATUS');
  const [actionConfigValue, setActionConfigValue] = useState('IN_PROGRESS');

  const loadRules = async () => {
    if (!activeWorkspaceId) return;
    try {
      setLoading(true);
      const data = await automationsApi.listRules(activeWorkspaceId);
      setRules(data);
    } catch (err) {
      console.error('Failed to load rules', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRules();
  }, [activeWorkspaceId]);

  const toggleRuleStatus = async (rule: AutomationRule) => {
    if (!activeWorkspaceId) return;
    try {
      if (rule.status === 'ACTIVE') {
        await automationsApi.pauseRule(activeWorkspaceId, rule.id);
      } else {
        await automationsApi.activateRule(activeWorkspaceId, rule.id);
      }
      loadRules();
    } catch (err) {
      console.error('Failed to toggle rule status', err);
    }
  };

  const openHistory = async (rule: AutomationRule) => {
    if (!activeWorkspaceId) return;
    setSelectedRule(rule);
    setShowHistory(true);
    try {
      const execs = await automationsApi.getExecutions(activeWorkspaceId, rule.id);
      setExecutions(execs);
    } catch (err) {
      console.error('Failed to load executions', err);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !ruleName.trim()) return;

    let actionConfig: Record<string, any> = {};
    if (actionType === 'UPDATE_TASK_STATUS') {
      actionConfig = { status: actionConfigValue };
    } else if (actionType === 'UPDATE_TASK_PRIORITY') {
      actionConfig = { priority: actionConfigValue };
    } else if (actionType === 'ASSIGN_USER') {
      actionConfig = { strategy: 'ROUND_ROBIN' };
    } else if (actionType === 'ADD_COMMENT') {
      actionConfig = { content: actionConfigValue || 'Automated update applied.' };
    }

    const payload: CreateAutomationRuleDto = {
      name: ruleName.trim(),
      description: ruleDescription.trim() || undefined,
      executionPolicy: 'STOP_ON_FAILURE',
      scopeType: 'WORKSPACE',
      trigger: {
        type: triggerType,
      },
      conditionGroup: {
        operator: 'AND',
        conditions: [
          {
            field: conditionField,
            operator: conditionOperator,
            value: conditionValue,
          },
        ],
      },
      actions: [
        {
          type: actionType,
          config: actionConfig,
        },
      ],
    };

    try {
      await automationsApi.createRule(activeWorkspaceId, payload);
      setShowCreateModal(false);
      setRuleName('');
      setRuleDescription('');
      loadRules();
    } catch (err) {
      console.error('Failed to create rule', err);
    }
  };

  const handleSimulate = async () => {
    if (!activeWorkspaceId || !simulatingRule) return;
    try {
      const sampleTask = {
        title: 'Sample Urgent Task',
        priority: 'URGENT',
        status: 'BACKLOG',
      };
      const res = await automationsApi.simulateRule(
        activeWorkspaceId,
        simulatingRule.id,
        sampleTask,
      );
      setSimulationResult(res);
    } catch (err) {
      console.error('Simulation error', err);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground p-6 space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-primary/10 text-primary rounded-xl">
              <Zap className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold tracking-tight">Workflow Automations</h1>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Build no-code triggers, multi-condition rules, and automatic assignments with loop protection.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadRules} className="gap-1.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setShowCreateModal(true)} className="gap-1.5 text-xs">
            <Plus className="w-3.5 h-3.5" />
            New Automation Rule
          </Button>
        </div>
      </div>

      {/* Rules Grid */}
      {loading ? (
        <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
          Loading automation rules...
        </div>
      ) : rules.length === 0 ? (
        <div className="border border-dashed border-border rounded-2xl p-12 text-center max-w-lg mx-auto space-y-4">
          <div className="w-12 h-12 bg-primary/10 text-primary rounded-2xl flex items-center justify-center mx-auto">
            <Sparkles className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-sm font-semibold">No Automations Configured</h3>
            <p className="text-xs text-muted-foreground mt-1">
              Automate repetitive workflows, assign tasks by least workload, or notify channels automatically.
            </p>
          </div>
          <Button size="sm" onClick={() => setShowCreateModal(true)} className="text-xs gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            Create First Automation
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {rules.map((rule) => {
            const isActive = rule.status === 'ACTIVE';
            return (
              <div
                key={rule.id}
                className="border border-border/80 bg-card rounded-2xl p-5 space-y-4 shadow-sm hover:border-primary/40 transition-all flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        'text-[10px] font-semibold px-2 py-0.5 rounded-full border',
                        isActive
                          ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20'
                          : 'bg-amber-500/10 text-amber-600 border-amber-500/20'
                      )}
                    >
                      {rule.status}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      v{rule.activeVersion}
                    </span>
                  </div>
                  <h3 className="font-semibold text-sm mt-2">{rule.name}</h3>
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                    {rule.description || 'No description provided.'}
                  </p>
                </div>

                <div className="pt-3 border-t border-border flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleRuleStatus(rule)}
                      className="h-8 px-2.5 text-xs gap-1.5"
                    >
                      {isActive ? (
                        <>
                          <Pause className="w-3.5 h-3.5 text-amber-500" />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 text-emerald-500" />
                          Activate
                        </>
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setSimulatingRule(rule);
                        setSimulationResult(null);
                        setShowSimulateModal(true);
                      }}
                      className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                    >
                      Simulate
                    </Button>
                  </div>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openHistory(rule)}
                    className="h-8 px-2.5 text-xs gap-1 text-muted-foreground"
                  >
                    <History className="w-3.5 h-3.5" />
                    History
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Execution History Drawer */}
      {showHistory && (
        <div className="fixed inset-y-0 right-0 w-full sm:w-96 bg-card border-l border-border z-50 p-5 shadow-2xl flex flex-col space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <h2 className="font-semibold text-sm">Execution History</h2>
              <p className="text-xs text-muted-foreground truncate">
                {selectedRule?.name || 'All Executions'}
              </p>
            </div>
            <button
              onClick={() => setShowHistory(false)}
              className="text-muted-foreground hover:text-foreground p-1 rounded-lg"
            >
              ✕
            </button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-3">
            {executions.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-8">
                No executions recorded yet.
              </p>
            ) : (
              executions.map((exec) => (
                <div
                  key={exec.id}
                  className="p-3 rounded-xl border border-border/60 bg-background/50 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded text-[10px] font-semibold',
                        exec.status === 'SUCCESS'
                          ? 'bg-emerald-500/10 text-emerald-600'
                          : exec.status === 'PARTIAL_SUCCESS'
                          ? 'bg-amber-500/10 text-amber-600'
                          : 'bg-rose-500/10 text-rose-600'
                      )}
                    >
                      {exec.status}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {new Date(exec.startedAt).toLocaleTimeString()}
                    </span>
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Trigger: <span className="text-foreground font-mono">{exec.triggerEvent}</span>
                  </div>
                  {exec.durationMs !== undefined && (
                    <div className="text-[10px] text-muted-foreground">
                      Duration: {exec.durationMs}ms
                    </div>
                  )}
                  {exec.errorDetails && (
                    <div className="p-2 bg-rose-500/10 text-rose-600 rounded text-[10px] font-mono break-all">
                      {exec.errorDetails}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Visual Rule Builder Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl w-full max-w-xl p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-primary" />
                <h3 className="font-semibold text-sm">Visual Workflow Automation Builder</h3>
              </div>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-muted-foreground hover:text-foreground p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateRule} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium mb-1">Rule Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Auto-assign urgent bugs"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs focus:ring-1 focus:ring-primary outline-none"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  placeholder="Describe when this workflow executes..."
                  value={ruleDescription}
                  onChange={(e) => setRuleDescription(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs focus:ring-1 focus:ring-primary outline-none"
                />
              </div>

              {/* Trigger Block */}
              <div className="p-3 border border-border rounded-xl bg-background/50 space-y-2">
                <span className="font-semibold text-[11px] text-primary uppercase tracking-wider">
                  ⚡ 1. When this happens (Trigger)
                </span>
                <select
                  value={triggerType}
                  onChange={(e) => setTriggerType(e.target.value)}
                  className="w-full bg-card border border-border rounded-lg px-3 py-2 text-xs outline-none"
                >
                  <option value="TASK_CREATED">Task Created</option>
                  <option value="TASK_STATUS_CHANGED">Task Status Changed</option>
                  <option value="TASK_PRIORITY_CHANGED">Task Priority Changed</option>
                  <option value="TASK_DUE_DATE_PASSED">Due Date Approaching or Passed</option>
                </select>
              </div>

              {/* Condition Block */}
              <div className="p-3 border border-border rounded-xl bg-background/50 space-y-2">
                <span className="font-semibold text-[11px] text-primary uppercase tracking-wider">
                  🔍 2. And if these conditions match
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={conditionField}
                    onChange={(e) => setConditionField(e.target.value)}
                    className="bg-card border border-border rounded-lg px-2 py-1.5 text-xs outline-none"
                  >
                    <option value="priority">Priority</option>
                    <option value="status">Status</option>
                    <option value="title">Title</option>
                  </select>
                  <select
                    value={conditionOperator}
                    onChange={(e) => setConditionOperator(e.target.value)}
                    className="bg-card border border-border rounded-lg px-2 py-1.5 text-xs outline-none"
                  >
                    <option value="EQUALS">Equals</option>
                    <option value="NOT_EQUALS">Does not equal</option>
                    <option value="CONTAINS">Contains</option>
                  </select>
                  <input
                    type="text"
                    value={conditionValue}
                    onChange={(e) => setConditionValue(e.target.value)}
                    className="bg-card border border-border rounded-lg px-2 py-1.5 text-xs outline-none"
                  />
                </div>
              </div>

              {/* Action Block */}
              <div className="p-3 border border-border rounded-xl bg-background/50 space-y-2">
                <span className="font-semibold text-[11px] text-primary uppercase tracking-wider">
                  🎯 3. Then perform this action
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={actionType}
                    onChange={(e) => setActionType(e.target.value)}
                    className="bg-card border border-border rounded-lg px-2 py-1.5 text-xs outline-none"
                  >
                    <option value="UPDATE_TASK_STATUS">Update Status</option>
                    <option value="UPDATE_TASK_PRIORITY">Update Priority</option>
                    <option value="ASSIGN_USER">Auto-Assign (Round Robin)</option>
                    <option value="ADD_COMMENT">Add Automated Comment</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Value / Note"
                    value={actionConfigValue}
                    onChange={(e) => setActionConfigValue(e.target.value)}
                    className="bg-card border border-border rounded-lg px-2 py-1.5 text-xs outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowCreateModal(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm">
                  Create Rule
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dry Run Simulation Modal */}
      {showSimulateModal && simulatingRule && (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-semibold text-sm">Dry-Run Rule Simulation</h3>
              <button
                onClick={() => setShowSimulateModal(false)}
                className="text-muted-foreground hover:text-foreground p-1 rounded-lg"
              >
                ✕
              </button>
            </div>
            <p className="text-muted-foreground text-[11px]">
              Simulate rule <strong>{simulatingRule.name}</strong> against a synthetic sample task without committing any database mutations.
            </p>

            <Button onClick={handleSimulate} size="sm" className="w-full gap-1.5">
              <Play className="w-3.5 h-3.5" />
              Run Simulation
            </Button>

            {simulationResult && (
              <div className="p-3 bg-background/80 rounded-xl border border-border space-y-2">
                <div className="flex items-center justify-between">
                  <span>Conditions Evaluated:</span>
                  <span
                    className={cn(
                      'font-semibold px-2 py-0.5 rounded text-[10px]',
                      simulationResult.conditionsPassed
                        ? 'bg-emerald-500/10 text-emerald-600'
                        : 'bg-rose-500/10 text-rose-600'
                    )}
                  >
                    {simulationResult.conditionsPassed ? 'PASSED (Action would fire)' : 'FAILED'}
                  </span>
                </div>
                <div className="text-[10px] text-muted-foreground">
                  Simulated Actions:{' '}
                  {simulationResult.simulatedActions?.length || 0}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
