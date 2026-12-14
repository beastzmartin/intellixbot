'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  BarChart3,
  BookOpenCheck,
  CheckCircle2,
  Download,
  FileText,
  GraduationCap,
  Laptop,
  LifeBuoy,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { myWorkplaceApi } from '@/lib/api/my-workplace.api';
import { Button } from '@/components/ui/Button';

export function MyWorkplaceRecordsSupportPanel({
  workspaceId,
  section,
  canSubmitHelpdesk,
  canSubmitGrievance,
}: {
  workspaceId: string;
  section: 'assets' | 'documents' | 'policies' | 'helpdesk' | 'grievances' | 'onboarding' | 'training' | 'reports';
  canSubmitHelpdesk: boolean;
  canSubmitGrievance: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Helpdesk state
  const [hdCat, setHdCat] = useState('HR_QUERY');
  const [hdSubject, setHdSubject] = useState('');
  const [hdDesc, setHdDesc] = useState('');
  const [replyText, setReplyText] = useState<Record<string, string>>({});

  // Grievance state
  const [grvCat, setGrvCat] = useState('WORKPLACE_CONDUCT');
  const [grvSeverity, setGrvSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [grvDesc, setGrvDesc] = useState('');
  const [grvAnon, setGrvAnon] = useState(false);

  // Skill state
  const [skillName, setSkillName] = useState('');
  const [skillLevel, setSkillLevel] = useState(3);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (section === 'assets') setData(await myWorkplaceApi.listAssets(workspaceId));
      else if (section === 'documents') setData(await myWorkplaceApi.listDocuments(workspaceId));
      else if (section === 'policies') setData(await myWorkplaceApi.listPolicies(workspaceId));
      else if (section === 'helpdesk') setData(await myWorkplaceApi.listHelpdesk(workspaceId));
      else if (section === 'grievances') setData(await myWorkplaceApi.listGrievances(workspaceId));
      else if (section === 'onboarding') setData(await myWorkplaceApi.listOnboarding(workspaceId));
      else if (section === 'training') setData(await myWorkplaceApi.listTraining(workspaceId));
      else setData(await myWorkplaceApi.getPersonalReports(workspaceId));
    } catch (e: any) {
      setError(e?.message || `Unable to load ${section}.`);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, section]);

  useEffect(() => {
    void load();
  }, [load]);

  const withAction = async (fn: () => Promise<void>, successMessage: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(successMessage);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">Loading...</div>;
  }

  return (
    <div className="space-y-5">
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-600">
          {error}
        </div>
      )}

      {section === 'assets' && (
        <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Laptop className="h-4 w-4 text-primary" /> My Assigned Assets
          </h3>
          {!data?.items?.length ? (
            <p className="text-xs text-muted-foreground">No company hardware or equipment is assigned to you.</p>
          ) : (
            <div className="space-y-2.5">
              {data.items.map((a: any) => (
                <div key={a.id} className="flex flex-col gap-2 rounded-xl border border-border p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="font-semibold text-foreground">
                      {a.asset?.assetTag} · {a.asset?.name}
                    </div>
                    <div className="text-muted-foreground">
                      {[a.asset?.brand, a.asset?.model, a.asset?.serialNumber].filter(Boolean).join(' · ') || a.asset?.category}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {a.acknowledgedAt ? (
                      <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        Acknowledged
                      </span>
                    ) : !a.returnedAt ? (
                      <Button
                        type="button"
                        size="sm"
                        loading={busy}
                        onClick={() => void withAction(() => myWorkplaceApi.acknowledgeAsset(workspaceId, a.id), 'Asset receipt confirmed.')}
                      >
                        Acknowledge Receipt
                      </Button>
                    ) : (
                      <span className="rounded bg-muted px-2 py-0.5 text-[11px]">Returned</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {section === 'documents' && (
        <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <FileText className="h-4 w-4 text-primary" /> My Employee Documents (Shared With You)
          </h3>
          {!data?.items?.length ? (
            <p className="text-xs text-muted-foreground">No shared personal documents are available.</p>
          ) : (
            <div className="space-y-2.5">
              {data.items.map((doc: any) => (
                <div key={doc.id} className="flex flex-col gap-2 rounded-xl border border-border p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="font-semibold text-foreground">{doc.title}</div>
                    <div className="text-muted-foreground">
                      {doc.category} · v{doc.currentVersion}
                      {doc.expiryDate ? ` · Expires ${String(doc.expiryDate).slice(0, 10)}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {doc.hasDownload && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => void myWorkplaceApi.downloadDocument(workspaceId, doc.id, `${doc.title}.pdf`)}
                      >
                        <Download className="mr-1 h-3.5 w-3.5" /> Download
                      </Button>
                    )}
                    {doc.requiresAcknowledgment && !doc.acknowledgedAt && (
                      <Button
                        type="button"
                        size="sm"
                        loading={busy}
                        onClick={() => void withAction(() => myWorkplaceApi.acknowledgeDocument(workspaceId, doc.id), 'Document acknowledged.')}
                      >
                        Acknowledge
                      </Button>
                    )}
                    {doc.acknowledgedAt && (
                      <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        Acknowledged
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {section === 'policies' && (
        <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <BookOpenCheck className="h-4 w-4 text-primary" /> Published Company Policies & Handbooks
          </h3>
          {!data?.items?.length ? (
            <p className="text-xs text-muted-foreground">No active company policies require your review.</p>
          ) : (
            <div className="space-y-3">
              {data.items.map((pol: any) => (
                <article key={pol.id} className="rounded-xl border border-border p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-semibold text-foreground">{pol.title} (v{pol.version})</h4>
                      <span className="text-muted-foreground">{pol.category}</span>
                    </div>
                    {pol.myAcknowledgment ? (
                      <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        Acknowledged {String(pol.myAcknowledgment.acknowledgedAt).slice(0, 10)}
                      </span>
                    ) : pol.requiresAcknowledgment ? (
                      <Button
                        type="button"
                        size="sm"
                        loading={busy}
                        onClick={() => void withAction(() => myWorkplaceApi.acknowledgePolicy(workspaceId, pol.id), 'Policy acknowledged.')}
                      >
                        Acknowledge Policy
                      </Button>
                    ) : null}
                  </div>
                  <p className="whitespace-pre-line text-muted-foreground leading-relaxed">{pol.summary || pol.content}</p>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {section === 'helpdesk' && (
        <>
          {canSubmitHelpdesk && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!hdSubject.trim() || !hdDesc.trim()) return;
                void withAction(async () => {
                  await myWorkplaceApi.createHelpdesk(workspaceId, {
                    category: hdCat,
                    subject: hdSubject.trim(),
                    description: hdDesc.trim(),
                  });
                  setHdSubject('');
                  setHdDesc('');
                }, 'HR helpdesk ticket created.');
              }}
              className="rounded-2xl border border-border bg-card p-5 space-y-3"
            >
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <LifeBuoy className="h-4 w-4 text-primary" /> Raise HR Service / Document Request
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mw-hd-cat" className="block text-xs font-medium text-foreground">Category</label>
                  <select
                    id="mw-hd-cat"
                    value={hdCat}
                    onChange={(e) => setHdCat(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  >
                    <option value="HR_QUERY">HR Query</option>
                    <option value="LETTER_REQUEST">Document / Letter Request</option>
                    <option value="PAYROLL_QUERY">Payroll Query</option>
                    <option value="IT_ASSET">IT / Asset Support</option>
                    <option value="BENEFITS">Benefits Support</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="mw-hd-sub" className="block text-xs font-medium text-foreground">Subject</label>
                  <input
                    id="mw-hd-sub"
                    value={hdSubject}
                    onChange={(e) => setHdSubject(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="mw-hd-desc" className="block text-xs font-medium text-foreground">Details</label>
                  <textarea
                    id="mw-hd-desc"
                    rows={3}
                    value={hdDesc}
                    onChange={(e) => setHdDesc(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" loading={busy}>Submit Ticket</Button>
              </div>
            </form>
          )}

          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h4 className="text-xs font-semibold text-muted-foreground">My Support Tickets</h4>
            {!data?.items?.length ? (
              <p className="text-xs text-muted-foreground">No HR helpdesk tickets submitted.</p>
            ) : (
              <div className="space-y-3">
                {data.items.map((t: any) => (
                  <div key={t.id} className="rounded-xl border border-border p-3 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">{t.ticketNumber} · {t.subject}</span>
                      <span className="rounded bg-muted px-2 py-0.5 text-[11px]">{t.status}</span>
                    </div>
                    <p className="text-muted-foreground">{t.description}</p>
                    {Array.isArray(t.messages) && t.messages.length > 0 && (
                      <div className="space-y-1 border-t border-border/60 pt-2">
                        {t.messages.map((m: any) => (
                          <div key={m.id} className="rounded bg-muted/40 px-2.5 py-1.5">
                            <span className="font-medium text-foreground">{m.authorName || 'Update'}: </span>
                            <span className="text-muted-foreground">{m.body}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {canSubmitHelpdesk && t.status !== 'CLOSED' && (
                      <div className="flex gap-2 pt-1">
                        <input
                          aria-label={`Reply to ticket ${t.ticketNumber}`}
                          value={replyText[t.id] || ''}
                          onChange={(e) => setReplyText((prev) => ({ ...prev, [t.id]: e.target.value }))}
                          placeholder="Add follow-up reply..."
                          className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={busy || !(replyText[t.id] || '').trim()}
                          onClick={() =>
                            void withAction(async () => {
                              await myWorkplaceApi.replyHelpdesk(workspaceId, t.id, replyText[t.id].trim());
                              setReplyText((prev) => ({ ...prev, [t.id]: '' }));
                            }, 'Reply sent.')
                          }
                        >
                          <Send className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {section === 'grievances' && (
        <>
          {canSubmitGrievance && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!grvDesc.trim()) return;
                void withAction(async () => {
                  const res = await myWorkplaceApi.createGrievance(workspaceId, {
                    category: grvCat,
                    severity: grvSeverity,
                    description: grvDesc.trim(),
                    isAnonymous: grvAnon,
                  });
                  setGrvDesc('');
                  if (res?.caseNumber) {
                    setNotice(
                      grvAnon
                        ? `Anonymous confidential report ${res.caseNumber} sealed & submitted.`
                        : `Confidential grievance ${res.caseNumber} sealed & submitted.`,
                    );
                  }
                }, grvAnon ? 'Anonymous grievance submitted.' : 'Confidential grievance submitted.');
              }}
              className="rounded-2xl border border-border bg-card p-5 space-y-3"
            >
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-primary" /> Confidential Grievance Submission
              </h3>
              <p className="text-xs text-muted-foreground">
                Reports are encrypted with AES-256-GCM at submission and accessible only to designated grievance investigators.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mw-grv-cat" className="block text-xs font-medium text-foreground">Category</label>
                  <select
                    id="mw-grv-cat"
                    value={grvCat}
                    onChange={(e) => setGrvCat(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  >
                    <option value="WORKPLACE_CONDUCT">Workplace Conduct</option>
                    <option value="HARASSMENT">Harassment / Discrimination</option>
                    <option value="SAFETY">Safety Concern</option>
                    <option value="ETHICS">Ethics / Compliance</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="mw-grv-sev" className="block text-xs font-medium text-foreground">Severity</label>
                  <select
                    id="mw-grv-sev"
                    value={grvSeverity}
                    onChange={(e) => setGrvSeverity(e.target.value as any)}
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  >
                    <option value="LOW">Low</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="HIGH">High</option>
                    <option value="CRITICAL">Critical</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={grvAnon}
                      onChange={(e) => setGrvAnon(e.target.checked)}
                    />
                    <span>Submit completely anonymously (identity not stored on record)</span>
                  </label>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="mw-grv-desc" className="block text-xs font-medium text-foreground">Confidential Details</label>
                  <textarea
                    id="mw-grv-desc"
                    rows={4}
                    value={grvDesc}
                    onChange={(e) => setGrvDesc(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" loading={busy}>Submit Sealed Grievance</Button>
              </div>
            </form>
          )}

          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h4 className="text-xs font-semibold text-muted-foreground">My Tracked Grievance Cases</h4>
            {!data?.items?.length ? (
              <p className="text-xs text-muted-foreground">No tracked non-anonymous grievances found.</p>
            ) : (
              <div className="space-y-2.5">
                {data.items.map((g: any) => (
                  <div key={g.id} className="rounded-xl border border-border p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">{g.caseNumber} · {g.category}</span>
                      <span className="rounded bg-muted px-2 py-0.5 text-[11px]">{g.status}</span>
                    </div>
                    {g.description && <p className="text-muted-foreground">{g.description}</p>}
                    {g.resolutionSummary && (
                      <p className="text-emerald-700 dark:text-emerald-300">Resolution: {g.resolutionSummary}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {section === 'onboarding' && (
        <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-primary" /> My Onboarding Checklist
          </h3>
          {!data?.items?.length ? (
            <p className="text-xs text-muted-foreground">No onboarding plan assigned to you.</p>
          ) : (
            data.items.map((plan: any) => (
              <div key={plan.id} className="space-y-3 rounded-xl border border-border p-4">
                <div className="flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-foreground">{plan.templateName}</div>
                    <div className="text-muted-foreground">Status: {plan.status} · Probation: {plan.probationStatus}</div>
                  </div>
                  <span className="font-bold text-primary">{plan.progressPct}% complete</span>
                </div>
                <div className="divide-y divide-border text-xs">
                  {(plan.tasks || []).map((t: any) => (
                    <div key={t.id} className="flex items-center justify-between py-2 gap-3">
                      <div>
                        <div className="font-medium text-foreground">{t.title}</div>
                        <div className="text-muted-foreground">{t.phase} · Owner: {t.assigneeRole}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        {t.canEmployeeToggle ? (
                          <Button
                            type="button"
                            size="sm"
                            variant={t.status === 'COMPLETED' ? 'secondary' : 'primary'}
                            disabled={busy}
                            onClick={() =>
                              void withAction(
                                () =>
                                  myWorkplaceApi.completeOnboardingTask(workspaceId, t.id, {
                                    status: t.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED',
                                  }),
                                'Onboarding task updated.',
                              )
                            }
                          >
                            {t.status === 'COMPLETED' ? 'Completed' : 'Mark Complete'}
                          </Button>
                        ) : (
                          <span className="rounded bg-muted px-2 py-0.5 text-[11px]">{t.status}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {section === 'training' && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <GraduationCap className="h-4 w-4 text-primary" /> My Training Enrollments
            </h3>
            {!data?.enrollments?.length ? (
              <p className="text-xs text-muted-foreground">No training courses assigned yet.</p>
            ) : (
              <div className="space-y-2.5">
                {data.enrollments.map((e: any) => (
                  <div key={e.id} className="flex flex-col gap-2 rounded-xl border border-border p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="font-semibold text-foreground">{e.program?.title}</div>
                      <div className="text-muted-foreground">
                        {e.program?.category} · {e.program?.durationHours}h · Progress {e.progressPct}%
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-muted px-2 py-0.5 text-[11px]">{e.status}</span>
                      {e.status !== 'COMPLETED' && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            void withAction(
                              () =>
                                myWorkplaceApi.updateTrainingProgress(workspaceId, e.id, {
                                  status: 'COMPLETED',
                                  progressPercent: 100,
                                }),
                              'Training marked completed.',
                            )
                          }
                        >
                          Complete
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h4 className="text-xs font-semibold text-foreground">My Personal Skill Profile</h4>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!skillName.trim()) return;
                void withAction(async () => {
                  await myWorkplaceApi.upsertSkill(workspaceId, {
                    skillName: skillName.trim(),
                    proficiencyLevel: skillLevel,
                  });
                  setSkillName('');
                }, 'Skill profile updated.');
              }}
              className="flex flex-wrap items-end gap-2"
            >
              <div className="flex-1 min-w-[180px]">
                <label htmlFor="mw-skill-name" className="block text-xs font-medium text-foreground">Skill</label>
                <input
                  id="mw-skill-name"
                  value={skillName}
                  onChange={(e) => setSkillName(e.target.value)}
                  placeholder="e.g. Project Risk Planning"
                  required
                  className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="mw-skill-lvl" className="block text-xs font-medium text-foreground">Self Level (1–5)</label>
                <select
                  id="mw-skill-lvl"
                  value={skillLevel}
                  onChange={(e) => setSkillLevel(Number(e.target.value))}
                  className="mt-1 rounded-lg border border-border bg-background px-3 py-2 text-xs"
                >
                  {[1, 2, 3, 4, 5].map((lvl) => (
                    <option key={lvl} value={lvl}>{lvl} / 5</option>
                  ))}
                </select>
              </div>
              <Button type="submit" size="sm" loading={busy}>Save Skill</Button>
            </form>
            {Array.isArray(data?.skills) && data.skills.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2">
                {data.skills.map((s: any) => (
                  <span key={s.id} className="rounded-lg border border-border bg-background px-2.5 py-1 text-xs">
                    {s.skill?.name}: <strong>{s.selfLevel}/5</strong>
                  </span>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {section === 'reports' && (
        <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-primary" /> My Personal Reports & Metrics
            </h3>
            <Link href="/reports" className="text-xs font-medium text-primary hover:underline">
              Open Reports Studio
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            <div className="rounded-xl border border-border bg-background p-3">
              <div className="text-muted-foreground">Assigned Tasks</div>
              <div className="mt-1 text-lg font-bold text-foreground">{data?.personalSummary?.assignedTasks ?? 0}</div>
            </div>
            <div className="rounded-xl border border-border bg-background p-3">
              <div className="text-muted-foreground">Completed Tasks</div>
              <div className="mt-1 text-lg font-bold text-emerald-600">{data?.personalSummary?.completedTasks ?? 0}</div>
            </div>
            <div className="rounded-xl border border-border bg-background p-3">
              <div className="text-muted-foreground">Hours (30d)</div>
              <div className="mt-1 text-lg font-bold text-foreground">{data?.personalSummary?.loggedHoursLast30Days ?? 0}h</div>
            </div>
            <div className="rounded-xl border border-border bg-background p-3">
              <div className="text-muted-foreground">Present Days (30d)</div>
              <div className="mt-1 text-lg font-bold text-foreground">{data?.personalSummary?.attendancePresentDaysLast30Days ?? 0}</div>
            </div>
          </div>
          {Array.isArray(data?.savedReports) && data.savedReports.length > 0 && (
            <div className="divide-y divide-border rounded-xl border border-border text-xs">
              {data.savedReports.map((r: any) => (
                <div key={r.id} className="flex items-center justify-between px-3 py-2">
                  <span className="font-medium text-foreground">{r.name}</span>
                  <span className="text-muted-foreground">{r.category}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
