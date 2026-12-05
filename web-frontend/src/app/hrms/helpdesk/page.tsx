'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Lock, MessageSquare, Plus, ShieldAlert } from 'lucide-react';
import { HrmsShell } from '@/components/hrms/HrmsShell';
import { LifecycleStatusBadge, LifecycleSubNav, SectionTabBar } from '@/components/hrms/LifecycleSubNav';
import { NativeModalDialog } from '@/components/hrms/PayrollSubNav';
import { hrmsLifecycleApi } from '@/lib/api/hrms-lifecycle.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function HrmsHelpdeskPage() {
  const { activeWorkspaceId: wsId, hasPermission } = useWorkspace();
  const canManageTickets = hasPermission('hrms.helpdesk.manage');
  const canManageGrievances = hasPermission('hrms.grievances.manage');

  const [tab, setTab] = useState<'tickets' | 'grievances'>('tickets');
  const [tickets, setTickets] = useState<any[]>([]);
  const [grievances, setGrievances] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showTicketModal, setShowTicketModal] = useState(false);
  const [showGrievanceModal, setShowGrievanceModal] = useState(false);
  const [activeTicket, setActiveTicket] = useState<any | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyStatus, setReplyStatus] = useState('');

  const [ticketForm, setTicketForm] = useState({ category: 'HR_QUERY', subject: '', description: '', priority: 'MEDIUM', isConfidential: false });
  const [grievanceForm, setGrievanceForm] = useState({ category: 'WORKPLACE_CONDUCT', severity: 'MEDIUM', isAnonymous: false, description: '' });

  const load = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setError(null);
    try {
      const [tRes, gRes] = await Promise.all([
        hrmsLifecycleApi.listTickets(wsId).catch(() => []),
        hrmsLifecycleApi.listGrievances(wsId).catch(() => ({ canManage: false, items: [] })),
      ]);
      setTickets(tRes || []);
      setGrievances(gRes?.items || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load helpdesk records.');
    } finally {
      setLoading(false);
    }
  }, [wsId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <HrmsShell
      title="HR Helpdesk & Confidential Grievances"
      subtitle="Employee service requests, threaded HR support, and encrypted confidential grievance reporting with restricted escalation."
      actions={
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setShowGrievanceModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover">
            <Lock className="h-3.5 w-3.5" /> File grievance
          </button>
          <button type="button" onClick={() => setShowTicketModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background">
            <Plus className="h-3.5 w-3.5" /> New HR ticket
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <LifecycleSubNav />

        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{notice}</div>}

        <SectionTabBar
          label="Helpdesk sections"
          active={tab}
          onSelect={setTab}
          tabs={[
            { id: 'tickets', label: 'Service tickets', count: tickets.length },
            { id: 'grievances', label: 'Confidential grievances', count: grievances.length },
          ]}
        />

        {tab === 'tickets' && (
          <div className="space-y-2.5">
            {loading ? (
              <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">Loading tickets...</div>
            ) : tickets.length === 0 ? (
              <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">No HR support tickets yet.</div>
            ) : (
              tickets.map((t) => (
                <div key={t.id} className="rounded-xl border border-border bg-card p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-muted-foreground">{t.ticketNumber}</span>
                      <span className="font-semibold">{t.subject}</span>
                      {t.isConfidential && <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px]"><Lock className="h-3 w-3" /> Confidential</span>}
                    </div>
                    <p className="text-[11px] text-muted-foreground">{t.employee?.fullName} · {t.category} · Priority {t.priority}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <LifecycleStatusBadge status={t.status} />
                    <button type="button" onClick={() => { setActiveTicket(t); setReplyStatus(t.status); }} className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 text-[11px] hover:bg-surface-hover">
                      <MessageSquare className="h-3 w-3" /> Open ({Array.isArray(t.messagesJson) ? t.messagesJson.length : 0})
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'grievances' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-300">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                Grievance contents are AES-256-GCM encrypted at rest and restricted strictly to authorized Grievance Investigators (with conflict-of-interest exclusion).
              </span>
            </div>
            {grievances.length === 0 ? (
              <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">No grievances visible in your scope.</div>
            ) : (
              grievances.map((g) => (
                <div key={g.id} className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold">{g.caseNumber}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{g.category}</span>
                      <LifecycleStatusBadge status={g.severity} />
                      <span className="text-[11px] text-muted-foreground">Level {g.escalationLevel}</span>
                    </div>
                    <LifecycleStatusBadge status={g.status} />
                  </div>
                  <p className="text-muted-foreground">{g.description || 'Encrypted content'}</p>
                  {canManageGrievances && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button type="button" onClick={() => void hrmsLifecycleApi.updateGrievance(wsId!, g.id, { status: 'UNDER_INVESTIGATION' }).then(load)} className="rounded border border-border px-2.5 py-1 text-[11px] hover:bg-surface-hover">Start investigation</button>
                      <button type="button" onClick={() => void hrmsLifecycleApi.updateGrievance(wsId!, g.id, { escalate: true }).then(() => { setNotice(`Escalated ${g.caseNumber}.`); return load(); })} className="inline-flex items-center gap-1 rounded border border-rose-300 px-2.5 py-1 text-[11px] text-rose-700 hover:bg-rose-50">
                        <AlertTriangle className="h-3 w-3" /> Escalate
                      </button>
                      <button type="button" onClick={() => void hrmsLifecycleApi.updateGrievance(wsId!, g.id, { status: 'RESOLVED', resolutionSummary: 'Investigated and resolved per policy.' }).then(load)} className="rounded bg-foreground px-2.5 py-1 text-[11px] text-background">Mark resolved</button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        <NativeModalDialog open={Boolean(activeTicket)} onClose={() => setActiveTicket(null)} title={`${activeTicket?.ticketNumber || ''} — ${activeTicket?.subject || ''}`}>
          {activeTicket && (
            <div className="space-y-3 text-xs">
              <p className="rounded-lg bg-muted/30 p-3 text-muted-foreground">{activeTicket.description}</p>
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {(activeTicket.messagesJson || []).map((m: any, idx: number) => (
                  <div key={idx} className="rounded-lg border border-border p-2.5">
                    <p className="font-medium">{m.authorName} <span className="text-[10px] text-muted-foreground">{new Date(m.createdAt).toLocaleString()}</span></p>
                    <p className="mt-0.5 text-muted-foreground">{m.message}</p>
                  </div>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!replyText.trim()) return;
                  void hrmsLifecycleApi
                    .replyTicket(wsId!, activeTicket.id, { message: replyText, ...(canManageTickets ? { status: replyStatus } : {}) })
                    .then(() => {
                      setReplyText('');
                      setActiveTicket(null);
                      return load();
                    });
                }}
                className="space-y-2 border-t border-border pt-3"
              >
                {canManageTickets && (
                  <select value={replyStatus} onChange={(e) => setReplyStatus(e.target.value)} className="h-8 w-full rounded border border-border bg-card px-2">
                    <option value="OPEN">Open</option><option value="IN_PROGRESS">In progress</option><option value="WAITING_ON_EMPLOYEE">Waiting on employee</option><option value="RESOLVED">Resolved</option><option value="CLOSED">Closed</option>
                  </select>
                )}
                <textarea required rows={2} placeholder="Write a response..." value={replyText} onChange={(e) => setReplyText(e.target.value)} className="w-full rounded-lg border border-border bg-card p-2" />
                <button type="submit" className="h-8 w-full rounded-lg bg-foreground font-medium text-background">Send reply</button>
              </form>
            </div>
          )}
        </NativeModalDialog>

        <NativeModalDialog open={showTicketModal} onClose={() => setShowTicketModal(false)} title="Submit HR Service Request">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.createTicket(wsId!, ticketForm).then(() => { setShowTicketModal(false); setTicketForm({ category: 'HR_QUERY', subject: '', description: '', priority: 'MEDIUM', isConfidential: false }); setNotice('HR ticket submitted.'); return load(); }); }} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <select value={ticketForm.category} onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="HR_QUERY">HR Query</option><option value="IT_ASSET">IT / Asset</option><option value="PAYROLL_QUERY">Payroll Query</option><option value="LETTER_REQUEST">Letter Request</option><option value="BENEFITS">Benefits</option>
              </select>
              <select value={ticketForm.priority} onChange={(e) => setTicketForm({ ...ticketForm, priority: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option>
              </select>
            </div>
            <input required placeholder="Subject" value={ticketForm.subject} onChange={(e) => setTicketForm({ ...ticketForm, subject: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <textarea required rows={3} placeholder="Describe your request" value={ticketForm.description} onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5" />
            <label className="flex items-center gap-2"><input type="checkbox" checked={ticketForm.isConfidential} onChange={(e) => setTicketForm({ ...ticketForm, isConfidential: e.target.checked })} /> Mark as confidential HR ticket</label>
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Submit ticket</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={showGrievanceModal} onClose={() => setShowGrievanceModal(false)} title="File Confidential Grievance">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.createGrievance(wsId!, grievanceForm).then(() => { setShowGrievanceModal(false); setGrievanceForm({ category: 'WORKPLACE_CONDUCT', severity: 'MEDIUM', isAnonymous: false, description: '' }); setNotice('Encrypted grievance submitted securely.'); return load(); }); }} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <select value={grievanceForm.category} onChange={(e) => setGrievanceForm({ ...grievanceForm, category: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="WORKPLACE_CONDUCT">Workplace conduct</option><option value="HARASSMENT">Harassment</option><option value="DISCRIMINATION">Discrimination</option><option value="POLICY_VIOLATION">Policy violation</option><option value="SAFETY">Safety</option>
              </select>
              <select value={grievanceForm.severity} onChange={(e) => setGrievanceForm({ ...grievanceForm, severity: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="CRITICAL">Critical</option>
              </select>
            </div>
            <textarea required rows={4} placeholder="Describe the concern in detail (encrypted at rest)" value={grievanceForm.description} onChange={(e) => setGrievanceForm({ ...grievanceForm, description: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5" />
            <label className="flex items-center gap-2"><input type="checkbox" checked={grievanceForm.isAnonymous} onChange={(e) => setGrievanceForm({ ...grievanceForm, isAnonymous: e.target.checked })} /> Submit anonymously (hides complainant identity)</label>
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Submit encrypted grievance</button>
          </form>
        </NativeModalDialog>
      </div>
    </HrmsShell>
  );
}
