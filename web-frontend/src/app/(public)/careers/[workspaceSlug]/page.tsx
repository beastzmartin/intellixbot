'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Briefcase, CheckCircle2, MapPin } from 'lucide-react';
import { hrmsLifecycleApi } from '@/lib/api/hrms-lifecycle.api';

export default function PublicCareersPage() {
  const params = useParams();
  const slug = String(params?.workspaceSlug || '');

  const [portal, setPortal] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<any | null>(null);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    currentCompany: '',
    currentDesignation: '',
    experienceYears: '',
    location: '',
    portfolioUrl: '',
    coverNote: '',
  });
  const [resume, setResume] = useState<File | null>(null);

  useEffect(() => {
    if (!slug) return;
    setLoading(true);
    hrmsLifecycleApi
      .getPublicCareers(slug)
      .then((data) => {
        setPortal(data);
        setError(null);
      })
      .catch((e: any) => setError(e?.message || 'Careers portal unavailable.'))
      .finally(() => setLoading(false));
  }, [slug]);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJob) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await hrmsLifecycleApi.applyPublicJob(slug, selectedJob.id, form, resume);
      setSubmittedMsg(res?.message || 'Application submitted successfully.');
      setSelectedJob(null);
      setForm({ fullName: '', email: '', phone: '', currentCompany: '', currentDesignation: '', experienceYears: '', location: '', portfolioUrl: '', coverNote: '' });
      setResume(null);
    } catch (err: any) {
      setError(err?.message || 'Failed to submit application.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto max-w-4xl px-4 py-12 space-y-6">
      {loading ? (
        <div className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
          Loading open positions...
        </div>
      ) : error && !portal ? (
        <div className="rounded-xl border border-border bg-card p-10 text-center space-y-2">
          <h1 className="text-lg font-semibold">Careers portal unavailable</h1>
          <p className="text-sm text-muted-foreground">{error}</p>
        </div>
      ) : (
        <>
          <header className="space-y-2 border-b border-border pb-6">
            <p className="text-xs font-medium text-muted-foreground">Careers</p>
            <h1 className="text-2xl font-semibold tracking-tight">{portal?.workspace?.name}</h1>
            {portal?.workspace?.description && (
              <p className="text-sm text-muted-foreground max-w-2xl">{portal.workspace.description}</p>
            )}
          </header>

          {submittedMsg && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{submittedMsg}</span>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</div>
          )}

          <section className="space-y-3">
            <h2 className="text-sm font-semibold">Open positions ({portal?.openings?.length || 0})</h2>
            {(portal?.openings || []).length === 0 ? (
              <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
                No public openings right now. Check back soon.
              </div>
            ) : (
              portal.openings.map((job: any) => (
                <article key={job.id} className="rounded-xl border border-border bg-card p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold">{job.title}</h3>
                      <p className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1"><Briefcase className="h-3.5 w-3.5" /> {job.employmentType} · {job.workMode}</span>
                        {job.locationText && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {job.locationText}</span>}
                        {(job.minSalary || job.maxSalary) && <span>{job.currency} {job.minSalary ?? '—'} – {job.maxSalary ?? '—'}</span>}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedJob(selectedJob?.id === job.id ? null : job)}
                      className="inline-flex h-9 items-center rounded-lg bg-foreground px-4 text-xs font-medium text-background"
                    >
                      {selectedJob?.id === job.id ? 'Close form' : 'Apply now'}
                    </button>
                  </div>
                  <p className="whitespace-pre-wrap text-xs text-muted-foreground leading-relaxed">{job.description}</p>

                  {selectedJob?.id === job.id && (
                    <form onSubmit={handleApply} className="mt-4 space-y-3 border-t border-border pt-4 text-xs">
                      <h4 className="font-semibold">Apply for {job.title}</h4>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <input required placeholder="Full name *" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="h-9 rounded-lg border border-border bg-background px-3" />
                        <input required type="email" placeholder="Email address *" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="h-9 rounded-lg border border-border bg-background px-3" />
                        <input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="h-9 rounded-lg border border-border bg-background px-3" />
                        <input placeholder="Current location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className="h-9 rounded-lg border border-border bg-background px-3" />
                        <input placeholder="Current company" value={form.currentCompany} onChange={(e) => setForm({ ...form, currentCompany: e.target.value })} className="h-9 rounded-lg border border-border bg-background px-3" />
                        <input type="number" step="0.5" placeholder="Years of experience" value={form.experienceYears} onChange={(e) => setForm({ ...form, experienceYears: e.target.value })} className="h-9 rounded-lg border border-border bg-background px-3" />
                      </div>
                      <input placeholder="Portfolio / LinkedIn URL" value={form.portfolioUrl} onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-background px-3" />
                      <textarea rows={3} placeholder="Short introduction / cover note" value={form.coverNote} onChange={(e) => setForm({ ...form, coverNote: e.target.value })} className="w-full rounded-lg border border-border bg-background p-2.5" />
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Resume (PDF/DOC, optional)</label>
                        <input type="file" accept=".pdf,.doc,.docx" onChange={(e) => setResume(e.target.files?.[0] || null)} className="text-[11px]" />
                      </div>
                      <button type="submit" disabled={submitting} className="h-9 rounded-lg bg-foreground px-5 font-medium text-background disabled:opacity-50">
                        {submitting ? 'Submitting...' : 'Submit application'}
                      </button>
                    </form>
                  )}
                </article>
              ))
            )}
          </section>
        </>
      )}
    </main>
  );
}
