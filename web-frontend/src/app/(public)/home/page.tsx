'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { FeatureList, useSite } from '@/components/public/PublicShell';
import { useAuth } from '@/lib/auth/AuthContext';

/** Product overview at /home. The site root (/) sends visitors to /login and signed-in people to /dashboard. */
export default function HomePage() {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();
  const site = useSite();
  useEffect(() => {
    if (!isLoading && isAuthenticated) router.replace('/dashboard');
  }, [isLoading, isAuthenticated, router]);
  if (isLoading || isAuthenticated) return <div className="min-h-[60vh]" aria-busy="true" />;
  return (
    <>
      <section className="mx-auto max-w-6xl px-5 pb-16 pt-20">
        <h1 className="max-w-3xl text-4xl font-bold leading-[1.1] tracking-tight sm:text-5xl">{site?.tagline || 'Tasks, attendance, and client work in one place.'}</h1>
        <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted-foreground">Plan projects, assign work, record attendance, and give clients a clear view of progress. Each company gets its own private workspace.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          {site?.registrationEnabled !== false && <Link href="/register"><Button size="lg">Create account</Button></Link>}
          <Link href="/pricing"><Button size="lg" variant="secondary">See pricing</Button></Link>
        </div>
      </section>
      <FeatureList
        items={[
          ['Tasks and projects', 'Lists, boards, calendars, checklists, dependencies, approvals, and proof of completion.'],
          ['Attendance and leave', 'Check-in and check-out, leave requests, and attendance records for each employee.'],
          ['People and roles', 'Invite employees and clients, and decide exactly what each person can see and do.'],
          ['Reports', 'Build reports on real records and share them on a schedule.'],
        ]}
      />
      <section className="border-t border-border bg-surface">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="text-2xl font-bold tracking-tight">How to start</h2>
          <ol className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {['Create an account and verify your email or WhatsApp number.', 'Create a business workspace. A private personal workspace is added for you.', 'Choose a free plan, a trial, or a paid plan.', 'Invite your team and start working.'].map((t, i) => (
              <li key={t} className="leading-relaxed"><span className="text-sm font-semibold text-primary">Step {i + 1}</span><p className="mt-1">{t}</p></li>
            ))}
          </ol>
          <p className="mt-8 text-sm text-muted-foreground">Joining someone else’s workspace? Open your invitation and sign in. You do not need a plan.</p>
        </div>
      </section>
    </>
  );
}
