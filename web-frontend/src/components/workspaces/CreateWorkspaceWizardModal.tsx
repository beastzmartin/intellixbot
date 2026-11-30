'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  Building2,
  Check,
  ChevronRight,
  Globe,
  Layers,
  Lock,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/utils';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  PERSONAL_DEFAULT_MODULES,
  WORKSPACE_MODULE_CATALOG,
  type WorkspaceModuleKey,
} from '@/lib/workspace/module-visibility';

export interface CreateWorkspaceWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated?: (workspace: any) => void;
  defaultType?: 'BUSINESS' | 'TEAM' | 'PERSONAL';
}

const BRAND_COLORS = [
  '#4f46e5',
  '#0284c7',
  '#059669',
  '#d97706',
  '#e11d48',
  '#7c3aed',
  '#0f766e',
  '#334155',
];

const INDUSTRY_OPTIONS = [
  'Software & Technology',
  'Digital Agency & Consulting',
  'Architecture & Engineering',
  'Finance & Accounting',
  'Healthcare & Life Sciences',
  'E-Commerce & Retail',
  'Education & Training',
  'Manufacturing & Logistics',
  'Legal & Compliance',
  'Other',
];

const SIZE_OPTIONS = ['1-10', '11-50', '51-200', '201-500', '500+'];

const COUNTRY_OPTIONS = [
  'India',
  'United States',
  'United Kingdom',
  'United Arab Emirates',
  'Singapore',
  'Canada',
  'Australia',
  'Germany',
  'Other',
];

const TIMEZONE_OPTIONS = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
];

const CURRENCY_OPTIONS = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'];
const LANGUAGE_OPTIONS = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'ar', label: 'Arabic' },
];

const TEAM_DEFAULT_MODULES: WorkspaceModuleKey[] = [
  'tasks',
  'projects',
  'ideas',
  'checklists',
  'templates',
  'calendar',
  'time_tracking',
  'reports',
  'activity',
  'departments',
  'employees',
  'clients',
  'integrations',
  'billing',
];

const BUSINESS_DEFAULT_MODULES: WorkspaceModuleKey[] = WORKSPACE_MODULE_CATALOG.map((m) => m.key);

function getDefaultModulesForType(type: 'BUSINESS' | 'TEAM' | 'PERSONAL'): WorkspaceModuleKey[] {
  if (type === 'PERSONAL') return [...PERSONAL_DEFAULT_MODULES];
  if (type === 'TEAM') return [...TEAM_DEFAULT_MODULES];
  return [...BUSINESS_DEFAULT_MODULES];
}

