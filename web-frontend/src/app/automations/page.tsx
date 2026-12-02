'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Filter,
  History,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Sliders,
  Zap,
} from 'lucide-react';
import { Badge, type BadgeProps } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  AutomationExecution,
  AutomationRule,
  CreateAutomationRuleDto,
  automationsApi,
} from '@/lib/api/automations.api';
import { humanize } from '@/lib/tasks/task-format';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

const EXEC_STATUS_BADGE: Record<string, BadgeProps['variant']> = {
  SUCCESS: 'success',
  PARTIAL_SUCCESS: 'warning',
  FAILED: 'destructive',
};

const SELECT_CLS =
  'h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary';

export default function AutomationsPage() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [selectedRule, setSelectedRule] = useState<AutomationRule | null>(null);
  const [executions, setExecutions] = useState<AutomationExecution[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingRule, setCreatingRule] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [showSimulateModal, setShowSimulateModal] = useState(false);
  const [simulatingRule, setSimulatingRule] = useState<AutomationRule | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [simulationError, setSimulationError] = useState<string | null>(null);
  const [simulationResult, setSimulationResult] = useState<any>(null);

  // Create Rule form states
  const [ruleName, setRuleName] = useState('');
  const [ruleDescription, setRuleDescription] = useState('');
  const [triggerType, setTriggerType] = useState('TASK_CREATED');
  const [conditionField, setConditionField] = useState('priority');
  const [conditionOperator, setConditionOperator] = useState('EQUALS');
  const [conditionValue, setConditionValue] = useState('URGENT');
  const [actionType, setActionType] = useState('UPDATE_TASK_STATUS');
  const [actionConfigValue, setActionConfigValue] = useState('IN_PROGRESS');

  const loadRules = useCallback(async () => {
    if (!activeWorkspaceId) {
      setRules([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const data = await automationsApi.listRules(activeWorkspaceId);
      setRules(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load automation rules.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const toggleRuleStatus = async (rule: AutomationRule) => {
    if (!activeWorkspaceId) return;
    try {
      setTogglingId(rule.id);
      if (rule.status === 'ACTIVE') {
        await automationsApi.pauseRule(activeWorkspaceId, rule.id);
      } else {
        await automationsApi.activateRule(activeWorkspaceId, rule.id);
      }
      await loadRules();
    } catch (err: any) {
      setError(err?.message || 'Unable to update rule status.');
    } finally {
      setTogglingId(null);
    }
  };

  const openHistory = async (rule: AutomationRule) => {
    if (!activeWorkspaceId) return;
    setSelectedRule(rule);
    setShowHistory(true);
    setHistoryLoading(true);
    try {
      const execs = await automationsApi.getExecutions(activeWorkspaceId, rule.id);
      setExecutions(Array.isArray(execs) ? execs : []);
    } catch {
      setExecutions([]);
    } finally {
      setHistoryLoading(false);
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
      trigger: { type: triggerType },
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
      setCreatingRule(true);
      setCreateError(null);
      await automationsApi.createRule(activeWorkspaceId, payload);
      setShowCreateModal(false);
      setRuleName('');
      setRuleDescription('');
      await loadRules();
    } catch (err: any) {
      setCreateError(err?.message || 'Failed to create automation rule.');
    } finally {
      setCreatingRule(false);
    }
  };

  const handleSimulate = async () => {
    if (!activeWorkspaceId || !simulatingRule) return;
    try {
      setSimulating(true);
      setSimulationError(null);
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
    } catch (err: any) {
      setSimulationError(err?.message || 'Simulation failed.');
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-border pb-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2.5">
            <Zap className="h-5 w-5 text-primary-ink" aria-hidden="true" />
            <h1 className="text-xl font-medium tracking-tight text-foreground">
              Workflow automations
            </h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Configure event triggers, deterministic conditions, and automatic actions with loop protection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadRules()}
            disabled={loading}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden="true" />
            Refresh
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setCreateError(null);
              setShowCreateModal(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New automation rule
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadRules()}>
            Retry
          </Button>
        </div>
      )}

      {/* Rules Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          <Skeleton className="h-44 rounded-xl" />
          <Skeleton className="h-44 rounded-xl" />
          <Skeleton className="h-44 rounded-xl" />
        </div>
      ) : rules.length === 0 ? (
        <EmptyStatePanel
          variant="automations"
          title="No automations configured"
          description="Automate repetitive status updates, priority escalation, or round-robin task assignments across your workspace."
          action={
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setCreateError(null);
                setShowCreateModal(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Create first automation
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {rules.map((rule) => {
            const isActive = rule.status === 'ACTIVE';
            return (
              <div
                key={rule.id}
                className="flex flex-col justify-between space-y-4 rounded-xl border border-border bg-surface p-5 transition-colors hover:border-border-strong"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant={isActive ? 'success' : 'warning'}>
                      {humanize(rule.status)}
                    </Badge>
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      v{rule.activeVersion}
                    </span>
                  </div>
                  <h3 className="mt-2.5 text-[14px] font-medium text-foreground">{rule.name}</h3>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                    {rule.description || 'No description provided.'}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-3">
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={togglingId === rule.id}
                      onClick={() => void toggleRuleStatus(rule)}
                      className="h-8 px-2.5 text-xs"
                    >
                      {isActive ? (
                        <>
                          <Pause className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                          Activate
                        </>
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setSimulatingRule(rule);
                        setSimulationResult(null);
                        setSimulationError(null);
                        setShowSimulateModal(true);
                      }}
                      className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                    >
                      Simulate
                    </Button>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void openHistory(rule)}
                    className="h-8 px-2.5 text-xs"
                  >
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    History
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Execution History Side Drawer */}
      <Dialog
        open={showHistory}
        onClose={() => setShowHistory(false)}
        variant="side"
        title="Execution history"
        description={selectedRule?.name || 'Recent automation runs'}
      >
        <div className="space-y-3">
          {historyLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-20 rounded-xl" />
            </div>
          ) : executions.length === 0 ? (
            <EmptyStatePanel
              variant="automations"
              title="No executions yet"
              description="Triggered runs and timing metrics for this rule will appear here."
              className="py-10"
            />
          ) : (
            executions.map((exec) => (
              <div
                key={exec.id}
                className="space-y-2 rounded-xl border border-border bg-surface p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <Badge variant={EXEC_STATUS_BADGE[exec.status] ?? 'destructive'}>
                    {humanize(exec.status)}
                  </Badge>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {new Date(exec.startedAt).toLocaleTimeString()}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground">
                  Trigger:{' '}
                  <span className="font-mono text-foreground">{exec.triggerEvent}</span>
                </div>
                {exec.durationMs !== undefined && (
                  <div className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    Duration: {exec.durationMs}ms
                  </div>
                )}
                {exec.errorDetails && (
                  <div className="break-all rounded-lg border border-destructive/20 bg-destructive/10 p-2 font-mono text-[11px] text-destructive">
                    {exec.errorDetails}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </Dialog>

      {/* Rule Builder Modal */}
      <Dialog
        open={showCreateModal}
        onClose={() => {
          if (!creatingRule) setShowCreateModal(false);
        }}
        title="Workflow rule builder"
        description="Define trigger events, matching conditions, and target actions."
        className="max-w-xl"
      >
        <form onSubmit={handleCreateRule} className="space-y-4 text-xs">
          {createError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{createError}</span>
            </div>
          )}

          <Input
            id="automation-rule-name"
            label="Rule name *"
            required
            placeholder="e.g., Escalate urgent backlog items"
            value={ruleName}
            onChange={(e) => setRuleName(e.target.value)}
            autoFocus
          />

          <div className="space-y-1.5">
            <label htmlFor="automation-rule-desc" className="block text-xs font-medium text-foreground">
              Description (optional)
            </label>
            <textarea
              id="automation-rule-desc"
              rows={2}
              placeholder="Describe when and why this workflow executes..."
              value={ruleDescription}
              onChange={(e) => setRuleDescription(e.target.value)}
              className="w-full rounded-lg border border-input-border bg-input px-3 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary"
            />
          </div>

          {/* 01 Trigger */}
          <div className="space-y-2 rounded-xl border border-border bg-muted/35 p-3.5">
            <div className="flex items-center gap-2 text-xs font-medium text-foreground">
              <Zap className="h-3.5 w-3.5 text-primary-ink" aria-hidden="true" />
              <span className="font-mono text-muted-foreground tabular-nums">01</span>
              <span>When this happens (trigger)</span>
            </div>
            <select
              aria-label="Trigger event"
              value={triggerType}
              onChange={(e) => setTriggerType(e.target.value)}
              className={SELECT_CLS}
            >
              <option value="TASK_CREATED">Task created</option>
              <option value="TASK_STATUS_CHANGED">Task status changed</option>
              <option value="TASK_PRIORITY_CHANGED">Task priority changed</option>
              <option value="TASK_DUE_DATE_PASSED">Due date approaching or passed</option>
            </select>
          </div>

          {/* 02 Conditions */}
          <div className="space-y-2 rounded-xl border border-border bg-muted/35 p-3.5">
            <div className="flex items-center gap-2 text-xs font-medium text-foreground">
              <Filter className="h-3.5 w-3.5 text-primary-ink" aria-hidden="true" />
              <span className="font-mono text-muted-foreground tabular-nums">02</span>
              <span>If these conditions match</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                aria-label="Condition field"
                value={conditionField}
                onChange={(e) => setConditionField(e.target.value)}
                className={SELECT_CLS}
              >
                <option value="priority">Priority</option>
                <option value="status">Status</option>
                <option value="title">Title</option>
              </select>
              <select
                aria-label="Condition operator"
                value={conditionOperator}
                onChange={(e) => setConditionOperator(e.target.value)}
                className={SELECT_CLS}
              >
                <option value="EQUALS">Equals</option>
                <option value="NOT_EQUALS">Does not equal</option>
                <option value="CONTAINS">Contains</option>
              </select>
              <Input
                aria-label="Condition value"
                value={conditionValue}
                onChange={(e) => setConditionValue(e.target.value)}
              />
            </div>
          </div>

          {/* 03 Action */}
          <div className="space-y-2 rounded-xl border border-border bg-muted/35 p-3.5">
            <div className="flex items-center gap-2 text-xs font-medium text-foreground">
              <Sliders className="h-3.5 w-3.5 text-primary-ink" aria-hidden="true" />
              <span className="font-mono text-muted-foreground tabular-nums">03</span>
              <span>Then perform action</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                aria-label="Action type"
                value={actionType}
                onChange={(e) => setActionType(e.target.value)}
                className={SELECT_CLS}
              >
                <option value="UPDATE_TASK_STATUS">Update status</option>
                <option value="UPDATE_TASK_PRIORITY">Update priority</option>
                <option value="ASSIGN_USER">Auto-assign (round robin)</option>
                <option value="ADD_COMMENT">Add automated comment</option>
              </select>
              <Input
                aria-label="Action value or note"
                placeholder="Value / note"
                value={actionConfigValue}
                onChange={(e) => setActionConfigValue(e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={creatingRule}
              onClick={() => setShowCreateModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={creatingRule}>
              Create rule
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Dry-Run Simulation Modal */}
      <Dialog
        open={Boolean(showSimulateModal && simulatingRule)}
        onClose={() => setShowSimulateModal(false)}
        title="Dry-run rule simulation"
        description={
          simulatingRule
            ? `Evaluate "${simulatingRule.name}" against a synthetic task payload without mutating records.`
            : undefined
        }
        className="max-w-md"
      >
        {simulatingRule && (
          <div className="space-y-4 text-xs">
            {simulationError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-destructive"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{simulationError}</span>
              </div>
            )}

            <Button
              type="button"
              size="sm"
              loading={simulating}
              onClick={() => void handleSimulate()}
              className="w-full"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Run simulation
            </Button>

            {simulationResult && (
              <div className="space-y-2 rounded-xl border border-border bg-muted/35 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Conditions evaluated</span>
                  <Badge variant={simulationResult.conditionsPassed ? 'success' : 'destructive'}>
                    {simulationResult.conditionsPassed ? 'Passed — action fires' : 'Did not match'}
                  </Badge>
                </div>
                <div className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  Simulated actions: {simulationResult.simulatedActions?.length || 0}
                </div>
              </div>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}
