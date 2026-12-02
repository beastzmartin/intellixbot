'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LogOut, Moon, Sun } from 'lucide-react';
import { BrandMark, Notice } from '@/components/auth/AuthShell';
import { useTheme } from '@/components/theme/ThemeProvider';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { ActiveOnboarding, FinishedOnboarding, onboardingApi, OnboardingState, OnboardingStep } from '@/lib/api/onboarding.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { friendlyError, STEP_LABELS } from '@/lib/onboarding/helpers';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { FORM_ID, StepProps } from './parts';
import { BusinessStep, FirstActionStep, ProfileStep, SuccessStep, WelcomeStep, WorkspaceStep } from './steps';
import { TeamStep } from './TeamStep';
import { WorkspacePreview } from './WorkspacePreview';

const SCREENS: Partial<Record<OnboardingStep, React.ComponentType<StepProps>>> = {
  WELCOME: WelcomeStep,
  WORKSPACE: WorkspaceStep,
  BUSINESS: BusinessStep,
  PROFILE: ProfileStep,
  TEAM: TeamStep,
  FIRST_ACTION: FirstActionStep,
};

const DRAFT_DELAY_MS = 700;
const REDIRECT_MS = 2600;

export function OnboardingFlow() {
  const router = useRouter();
  const { user, logout, refreshProfile } = useAuth();
  const { refreshContext, switchWorkspace } = useWorkspace();
  const { resolvedTheme, setTheme } = useTheme();

  const [state, setState] = useState<ActiveOnboarding | null>(null);
  const [done, setDone] = useState<{ result: FinishedOnboarding; last: ActiveOnboarding } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [primary, setPrimary] = useState<string | null>(null);

  const main = useRef<HTMLElement>(null);
  const running = useRef(false);
  const opened = useRef(false);
  const draft = useRef<{ step: OnboardingStep; value: object } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ---------------------------------------------------------------- Drafts

  const flushDraft = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const pending = draft.current;
    draft.current = null;
    // A lost draft only means typing it again; it never interrupts the person
    if (pending) await onboardingApi.saveDraft(pending.step, pending.value).catch(() => undefined);
  }, []);

  const dropDraft = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    draft.current = null;
  }, []);

  const saveDraft = useCallback(
    (step: OnboardingStep, value: object) => {
      draft.current = { step, value };
      setState((s) => s && { ...s, draft: { ...s.draft, [step]: value } });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flushDraft(), DRAFT_DELAY_MS);
    },
    [flushDraft],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushDraft();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      void flushDraft();
    };
  }, [flushDraft]);

  // ---------------------------------------------------------------- State

  /** Opens the workspace that was set up, on the dashboard this person's role calls for. */
  const open = useCallback(
    async (result: FinishedOnboarding) => {
      if (opened.current) return;
      opened.current = true;
      setOpening(true);
      if (result.status === 'NOT_APPLICABLE') return router.replace(result.redirectTo);
      await refreshProfile();
      await refreshContext();
      if (result.workspaceId) await switchWorkspace(result.workspaceId, { force: true });
      const ctx = await workspacesApi.getContext().catch(() => null);
      router.replace(ctx?.dashboardContext?.redirectPath || result.redirectTo);
    },
    [router, refreshProfile, refreshContext, switchWorkspace],
  );

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const next = await onboardingApi.get();
      if (next.required) setState(next);
      else await open(next);
    } catch (err) {
      setLoadError(friendlyError(err));
    }
    // Loading happens once; `open` changes with every context refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => void load(), [load]);

  const run = useCallback<StepProps['run']>(
    async (fn) => {
      if (running.current) return false;
      running.current = true;
      setBusy(true);
      setError(null);
      dropDraft();
      try {
        const next = await fn();
        if (next.required) setState(next);
        else
          setState((last) => {
            if (last) setDone({ result: next, last });
            return last;
          });
        return true;
      } catch (err) {
        setError(friendlyError(err));
        // Something changed elsewhere (another tab, a revoked invitation): show what is true now
        if ([403, 404, 409].includes((err as { status?: number })?.status || 0)) {
          const fresh = await onboardingApi.get().catch(() => null);
          if (fresh?.required) setState((s) => ({ ...fresh, draft: { ...fresh.draft, ...(s?.draft || {}) } }));
        }
        return false;
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [dropDraft],
  );

  const step = done ? 'SUCCESS' : state?.currentStep;

  useEffect(() => {
    if (!step) return;
    setError(null);
    window.scrollTo({ top: 0 });
    // Screen readers and keyboards start at the new step; a field with autofocus keeps it
    const active = document.activeElement;
    if (!active || active === document.body || !main.current?.querySelector('form')?.contains(active)) {
      main.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    }
  }, [step]);

  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => void open(done.result), REDIRECT_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  // ---------------------------------------------------------------- Screen

  const shown = state?.steps.filter((s) => s !== 'SUCCESS') || [];
  const index = done || step === 'SUCCESS' ? shown.length : step ? shown.indexOf(step) : 0;
  const Screen = step ? SCREENS[step] : undefined;
  const awaitingInvitation = step === 'WELCOME' && Boolean(state?.invitations.length) && !state?.workspace;
  const canSkip =
    Boolean(state) &&
    ['WORKSPACE', 'BUSINESS', 'PROFILE', 'TEAM', 'FIRST_ACTION'].includes(step || '') &&
    !state!.completedSteps.includes(step as OnboardingStep) &&
    !(step === 'PROFILE' && !state!.profile.displayName);

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border bg-background">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-5 sm:px-8">
          <BrandMark />
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              aria-label={resolvedTheme === 'dark' ? 'Use light theme' : 'Use dark theme'}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            >
              {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" strokeWidth={1.5} /> : <Moon className="h-4 w-4" strokeWidth={1.5} />}
            </button>
            <button
              type="button"
              onClick={async () => {
                await flushDraft();
                await logout();
              }}
              title={user?.displayName ? `Signed in as ${user.displayName}` : undefined}
              className="flex h-10 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            >
              <LogOut className="h-4 w-4" strokeWidth={1.5} aria-hidden />
              <span className="sr-only sm:not-sr-only">Sign out</span>
            </button>
          </div>
        </div>
        {shown.length > 0 && (
          <div
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={shown.length}
            aria-valuenow={index}
            aria-valuetext={done ? 'Done' : `Step ${index + 1} of ${shown.length}: ${STEP_LABELS[step || '']}`}
            className="h-0.5 w-full bg-border"
          >
            <div
              className="h-full origin-left bg-primary transition-transform duration-500 ease-unslop"
              style={{ transform: `scaleX(${done ? 1 : (index + 0.5) / shown.length})` }}
            />
          </div>
        )}
      </header>

      <div className="mx-auto flex w-full max-w-6xl flex-1 lg:gap-16 lg:px-8">
        <main ref={main} className="flex w-full flex-1 flex-col px-5 pb-32 pt-8 sm:px-8 lg:max-w-[560px] lg:px-0 lg:pb-16 lg:pt-14">
          <div className="mx-auto flex w-full max-w-[560px] flex-col">
            {loadError ? (
              <div className="space-y-4">
                <h1 className="text-2xl font-semibold tracking-tight">We could not load your setup</h1>
                <Notice>{loadError}</Notice>
                <Button className="h-11 rounded-xl" onClick={() => void load()}>
                  Try again
                </Button>
              </div>
            ) : !state ? (
              <div aria-busy="true" aria-label="Loading" className="space-y-4">
                <Skeleton className="h-9 w-2/3" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="mt-6 h-11 w-full rounded-xl" />
                <Skeleton className="h-11 w-full rounded-xl" />
              </div>
            ) : (
              <>
                {!done && (
                  <p className="mb-3 text-xs font-medium text-muted-foreground">
                    Step {index + 1} of {shown.length}
                    <span className="text-foreground"> · {STEP_LABELS[step || '']}</span>
                  </p>
                )}
                {error && <Notice className="mb-5">{error}</Notice>}
                <div key={step} className="animate-step-in">
                  {done ? (
                    <SuccessStep
                      name={done.last.profile.displayName || 'You'}
                      avatarUrl={done.last.profile.avatarUrl}
                      workspaceName={done.last.workspace?.name || 'Your workspace'}
                      firstAction={done.result.firstAction || null}
                      opening={opening}
                      onOpen={() => void open(done.result)}
                    />
                  ) : (
                    Screen && (
                      <Screen
                        state={state}
                        busy={busy}
                        run={run}
                        saveDraft={saveDraft}
                        patch={(fn) => setState((s) => s && fn(s))}
                        setError={setError}
                        setPrimary={setPrimary}
                        setWorking={setWorking}
                      />
                    )
                  )}
                </div>
                {!done && !awaitingInvitation && (
                  <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-8 lg:static lg:mt-10 lg:border-0 lg:p-0">
                    <div className="mx-auto flex max-w-[560px] items-center gap-1 sm:gap-2">
                      {index > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={busy || working}
                          onClick={() =>
                            void (async () => {
                              await flushDraft();
                              await run(() => onboardingApi.goTo(shown[index - 1]));
                            })()
                          }
                          className="h-11 rounded-xl px-2.5 text-sm sm:px-4"
                        >
                          Back
                        </Button>
                      )}
                      <div className="flex-1" />
                      {canSkip && (
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={busy || working}
                          onClick={() => void run(() => onboardingApi.skip(step as OnboardingStep))}
                          className="h-11 rounded-xl px-2.5 text-sm sm:px-4"
                        >
                          {step === 'WORKSPACE' ? 'Just me' : 'Skip'}
                        </Button>
                      )}
                      <Button
                        type="submit"
                        form={FORM_ID}
                        loading={busy || working}
                        className={cn('h-11 min-w-0 rounded-xl px-4 text-sm sm:px-5', index === 0 && 'flex-1 lg:flex-none')}
                      >
                        {primary || 'Continue'}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
        <aside className="hidden flex-1 items-start justify-end pt-20 lg:flex">
          {state && <div className="sticky top-32 flex w-full justify-end"><WorkspacePreview state={state} /></div>}
        </aside>
      </div>
    </div>
  );
}