export function CreateWorkspaceWizardModal({
  isOpen,
  onClose,
  onCreated,
  defaultType = 'BUSINESS',
}: CreateWorkspaceWizardModalProps) {
  const { personalWorkspace, switchWorkspace, refreshContext } = useWorkspace();
  const [step, setStep] = useState<1 | 2>(1);
  const [workspaceType, setWorkspaceType] = useState<'BUSINESS' | 'TEAM' | 'PERSONAL'>(defaultType);
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [description, setDescription] = useState('');
  const [industry, setIndustry] = useState('Software & Technology');
  const [workspaceSize, setWorkspaceSize] = useState('11-50');
  const [brandColor, setBrandColor] = useState('#4f46e5');
  const [logoUrl, setLogoUrl] = useState('');

  const [country, setCountry] = useState('India');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [currency, setCurrency] = useState('INR');
  const [language, setLanguage] = useState('en');
  const [dateFormat, setDateFormat] = useState('DD/MM/YYYY');
  const [timeFormat, setTimeFormat] = useState<'12H' | '24H'>('12H');
  const [enabledModules, setEnabledModules] = useState<WorkspaceModuleKey[]>(() =>
    getDefaultModulesForType(defaultType),
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const resolvedType =
      defaultType === 'PERSONAL' && personalWorkspace ? 'BUSINESS' : defaultType;
    setStep(1);
    setWorkspaceType(resolvedType);
    setName('');
    setCompanyName('');
    setDescription('');
    setIndustry('Software & Technology');
    setWorkspaceSize('11-50');
    setBrandColor('#4f46e5');
    setLogoUrl('');
    setEnabledModules(getDefaultModulesForType(resolvedType));
    setError('');
    try {
      const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (detectedTz) setTimezone(detectedTz);
    } catch {
      // Keep default timezone
    }
  }, [isOpen, defaultType, personalWorkspace]);

  const handleTypeSelect = (nextType: 'BUSINESS' | 'TEAM' | 'PERSONAL') => {
    setWorkspaceType(nextType);
    setEnabledModules(getDefaultModulesForType(nextType));
    if (nextType === 'PERSONAL' && !name.trim()) {
      setName('Personal Workspace');
    }
  };

  const toggleModule = (key: WorkspaceModuleKey) => {
    if (key === 'tasks') return;
    setEnabledModules((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const availableModules = useMemo(() => {
    if (workspaceType === 'PERSONAL') {
      return WORKSPACE_MODULE_CATALOG.filter((m) => !m.organizationalOnly);
    }
    return WORKSPACE_MODULE_CATALOG;
  }, [workspaceType]);

  const handleCreate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setError('Workspace name must be at least 2 characters.');
      setStep(1);
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const created = await workspacesApi.createWorkspace({
        name: trimmedName,
        type: workspaceType,
        description: description.trim() || undefined,
        businessName: companyName.trim() || undefined,
        industryType: workspaceType === 'PERSONAL' ? undefined : industry,
        workspaceSize: workspaceType === 'PERSONAL' ? '1' : workspaceSize,
        country,
        timezone,
        language,
        currency,
        dateFormat,
        timeFormat,
        brandColor,
        logoUrl: logoUrl.trim() || undefined,
        enabledModules: Array.from(new Set<WorkspaceModuleKey>(['tasks', ...enabledModules])),
      });

      await refreshContext();
      if (created?.id) {
        await switchWorkspace(created.id, { force: true, redirectTo: '/dashboard' });
      }
      onCreated?.(created);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to create workspace. Please verify details and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs animate-in fade-in duration-150">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-workspace-wizard-title"
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border border-border bg-surface text-foreground shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
              <Sparkles className="h-3.5 w-3.5" />
              Workspace Setup · Step {step} of 2
            </div>
            <h2 id="create-workspace-wizard-title" className="mt-1 text-lg font-bold text-foreground">
              Create New Workspace
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Launch an isolated workspace with its own tasks, projects, members, roles, and settings.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            aria-label="Close workspace creation modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleCreate} className="space-y-5 p-6">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}

          {step === 1 ? (
            <>
              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Workspace Type
                </label>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => handleTypeSelect('BUSINESS')}
                    className={cn(
                      'rounded-xl border p-4 text-left transition-all',
                      workspaceType === 'BUSINESS'
                        ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                        : 'border-border bg-background hover:bg-surface-hover',
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
                        <Building2 className="h-4 w-4" />
                      </span>
                      {workspaceType === 'BUSINESS' && <Check className="h-4 w-4 text-primary" />}
                    </div>
                    <div className="mt-3 text-sm font-semibold text-foreground">Business Workspace</div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Full organization suite with departments, employees, clients, attendance & workflows.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleTypeSelect('TEAM')}
                    className={cn(
                      'rounded-xl border p-4 text-left transition-all',
                      workspaceType === 'TEAM'
                        ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                        : 'border-border bg-background hover:bg-surface-hover',
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400">
                        <Users className="h-4 w-4" />
                      </span>
                      {workspaceType === 'TEAM' && <Check className="h-4 w-4 text-primary" />}
                    </div>
                    <div className="mt-3 text-sm font-semibold text-foreground">Team Workspace</div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Streamlined workspace for smaller collaborative teams and focused project groups.
                    </p>
                  </button>

                  {!personalWorkspace && (
                    <button
                      type="button"
                      onClick={() => handleTypeSelect('PERSONAL')}
                      className={cn(
                        'rounded-xl border p-4 text-left transition-all sm:col-span-2',
                        workspaceType === 'PERSONAL'
                          ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                          : 'border-border bg-background hover:bg-surface-hover',
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600">
                            <User className="h-4 w-4" />
                          </span>
                          <div>
                            <div className="text-sm font-semibold text-foreground">Personal Workspace</div>
                            <div className="text-[11px] text-muted-foreground">
                              Private productivity vault — visible only to your account.
                            </div>
                          </div>
                        </div>
                        {workspaceType === 'PERSONAL' && <Check className="h-4 w-4 text-primary" />}
                      </div>
                    </button>
                  )}
                </div>

                {personalWorkspace && (
                  <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Lock className="h-3.5 w-3.5 text-emerald-500" />
                    Your private Personal Workspace ({personalWorkspace.name}) is already active and isolated.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-medium text-foreground">
                    Workspace Name <span className="text-rose-500">*</span>
                  </label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={
                      workspaceType === 'BUSINESS'
                        ? 'e.g. Acme Engineering HQ'
                        : workspaceType === 'TEAM'
                          ? 'e.g. Q4 Product Launch Squad'
                          : 'Personal Workspace'
                    }
                    required
                    autoFocus
                  />
                </div>

                {workspaceType !== 'PERSONAL' && (
                  <>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-foreground">
                        Company / Organization Name
                      </label>
                      <Input
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        placeholder="Optional legal or trade name"
                      />
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-foreground">
                        Industry Type
                      </label>
                      <select
                        value={industry}
                        onChange={(e) => setIndustry(e.target.value)}
                        className="h-10 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40"
                      >
                        {INDUSTRY_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-foreground">
                        Workspace Size
                      </label>
                      <select
                        value={workspaceSize}
                        onChange={(e) => setWorkspaceSize(e.target.value)}
                        className="h-10 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40"
                      >
                        {SIZE_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt} members
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">
                    Logo Image URL (Optional)
                  </label>
                  <Input
                    value={logoUrl}
                    onChange={(e) => setLogoUrl(e.target.value)}
                    placeholder="https://..."
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-medium text-foreground">
                    Description (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Brief purpose or focus of this workspace..."
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-medium text-foreground">
                    Brand Accent Color
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {BRAND_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setBrandColor(color)}
                        className={cn(
                          'h-7 w-7 rounded-full border-2 transition-transform',
                          brandColor === color
                            ? 'scale-110 border-foreground ring-2 ring-primary/30'
                            : 'border-transparent hover:scale-105',
                        )}
                        style={{ backgroundColor: color }}
                        aria-label={`Select color ${color}`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Globe className="h-3.5 w-3.5" /> Regional Preferences
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-foreground">Country</label>
                    <select
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="h-9 w-full rounded-xl border border-border bg-background px-2.5 text-xs text-foreground"
                    >
                      {COUNTRY_OPTIONS.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-foreground">Timezone</label>
                    <select
                      value={TIMEZONE_OPTIONS.includes(timezone) ? timezone : 'Asia/Kolkata'}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="h-9 w-full rounded-xl border border-border bg-background px-2.5 text-xs text-foreground"
                    >
                      {!TIMEZONE_OPTIONS.includes(timezone) && (
                        <option value={timezone}>{timezone}</option>
                      )}
                      {TIMEZONE_OPTIONS.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-foreground">Currency</label>
                    <select
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                      className="h-9 w-full rounded-xl border border-border bg-background px-2.5 text-xs text-foreground"
                    >
                      {CURRENCY_OPTIONS.map((cur) => (
                        <option key={cur} value={cur}>
                          {cur}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-foreground">Language</label>
                    <select
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className="h-9 w-full rounded-xl border border-border bg-background px-2.5 text-xs text-foreground"
                    >
                      {LANGUAGE_OPTIONS.map((lang) => (
                        <option key={lang.value} value={lang.value}>
                          {lang.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-foreground">Date Format</label>
                    <select
                      value={dateFormat}
                      onChange={(e) => setDateFormat(e.target.value)}
                      className="h-9 w-full rounded-xl border border-border bg-background px-2.5 text-xs text-foreground"
                    >
                      <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                      <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                      <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-foreground">Time Format</label>
                    <select
                      value={timeFormat}
                      onChange={(e) => setTimeFormat(e.target.value.toUpperCase() === '24H' ? '24H' : '12H')}
                      className="h-9 w-full rounded-xl border border-border bg-background px-2.5 text-xs text-foreground"
                    >
                      <option value="12H">12-hour (AM/PM)</option>
                      <option value="24H">24-hour</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="space-y-3 border-t border-border pt-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <Layers className="h-3.5 w-3.5" /> Enabled Modules ({enabledModules.length})
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    Can be customized anytime in Settings
                  </span>
                </div>

                <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                  {availableModules.map((mod) => {
                    const active = enabledModules.includes(mod.key);
                    const locked = mod.key === 'tasks';
                    return (
                      <button
                        key={mod.key}
                        type="button"
                        disabled={locked}
                        onClick={() => toggleModule(mod.key)}
                        className={cn(
                          'flex items-start justify-between gap-2 rounded-xl border p-2.5 text-left transition-colors',
                          active
                            ? 'border-primary/40 bg-primary/5'
                            : 'border-border bg-background opacity-75 hover:opacity-100',
                          locked && 'cursor-not-allowed opacity-90',
                        )}
                      >
                        <div>
                          <div className="text-xs font-semibold text-foreground">
                            {mod.label}
                            {locked && (
                              <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                                (Core)
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                            {mod.description}
                          </div>
                        </div>
                        <div
                          className={cn(
                            'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                            active
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border bg-surface',
                          )}
                        >
                          {active && <Check className="h-3 w-3" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
                Cancel
              </Button>
              {step === 1 && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleCreate()}
                  disabled={submitting || name.trim().length < 2}
                >
                  Skip & Create Now
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {step === 2 ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setStep(1)}
                    disabled={submitting}
                  >
                    Back
                  </Button>
                  <Button type="submit" loading={submitting}>
                    <Briefcase className="h-4 w-4" />
                    Create Workspace
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  onClick={() => {
                    if (name.trim().length < 2) {
                      setError('Workspace name must be at least 2 characters.');
                      return;
                    }
                    setError('');
                    setStep(2);
                  }}
                >
                  Next: Preferences & Modules
                  <ChevronRight className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
