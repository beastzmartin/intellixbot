'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { CheckSquare, ExternalLink, ShieldCheck, FileCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  WorkspaceTaskSettingsBundle,
  ORIGIN_LABELS,
  taskSettingsApi,
} from '@/lib/api/task-settings.api';
import { workspacesApi } from '@/lib/api/workspaces.api';

interface ChecklistsTabProps {
  workspaceId: string;
  bundle: WorkspaceTaskSettingsBundle;
  onUpdated: (bundle: WorkspaceTaskSettingsBundle, msg?: string) => void;
  onStatusChange: (status: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => void;
}

const PROOF_TYPE_OPTIONS = [
  { id: 'COMMENT', label: 'Text Comment' },
  { id: 'PHOTO', label: 'Photo Upload' },
  { id: 'VIDEO', label: 'Video Upload' },
  { id: 'DOCUMENT', label: 'Document (PDF/Doc)' },
  { id: 'MULTI', label: 'Multi-Evidence' },
  { id: 'CUSTOM', label: 'Custom Structured Form' },
];

export function ChecklistsTab({ workspaceId, bundle, onUpdated, onStatusChange }: ChecklistsTabProps) {
  const router = useRouter();
  const canManage = bundle.capabilities?.canManageChecklists ?? false;
  const eff = bundle.effective;

  const [showPage, setShowPage] = useState(eff.checklistShowPage);
  const [autoComplete, setAutoComplete] = useState(eff.checklistAutoCompleteTask);
  const [blockOpen, setBlockOpen] = useState(eff.checklistBlockCompletionOpen);
  const [approveEach, setApproveEach] = useState(eff.checklistRequireApprovalItem);
  const [reviewerStrategy, setReviewerStrategy] = useState(eff.checklistReviewerStrategy);
  const [defaultReviewerId, setDefaultReviewerId] = useState(eff.checklistDefaultReviewerUserId || '');
  const [allowSelf, setAllowSelf] = useState(eff.checklistAllowSelfApproval);
  const [requireProof, setRequireProof] = useState(eff.checklistRequireProof);
  const [proofTypes, setProofTypes] = useState<string[]>(eff.checklistAllowedProofTypes);
  const [members, setMembers] = useState<any[]>([]);

  useEffect(() => {
    setShowPage(bundle.effective.checklistShowPage);
    setAutoComplete(bundle.effective.checklistAutoCompleteTask);
    setBlockOpen(bundle.effective.checklistBlockCompletionOpen);
    setApproveEach(bundle.effective.checklistRequireApprovalItem);
    setReviewerStrategy(bundle.effective.checklistReviewerStrategy);
    setDefaultReviewerId(bundle.effective.checklistDefaultReviewerUserId || '');
    setAllowSelf(bundle.effective.checklistAllowSelfApproval);
    setRequireProof(bundle.effective.checklistRequireProof);
    setProofTypes(bundle.effective.checklistAllowedProofTypes);
  }, [bundle]);

  useEffect(() => {
    workspacesApi.getMembers(workspaceId, { status: 'ACTIVE' }).then(setMembers).catch(() => []);
  }, [workspaceId]);

  const autoSavePatch = async (patch: Record<string, any>) => {
    if (!canManage) return;
    try {
      onStatusChange('saving');
      const updated = await taskSettingsApi.updateChecklists(workspaceId, patch);
      onUpdated(updated, 'Checklist setting saved');
      onStatusChange('saved');
    } catch (err: any) {
      onStatusChange('error', err?.message || 'Failed to save checklist policy');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-foreground">Checklist Automation, Proof & Approvals</h2>
            <Badge variant="outline" className="text-[10px]">
              {ORIGIN_LABELS[bundle.sources.checklistBlockCompletionOpen]}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Changes save automatically while preserving all historical checklist items, proofs, and audit records.
          </p>
        </div>
        {showPage && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => router.push('/checklists')}
            className="text-xs gap-1.5 shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open Checklists Review Page
          </Button>
        )}
      </div>

      {/* Show the page & Stop completing toggles */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-5">
        <label className="flex items-center justify-between gap-4 cursor-pointer">
          <div>
            <span className="text-sm font-semibold text-foreground block">Show the page</span>
            <span className="text-xs text-muted-foreground">
              Enables the centralized <strong>Checklists</strong> review workspace (/checklists) for reviewing proofs across tasks.
            </span>
          </div>
          <input
            type="checkbox"
            checked={showPage}
            disabled={!canManage}
            onChange={(e) => {
              const v = e.target.checked;
              setShowPage(v);
              autoSavePatch({ checklistShowPage: v });
            }}
            className="w-4 h-4 rounded border-border text-primary"
          />
        </label>

        <div className="pt-4 border-t border-border/60 space-y-2">
          <span className="text-sm font-semibold text-foreground block">Complete the task by itself</span>
          <p className="text-xs text-muted-foreground">
            Automatically completes the parent task once every required checklist item is finished and approved.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            {[
              { id: 'OFF', label: 'Off', desc: 'Manual task completion' },
              { id: 'RECURRING_ONLY', label: 'On — Recurring Only', desc: 'Auto-completes recurring instances' },
              { id: 'ALL_TASKS', label: 'On — All Tasks', desc: 'Auto-completes any matching task' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={!canManage}
                onClick={() => {
                  setAutoComplete(opt.id as any);
                  autoSavePatch({ checklistAutoCompleteTask: opt.id });
                }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  autoComplete === opt.id
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                    : 'border-border bg-surface hover:bg-surface-hover'
                }`}
              >
                <span className="text-xs font-bold text-foreground block">{opt.label}</span>
                <span className="text-[11px] text-muted-foreground">{opt.desc}</span>
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center justify-between gap-4 pt-4 border-t border-border/60 cursor-pointer">
          <div>
            <span className="text-sm font-semibold text-foreground block">
              Stop completing while checks are open
            </span>
            <span className="text-xs text-muted-foreground">
              Prevents moving a task to Done or marking it completed until all checklist items are finished and approved.
            </span>
          </div>
          <input
            type="checkbox"
            checked={blockOpen}
            disabled={!canManage}
            onChange={(e) => {
              const v = e.target.checked;
              setBlockOpen(v);
              autoSavePatch({ checklistBlockCompletionOpen: v });
            }}
            className="w-4 h-4 rounded border-border text-primary"
          />
        </label>
      </div>

      {/* Per-item approval workflow */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <label className="flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-primary mt-0.5 shrink-0" />
            <div>
              <span className="text-sm font-semibold text-foreground block">Approve each check</span>
              <span className="text-xs text-muted-foreground">
                Requires reviewer approval for each completed checklist item before it unlocks task completion.
              </span>
            </div>
          </div>
          <input
            type="checkbox"
            checked={approveEach}
            disabled={!canManage}
            onChange={(e) => {
              const v = e.target.checked;
              setApproveEach(v);
              autoSavePatch({ checklistRequireApprovalItem: v });
            }}
            className="w-4 h-4 rounded border-border text-primary"
          />
        </label>

        {approveEach && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-border/60">
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">
                Default Checklist Reviewer
              </label>
              <select
                value={reviewerStrategy}
                disabled={!canManage}
                onChange={(e) => {
                  setReviewerStrategy(e.target.value);
                  autoSavePatch({ checklistReviewerStrategy: e.target.value });
                }}
                className="w-full h-9 px-3 text-xs rounded-xl border border-border bg-input text-foreground"
              >
                <option value="TASK_CREATOR">Task Creator / Assigner</option>
                <option value="REPORTING_MANAGER">Reporting Manager</option>
                <option value="DEPARTMENT_MANAGER">Department Manager</option>
                <option value="PROJECT_OWNER">Project Owner</option>
                <option value="WORKSPACE_ADMIN">Workspace Admin</option>
                <option value="SPECIFIC_USER">Specific Workspace Member</option>
              </select>
            </div>

            {reviewerStrategy === 'SPECIFIC_USER' && (
              <div>
                <label className="text-xs font-semibold text-foreground block mb-1">Select Reviewer</label>
                <select
                  value={defaultReviewerId}
                  disabled={!canManage}
                  onChange={(e) => {
                    setDefaultReviewerId(e.target.value);
                    autoSavePatch({ checklistDefaultReviewerUserId: e.target.value || null });
                  }}
                  className="w-full h-9 px-3 text-xs rounded-xl border border-border bg-input text-foreground"
                >
                  <option value="">Choose member...</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.user.displayName || m.user.phoneNumber}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <label className="flex items-center gap-2 text-xs cursor-pointer md:col-span-2">
              <input
                type="checkbox"
                checked={allowSelf}
                disabled={!canManage}
                onChange={(e) => {
                  setAllowSelf(e.target.checked);
                  autoSavePatch({ checklistAllowSelfApproval: e.target.checked });
                }}
              />
              <span>Allow assignees to self-approve their own checklist submissions (disabled by default)</span>
            </label>
          </div>
        )}
      </div>

      {/* Proof enforcement */}
      <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
        <label className="flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-start gap-2.5">
            <FileCheck className="w-4 h-4 text-emerald-500 mt-0.5 shrink-0" />
            <div>
              <span className="text-sm font-semibold text-foreground block">Ask for proof on a check</span>
              <span className="text-xs text-muted-foreground">
                Requires proof submission (comment, photo, video, document, or custom input) before an item can be marked completed.
              </span>
            </div>
          </div>
          <input
            type="checkbox"
            checked={requireProof}
            disabled={!canManage}
            onChange={(e) => {
              const v = e.target.checked;
              setRequireProof(v);
              autoSavePatch({ checklistRequireProof: v });
            }}
            className="w-4 h-4 rounded border-border text-primary"
          />
        </label>

        {requireProof && (
          <div className="pt-3 border-t border-border/60 space-y-2">
            <span className="text-xs font-semibold text-foreground block">Allowed Proof Formats</span>
            <div className="flex flex-wrap gap-2">
              {PROOF_TYPE_OPTIONS.map((pt) => {
                const selected = proofTypes.includes(pt.id);
                return (
                  <button
                    key={pt.id}
                    type="button"
                    disabled={!canManage}
                    onClick={() => {
                      const next = selected
                        ? proofTypes.filter((x) => x !== pt.id)
                        : [...proofTypes, pt.id];
                      const nonEmpty = next.length > 0 ? next : ['COMMENT'];
                      setProofTypes(nonEmpty);
                      autoSavePatch({ checklistAllowedProofTypes: nonEmpty });
                    }}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer ${
                      selected
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-surface border-border text-foreground'
                    }`}
                  >
                    {pt.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
