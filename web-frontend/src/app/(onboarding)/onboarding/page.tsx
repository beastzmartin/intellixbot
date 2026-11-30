'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ArrowRight, Sparkles, Building, User, Mail } from 'lucide-react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { usersApi } from '@/lib/api/users.api';
import { invitationsApi, WorkspaceInvitation } from '@/lib/api/invitations.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

function OnboardingContent() {
  const router = useRouter();
  const { user, refreshProfile } = useAuth();
  const { refreshContext } = useWorkspace();
  const [step, setStep] = useState(1);
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [timezone, setTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'
  );
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceType, setWorkspaceType] = useState<'BUSINESS' | 'TEAM'>('BUSINESS');
  const [country, setCountry] = useState('India');
  const [currency, setCurrency] = useState('INR');
  const [businessName, setBusinessName] = useState('');
  const [industryType, setIndustryType] = useState('');
  const [pendingInvites, setPendingInvites] = useState<WorkspaceInvitation[]>([]);
  const [selectedInviteIds, setSelectedInviteIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.displayName) setDisplayName((current) => current || user.displayName);
  }, [user?.displayName]);

  useEffect(() => {
    invitationsApi
      .listMyInvitations()
      .then((list) => {
        setPendingInvites(list);
        if (list.length > 0) {
          setSelectedInviteIds(list.map((i) => i.id));
        }
      })
      .catch(() => {});
  }, []);

  const handleStep1 = (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      setError('Display name is required');
      return;
    }
    setError(null);
    setStep(2);
  };

  const handleFinalize = async () => {
    try {
      setLoading(true);
      setError(null);

      // Accept any selected pending invitations first
      for (const invId of selectedInviteIds) {
        await invitationsApi.acceptInvitation(invId);
      }

      // Without a name, only the private Personal Workspace is created
      const skipWorkspace = !workspaceName.trim();

      await usersApi.completeOnboarding({
        displayName: displayName.trim(),
        timezone,
        workspaceName: workspaceName.trim() || undefined,
        workspaceType,
        country,
        currency,
        businessName: businessName.trim() || undefined,
        industryType: industryType.trim() || undefined,
        skipWorkspaceCreation: skipWorkspace,
      });

      await refreshProfile();
      await refreshContext();
      setStep(3);
    } catch (err: any) {
      setError(err.message || 'Failed to complete profile setup');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-background">
      <div className="w-full max-w-lg bg-surface border border-border rounded-3xl p-8 shadow-xl">
        {/* Progress indicator */}
        <div className="flex items-center justify-between mb-8 pb-4 border-b border-border">
          <div className="flex items-center space-x-2">
            {[1, 2, 3].map((s) => (
              <div
                key={s}
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                  step === s
                    ? 'bg-primary text-primary-foreground'
                    : step > s
                    ? 'bg-success text-success-foreground'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {step > s ? <Check className="w-4 h-4" /> : s}
              </div>
            ))}
          </div>
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            Step {step} of 3
          </span>
        </div>

        {error && (
          <div className="mb-6 p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs">
            {error}
          </div>
        )}

        {/* Step 1: Personal Profile */}
        {step === 1 && (
          <form onSubmit={handleStep1} className="space-y-5">
            <div>
              <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-3">
                <User className="w-5 h-5" />
              </div>
              <h2 className="text-xl font-bold text-foreground">Set up your profile</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Tell us how you would like your teammates to see you.
              </p>
            </div>

            <Input
              label="Full Name / Display Name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Muzammil Khan"
              required
            />

            <div>
              <label className="block text-xs font-semibold text-foreground mb-1">Timezone</label>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full h-9 px-3 text-sm bg-input text-foreground border border-border rounded-xl focus:outline-hidden focus:ring-2 focus:ring-primary/40 focus:border-primary"
              >
                <option value="Asia/Kolkata">Asia/Kolkata (IST +5:30)</option>
                <option value="America/New_York">America/New_York (EST -5:00)</option>
                <option value="Europe/London">Europe/London (GMT +0:00)</option>
                <option value="Asia/Dubai">Asia/Dubai (GST +4:00)</option>
                <option value="Asia/Singapore">Asia/Singapore (SGT +8:00)</option>
                <option value="UTC">UTC</option>
              </select>
            </div>

            <Button type="submit" className="w-full h-11 text-sm font-semibold rounded-xl">
              <span>Next: Workspace Setup</span>
              <ArrowRight className="w-4 h-4" />
            </Button>
          </form>
        )}

        {/* Step 2: Join Invitations or Create Initial Workspace */}
        {step === 2 && (
          <div className="space-y-5">
            <div>
              <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-3">
                <Building className="w-5 h-5" />
              </div>
              <h2 className="text-xl font-bold text-foreground">
                {pendingInvites.length > 0 ? 'Join Invited Workspaces' : 'Set Up Your Workspace'}
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                {pendingInvites.length > 0
                  ? 'You have pending workspace invitations. Accept them directly without creating extra workspaces.'
                  : 'Create a team or business workspace now, or continue with your private Personal Workspace.'}
              </p>
            </div>

            {pendingInvites.length > 0 && (
              <div className="space-y-2">
                {pendingInvites.map((inv) => {
                  const checked = selectedInviteIds.includes(inv.id);
                  return (
                    <label
                      key={inv.id}
                      className="flex items-center justify-between p-3 rounded-xl border border-primary/30 bg-primary/5 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5">
                        <Mail className="w-4 h-4 text-primary" />
                        <div>
                          <div className="text-xs font-bold text-foreground">
                            {inv.workspace?.name || 'Workspace Invitation'}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            Role: {inv.role?.name || 'Member'}
                          </div>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedInviteIds((prev) =>
                            e.target.checked ? [...prev, inv.id] : prev.filter((id) => id !== inv.id)
                          )
                        }
                        className="w-4 h-4 rounded border-border text-primary"
                      />
                    </label>
                  );
                })}
              </div>
            )}

            <div className="space-y-3">
              <Input
                label={
                  pendingInvites.length > 0
                    ? 'Or Also Create a New Workspace (Optional)'
                    : 'Team or Business Workspace Name (Optional)'
                }
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                placeholder="e.g. Acme Operations"
              />
              {workspaceName.trim().length > 0 && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'BUSINESS', label: 'Business Workspace' },
                      { id: 'TEAM', label: 'Team Workspace' },
                    ].map((wt) => (
                      <button
                        key={wt.id}
                        type="button"
                        onClick={() => setWorkspaceType(wt.id as 'BUSINESS' | 'TEAM')}
                        className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                          workspaceType === wt.id
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-background text-muted-foreground'
                        }`}
                      >
                        {wt.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label="Business / Organization Name"
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="e.g. Acme Corp"
                    />
                    <Input
                      label="Industry Type"
                      value={industryType}
                      onChange={(e) => setIndustryType(e.target.value)}
                      placeholder="e.g. Technology"
                    />
                    <Input
                      label="Country"
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      placeholder="India"
                    />
                    <Input
                      label="Currency"
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                      placeholder="INR"
                    />
                  </div>
                </div>
              )}
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3 py-2.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                Your private Personal Workspace is also created automatically for private notes, tasks, and ideas.
              </div>
            </div>

            <div className="flex items-center space-x-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setStep(1)}
                className="flex-1 h-11 text-sm"
              >
                Back
              </Button>
              <Button
                type="button"
                loading={loading}
                onClick={handleFinalize}
                className="flex-1 h-11 text-sm font-semibold"
              >
                Finish Setup
              </Button>
            </div>
          </div>
        )}

        {/* Step 3: Welcome and Launch */}
        {step === 3 && (
          <div className="text-center space-y-5 py-4">
            <div className="w-16 h-16 rounded-full bg-success/10 text-success flex items-center justify-center mx-auto">
              <Sparkles className="w-8 h-8" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-foreground">You are all set!</h2>
              <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
                Welcome to TaskFlow, {displayName}. Your workspace is ready for productivity.
              </p>
            </div>

            <Button
              onClick={() => router.push('/dashboard')}
              className="w-full h-11 text-sm font-semibold rounded-xl"
            >
              Launch Workspace
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <ProtectedRoute>
      <OnboardingContent />
    </ProtectedRoute>
  );
}
