'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, CheckSquare, FolderKanban, UserRound } from 'lucide-react';
import { Field, TermsText, TextField } from '@/components/auth/fields';
import { AssetImage } from '@/components/ui/AssetImage';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { ImageUpload } from '@/components/ui/ImageUpload';
import { OnboardingInvitation, onboardingApi } from '@/lib/api/onboarding.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import {
  browserTimezone,
  CAPABILITY_LABELS,
  dayFromNow,
  greeting,
  INDUSTRIES,
  nameError,
  TEAM_SIZES,
} from '@/lib/onboarding/helpers';
import { cn } from '@/lib/utils';
import { Choices, FORM_ID, Heading, Select, StepProps, TimezoneSelect } from './parts';

function Monogram({ name, logoUrl }: { name: string; logoUrl?: string | null }) {
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-surface-hover text-sm font-medium">
      <AssetImage src={logoUrl} alt="" className="h-full w-full object-cover" fallback={name.charAt(0).toUpperCase()} />
    </span>
  );
}

function InvitationCard({
  invitation,
  busy,
  onAccept,
}: {
  invitation: OnboardingInvitation;
  busy: boolean;
  onAccept: () => void;
}) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4 shadow-card">
      <div className="flex items-center gap-3">
        <Monogram name={invitation.workspace.name} logoUrl={invitation.workspace.logoUrl} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{invitation.workspace.name}</p>
          <p className="text-xs text-muted-foreground">
            {invitation.inviter ? `${invitation.inviter} invited you as ${invitation.role.name}` : `Join as ${invitation.role.name}`}
          </p>
        </div>
      </div>
      {invitation.message && <p className="mt-3 text-sm text-muted-foreground">{invitation.message}</p>}
      <Button type="button" loading={busy} onClick={onAccept} className="mt-4 h-11 w-full rounded-xl text-sm">
        Join {invitation.workspace.name}
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ Welcome

export function WelcomeStep({ state, busy, run, setPrimary }: StepProps) {
  const [name, setName] = useState(state.profile.displayName || '');
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState<string | null>(null);
  const invited = state.invitations.length > 0 && !state.workspace;
  const member = state.track === 'MEMBER' && state.workspace;
  const askName = !state.profile.displayName;

  useEffect(() => {
    setPrimary(invited ? null : member ? 'Get started' : 'Set up my workspace');
    return () => setPrimary(null);
  }, [invited, member, setPrimary]);

  const named = () => {
    const problem = askName ? nameError(name, 'your name', 50) : null;
    setError(problem);
    return !problem;
  };
  const details = () => ({ ...(askName ? { displayName: name.trim() } : {}), timezone: browserTimezone() });

  const accept = async (id: string) => {
    if (!named()) return;
    setJoining(id);
    await run(() => onboardingApi.join({ invitationId: id, ...details() }));
    setJoining(null);
  };

  return (
    <form
      id={FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (named()) void run(() => onboardingApi.welcome({ ...details(), ...(invited ? { startOwn: true } : {}) }));
      }}
    >
      <Heading title={greeting(state.profile.displayName || name)}>
        {invited
          ? 'You have been invited. Join now and your work will be waiting for you.'
          : member
            ? `You are now part of ${state.workspace!.name}. Let’s get you ready in under a minute.`
            : 'Let’s set up the place where your team plans and finishes its work. It takes about two minutes, and you can leave and continue later.'}
      </Heading>
      <div className="space-y-5">
        {askName && (
          <TextField
            label="Your name"
            value={name}
            maxLength={50}
            autoComplete="name"
            autoFocus
            error={error}
            placeholder="How teammates will see you"
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
          />
        )}
        {invited &&
          state.invitations.map((i) => (
            <InvitationCard key={i.id} invitation={i} busy={joining === i.id} onAccept={() => void accept(i.id)} />
          ))}
        {invited && state.permissions.createWorkspace && (
          <button
            type="submit"
            disabled={busy}
            className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
          >
            Set up my own workspace instead
          </button>
        )}
        {!state.profile.termsAccepted && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            <TermsText lead="By continuing you agree to the" />
          </p>
        )}
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ Workspace

export function WorkspaceStep({ state, busy, run, saveDraft, setError, setPrimary }: StepProps) {
  const draft = state.draft.WORKSPACE || {};
  const created = state.track === 'OWNER' ? state.workspace : null;
  const canCreate = Boolean(created) || state.permissions.createWorkspace || state.track === 'PERSONAL';
  const [mode, setMode] = useState<'create' | 'join'>(canCreate ? draft.mode || 'create' : 'join');
  const [name, setName] = useState<string>(draft.name ?? created?.name ?? '');
  const [link, setLink] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    setPrimary(mode === 'join' ? 'Join' : created ? null : 'Create');
    return () => setPrimary(null);
  }, [mode, created, setPrimary]);

  const choose = (next: 'create' | 'join') => {
    setMode(next);
    setProblem(null);
    setError(null);
    saveDraft('WORKSPACE', { mode: next, name });
  };

  return (
    <form
      id={FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (mode === 'create') {
          const bad = nameError(name, 'a workspace name', 64);
          setProblem(bad);
          if (!bad) void run(() => onboardingApi.workspace(name.trim()));
        } else {
          setProblem(link.trim() ? null : 'Paste the invitation link you received.');
          if (link.trim()) void run(() => onboardingApi.join({ link: link.trim() }));
        }
      }}
    >
      <Heading title={created ? 'Your workspace' : 'Where will you work?'}>
        {created
          ? 'You can still change the name.'
          : 'A workspace holds your team’s projects, tasks and people. Create a new one, or join one that exists.'}
      </Heading>

      {!created && canCreate && (
        <div role="tablist" aria-label="Workspace" className="mb-6 grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted p-1">
          {(['create', 'join'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => choose(m)}
              className={cn(
                'h-10 rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                mode === m ? 'bg-surface text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {m === 'create' ? 'Create new' : 'Join existing'}
            </button>
          ))}
        </div>
      )}

      {mode === 'create' ? (
        <TextField
          label="Workspace name"
          value={name}
          maxLength={64}
          autoFocus
          autoComplete="organization"
          placeholder="Your company or team"
          error={problem}
          onChange={(e) => {
            setName(e.target.value);
            setProblem(null);
            saveDraft('WORKSPACE', { mode, name: e.target.value });
          }}
        />
      ) : (
        <div className="space-y-4">
          {state.invitations.map((i) => (
            <InvitationCard
              key={i.id}
              invitation={i}
              busy={busy}
              onAccept={() => void run(() => onboardingApi.join({ invitationId: i.id }))}
            />
          ))}
          <TextField
            label="Invitation link"
            value={link}
            inputMode="url"
            autoFocus
            placeholder="https://…/invitations/accept?token=…"
            error={problem}
            hint="Ask the workspace owner for a link if you have not received one."
            onChange={(e) => {
              setLink(e.target.value);
              setProblem(null);
            }}
          />
        </div>
      )}

      {!canCreate && (
        <p className="mt-4 text-xs text-muted-foreground">
          Creating workspaces is turned off right now. You can join one, or continue on your own.
        </p>
      )}
    </form>
  );
}

// ------------------------------------------------------------------ Business

export function BusinessStep({ state, run, saveDraft, patch }: StepProps) {
  const ws = state.workspace!;
  const draft = state.draft.BUSINESS || {};
  const [form, setForm] = useState({
    businessName: (draft.businessName ?? ws.businessName ?? ws.name) as string,
    industry: (draft.industry ?? ws.industry ?? '') as string,
    teamSize: (draft.teamSize ?? ws.teamSize ?? '') as string,
    timezone: (draft.timezone ?? (ws.timezone && ws.timezone !== 'UTC' ? ws.timezone : browserTimezone())) as string,
  });
  const latest = useRef(form);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (next: Partial<typeof form>) => {
    const merged = { ...latest.current, ...next };
    latest.current = merged;
    setForm(merged);
    saveDraft('BUSINESS', merged);
  };
  const industries = form.industry && !INDUSTRIES.includes(form.industry) ? [form.industry, ...INDUSTRIES] : INDUSTRIES;

  return (
    <form
      id={FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const bad = nameError(form.businessName, 'your business name', 100);
        setProblem(bad);
        if (!bad) void run(() => onboardingApi.business({ ...form, businessName: form.businessName.trim() }));
      }}
    >
      <Heading title="About your business">Used on reports and invitations. Only the name is needed.</Heading>
      <div className="space-y-5">
        <ImageUpload
          label="Logo"
          hint="PNG, JPG or WebP, up to 5 MB"
          value={ws.logoUrl}
          upload={async (file, onProgress) => (await workspacesApi.uploadBrandingLogo(ws.id, file, onProgress)).logoUrl}
          onUploaded={(logoUrl) => patch((s) => ({ ...s, workspace: s.workspace && { ...s.workspace, logoUrl } }))}
        />
        <TextField
          label="Business name"
          value={form.businessName}
          maxLength={100}
          autoComplete="organization"
          error={problem}
          onChange={(e) => {
            set({ businessName: e.target.value });
            setProblem(null);
          }}
        />
        <Select label="Industry" value={form.industry} onChange={(industry) => set({ industry })}>
          <option value="">Choose an industry</option>
          {industries.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </Select>
        <div>
          <p className="mb-1.5 text-sm font-medium">Team size</p>
          <Choices
            label="Team size"
            options={TEAM_SIZES.map((s) => ({ value: s, label: s.replace('-', '–') }))}
            value={form.teamSize}
            onChange={(teamSize) => set({ teamSize })}
          />
        </div>
        <TimezoneSelect
          value={form.timezone}
          onChange={(timezone) => set({ timezone })}
          hint="Deadlines and reminders follow this timezone."
        />
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ Profile (invited members)

export function ProfileStep({ state, run, saveDraft, patch }: StepProps) {
  const draft = state.draft.PROFILE || {};
  const m = state.membership;
  const [name, setName] = useState<string>(draft.displayName ?? state.profile.displayName ?? '');
  const [timezone, setTimezone] = useState<string>(
    draft.timezone ?? (state.profile.timezone && state.profile.timezone !== 'UTC' ? state.profile.timezone : browserTimezone()),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const capabilities = (m?.capabilities || []).filter((c) => CAPABILITY_LABELS[c]);

  return (
    <form
      id={FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const bad = nameError(name, 'your name', 50);
        setProblem(bad);
        if (!bad) void run(() => onboardingApi.profile({ displayName: name.trim(), timezone }));
      }}
    >
      <Heading title="Your place in the team">
        {m
          ? `You joined ${state.workspace?.name} as ${m.designation ? `${m.designation} (${m.role.name})` : m.role.name}.`
          : `You joined ${state.workspace?.name}.`}
      </Heading>
      <div className="space-y-5">
        {(capabilities.length > 0 || Boolean(m?.departments.length)) && (
          <section aria-label="Your access" className="rounded-xl border border-border bg-surface p-4">
            {capabilities.length > 0 && (
              <ul className="space-y-2">
                {capabilities.map((c) => (
                  <li key={c} className="flex items-start gap-2.5 text-sm">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" strokeWidth={2} aria-hidden />
                    {CAPABILITY_LABELS[c]}
                  </li>
                ))}
              </ul>
            )}
            {Boolean(m?.departments.length) && (
              <p className={cn('text-xs text-muted-foreground', capabilities.length > 0 && 'mt-3 border-t border-border pt-3')}>
                Department: {m!.departments.join(', ')}
              </p>
            )}
            {m?.accessExpiresAt && (
              <p className="mt-2 text-xs text-muted-foreground">
                Access until {new Date(m.accessExpiresAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
              </p>
            )}
          </section>
        )}
        <ImageUpload
          label="Photo"
          hint="Optional. PNG, JPG or WebP, up to 5 MB"
          round
          value={state.profile.avatarUrl}
          fallback={<UserRound className="h-5 w-5" strokeWidth={1.5} aria-hidden />}
          upload={async (file, onProgress) => (await onboardingApi.uploadAvatar(file, onProgress)).avatarUrl}
          onUploaded={(avatarUrl) => patch((s) => ({ ...s, profile: { ...s.profile, avatarUrl } }))}
        />
        <TextField
          label="Your name"
          value={name}
          maxLength={50}
          autoComplete="name"
          error={problem}
          onChange={(e) => {
            setName(e.target.value);
            setProblem(null);
            saveDraft('PROFILE', { displayName: e.target.value, timezone });
          }}
        />
        <TimezoneSelect
          value={timezone}
          onChange={(tz) => {
            setTimezone(tz);
            saveDraft('PROFILE', { displayName: name, timezone: tz });
          }}
        />
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ First action

const IDEAS = {
  TASK: ['Plan this week', 'Follow up with a client', 'Prepare the team meeting'],
  PROJECT: ['Website launch', 'Client onboarding', 'Quarterly goals'],
};

export function FirstActionStep({ state, run, saveDraft, setPrimary }: StepProps) {
  const draft = state.draft.FIRST_ACTION || {};
  const { createTask, createProject } = state.permissions;
  const [type, setType] = useState<'TASK' | 'PROJECT'>(
    draft.type === 'PROJECT' && createProject ? 'PROJECT' : createTask ? 'TASK' : 'PROJECT',
  );
  const [title, setTitle] = useState<string>(draft.title || '');
  const [due, setDue] = useState<string>(draft.due && draft.due >= dayFromNow(0) ? draft.due : '');
  const [problem, setProblem] = useState<string | null>(null);
  const done = state.firstAction;
  const noun = type === 'TASK' ? 'task' : 'project';

  useEffect(() => {
    setPrimary(done ? 'Finish' : `Create ${noun}`);
    return () => setPrimary(null);
  }, [done, noun, setPrimary]);

  const save = (next: { type?: string; title?: string; due?: string }) =>
    saveDraft('FIRST_ACTION', { type, title, due, ...next });

  const quick = [
    { value: dayFromNow(0), label: 'Today' },
    { value: dayFromNow(1), label: 'Tomorrow' },
    { value: dayFromNow(7), label: 'In a week' },
  ];

  return (
    <form
      id={FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const bad = done ? null : nameError(title, `a ${noun} name`, 120);
        setProblem(bad);
        if (!bad) {
          void run(() =>
            onboardingApi.firstAction(
              done ? { type: done.type, title: done.title } : { type, title: title.trim(), ...(due ? { dueDate: due } : {}) },
            ),
          );
        }
      }}
    >
      <Heading title={done ? 'Your first step is done' : 'Start with something real'}>
        {done
          ? 'You already created this. It is waiting in your workspace.'
          : 'Add one thing you want to get done. You will find it on your dashboard.'}
      </Heading>
      {done ? (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-surface p-4">
          <Check className="h-5 w-5 shrink-0 text-success" aria-hidden />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{done.title}</p>
            <p className="text-xs text-muted-foreground">{done.type === 'TASK' ? 'Task' : 'Project'}</p>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {createTask && createProject && (
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="What to create">
              {(
                [
                  { value: 'TASK', label: 'Task', text: 'One thing to do', Icon: CheckSquare },
                  { value: 'PROJECT', label: 'Project', text: 'A group of tasks', Icon: FolderKanban },
                ] as const
              ).map(({ value, label, text, Icon }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={type === value}
                  onClick={() => {
                    setType(value);
                    setProblem(null);
                    save({ type: value });
                  }}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border p-4 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    type === value ? 'border-primary bg-primary/5' : 'border-border bg-surface hover:border-border-strong',
                  )}
                >
                  <Icon
                    className={cn('h-5 w-5 shrink-0', type === value ? 'text-primary-ink' : 'text-muted-foreground')}
                    strokeWidth={1.5}
                    aria-hidden
                  />
                  <span>
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block text-xs text-muted-foreground">{text}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <div>
            <TextField
              label={type === 'TASK' ? 'Task name' : 'Project name'}
              value={title}
              maxLength={120}
              autoFocus
              placeholder={IDEAS[type][0]}
              error={problem}
              onChange={(e) => {
                setTitle(e.target.value);
                setProblem(null);
                save({ title: e.target.value });
              }}
            />
            {!title && (
              <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                <span className="text-muted-foreground">Ideas:</span>
                {IDEAS[type].map((i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      setTitle(i);
                      save({ title: i });
                    }}
                    className="font-medium text-primary-ink hover:underline"
                  >
                    {i}
                  </button>
                ))}
              </div>
            )}
          </div>
          <Field label="Due date (optional)">
            {({ id }) => (
              <div className="space-y-2.5">
                <Choices
                  label="Due date"
                  options={quick}
                  value={due}
                  onChange={(v) => {
                    setDue(v);
                    save({ due: v });
                  }}
                />
                <input
                  id={id}
                  type="date"
                  min={dayFromNow(0)}
                  value={due}
                  onChange={(e) => {
                    setDue(e.target.value);
                    save({ due: e.target.value });
                  }}
                  className="h-11 w-full rounded-xl border border-border bg-input px-3.5 text-base focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30 sm:text-sm"
                />
              </div>
            )}
          </Field>
        </div>
      )}
    </form>
  );
}

// ------------------------------------------------------------------ Success

export function SuccessStep({
  name,
  avatarUrl,
  workspaceName,
  firstAction,
  onOpen,
  opening,
}: {
  name: string;
  avatarUrl?: string | null;
  workspaceName: string;
  firstAction: { type: string; title: string } | null;
  onOpen: () => void;
  opening: boolean;
}) {
  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        <Avatar src={avatarUrl} name={name} size="lg" />
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-success text-success-foreground">
          <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden />
        </span>
      </div>
      <Heading title="You’re all set">
        {workspaceName} is ready. Your dashboard has a short checklist for whatever you skipped.
      </Heading>
      {firstAction && (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-border bg-surface p-4">
          {firstAction.type === 'TASK' ? (
            <CheckSquare className="h-5 w-5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />
          ) : (
            <FolderKanban className="h-5 w-5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{firstAction.title}</p>
            <p className="text-xs text-muted-foreground">Created</p>
          </div>
        </div>
      )}
      <Button type="button" loading={opening} onClick={onOpen} className="h-11 w-full rounded-xl text-sm">
        Open my dashboard
      </Button>
      <p className="mt-3 text-center text-xs text-muted-foreground" role="status">
        Taking you there now
      </p>
    </div>
  );
}

