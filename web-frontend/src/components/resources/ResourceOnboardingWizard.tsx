'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Layers,
  MapPin,
  Package,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import {
  resourcesApi,
  type IndustryTemplateKey,
  type ResourceModulesOverview,
  type ResourcePresetKey,
  type TerminologyEntry,
} from '@/lib/api/resources.api';
import { cn } from '@/lib/utils';

const STEP_LABELS = [
  { step: 1, title: 'Select Modules', short: 'Modules' },
  { step: 2, title: 'Business Profile', short: 'Profile' },
  { step: 3, title: 'Preset Mode', short: 'Preset' },
  { step: 4, title: 'Terminology', short: 'Labels' },
  { step: 5, title: 'Starter Types', short: 'Schemas' },
  { step: 6, title: 'Locations & UOMs', short: 'Locations' },
  { step: 7, title: 'Plan & Quotas', short: 'Quotas' },
  { step: 8, title: 'Review & Activate', short: 'Confirm' },
] as const;

export interface ResourceOnboardingWizardProps {
  workspaceId: string;
  isPersonalWorkspace?: boolean;
  overview: ResourceModulesOverview;
  onClose?: () => void;
  onCompleted: () => Promise<void> | void;
}

export function ResourceOnboardingWizard({
  workspaceId,
  isPersonalWorkspace = false,
  overview,
  onClose,
  onCompleted,
}: ResourceOnboardingWizardProps) {
  const ob = overview.onboarding;
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [step, setStep] = useState<number>(() =>
    Math.min(Math.max(ob?.currentStep || 1, 1), 8),
  );
  const [selectedModules, setSelectedModules] = useState<string[]>(() => {
    if (ob?.selectedModules?.length) return ob.selectedModules;
    const active = overview.modules
      .filter((m) => m.activatable && m.workspaceStatus === 'ACTIVE')
      .map((m) => m.key);
    return active.length > 0 ? active : ['records'];
  });
  const [industryKey, setIndustryKey] = useState<IndustryTemplateKey>(
    (ob?.industryTemplate as IndustryTemplateKey) || 'GENERAL',
  );
  const [presetKey, setPresetKey] = useState<ResourcePresetKey>(
    (ob?.presetKey as ResourcePresetKey) || 'SIMPLE',
  );
  const [terminology, setTerminology] = useState<Record<string, TerminologyEntry>>(() => ({
    records: overview.terminology?.records || { singular: 'Record', plural: 'Records' },
    items: overview.terminology?.items || { singular: 'Item', plural: 'Items' },
    locations: overview.terminology?.locations || { singular: 'Location', plural: 'Locations' },
    ...(ob?.draftPayload?.terminologyOverrides || {}),
  }));
  const [createStarterRecordTypes, setCreateStarterRecordTypes] = useState<boolean>(
    ob?.draftPayload?.createStarterRecordTypes !== false,
  );
  const [createStarterCategories, setCreateStarterCategories] = useState<boolean>(
    ob?.draftPayload?.createStarterCategories !== false,
  );
  const [createPrimaryLocation, setCreatePrimaryLocation] = useState<boolean>(
    ob?.draftPayload?.createPrimaryLocation !== false,
  );
  const [primaryLocationName, setPrimaryLocationName] = useState<string>(
    typeof ob?.draftPayload?.primaryLocationName === 'string' && ob.draftPayload.primaryLocationName
      ? ob.draftPayload.primaryLocationName
      : overview.industries.find((i) => i.key === industryKey)?.defaultLocationName || 'Main Store',
  );
  const [onboardingVersion, setOnboardingVersion] = useState<number>(ob?.version || 1);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedIndustry = useMemo(
    () => overview.industries.find((i) => i.key === industryKey) || overview.industries[0],
    [overview.industries, industryKey],
  );
  const selectedPreset = useMemo(
    () => overview.presets.find((p) => p.key === presetKey) || overview.presets[0],
    [overview.presets, presetKey],
  );

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  const handleToggleModule = (modKey: 'records' | 'inventory') => {
    setSelectedModules((prev) => {
      const exists = prev.includes(modKey);
      if (modKey === 'inventory') {
        if (exists) return prev.filter((m) => m !== 'inventory');
        return Array.from(new Set([...prev, 'records', 'inventory']));
      }
      if (exists) {
        return prev.filter((m) => m !== 'records' && m !== 'inventory');
      }
      return Array.from(new Set([...prev, 'records']));
    });
  };

  const handleSelectIndustry = (nextKey: IndustryTemplateKey) => {
    setIndustryKey(nextKey);
    const found = overview.industries.find((i) => i.key === nextKey);
    if (found) {
      setTerminology({
        records: found.terminology.records || { singular: 'Record', plural: 'Records' },
        items: found.terminology.items || { singular: 'Item', plural: 'Items' },
        locations: found.terminology.locations || { singular: 'Location', plural: 'Locations' },
      });
      setPrimaryLocationName(found.defaultLocationName);
    }
  };

  const persistStepAndMove = async (targetStep: number) => {
    setErrorMsg(null);
    if (selectedModules.length === 0) {
      setErrorMsg('Select at least one module (Records Database) before continuing.');
      return;
    }
    setSaving(true);
    try {
      const res = await resourcesApi.saveOnboardingStep(workspaceId, {
        step: targetStep,
        selectedModules,
        industryTemplate: industryKey,
        presetKey,
        markStepCompleted: targetStep > step,
        expectedVersion: onboardingVersion,
        draftPayload: {
          terminologyOverrides: terminology,
          createStarterRecordTypes,
          createStarterCategories,
          createPrimaryLocation,
          primaryLocationName,
        },
      });
      setOnboardingVersion(res.version || onboardingVersion + 1);
      setStep(targetStep);
    } catch (err: any) {
      setErrorMsg(err?.detail || err?.message || 'Unable to save setup progress.');
    } finally {
      setSaving(false);
    }
  };

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (selectedModules.length === 0) {
      setErrorMsg('At least one activatable module is required.');
      return;
    }
    setSaving(true);
    try {
      await resourcesApi.completeOnboarding(workspaceId, {
        selectedModules,
        presetKey,
        industryTemplate: industryKey,
        terminologyOverrides: terminology,
        enabledFeatures: selectedPreset?.enabledFeatures,
        setupOptions: {
          createStarterRecordTypes,
          createStarterCategories,
          createPrimaryLocation,
          primaryLocationName: primaryLocationName.trim() || selectedIndustry?.defaultLocationName || 'Main Store',
        },
      });
      await onCompleted();
    } catch (err: any) {
      setErrorMsg(err?.detail || err?.message || 'Unable to activate modules. Verify plan entitlements and try again.');
    } finally {
      setSaving(false);
    }
  };

  const inventoryAvailableInPlan = useMemo(() => {
    if (isPersonalWorkspace) return false;
    const inv = overview.modules.find((m) => m.key === 'inventory');
    return inv ? inv.availabilityState !== 'BLOCKED_BY_PLAN' : false;
  }, [overview.modules, isPersonalWorkspace]);

  return (
    <form onSubmit={handleComplete} className="space-y-6">
      <nav aria-label="Setup steps" className="overflow-x-auto pb-1">
        <ol className="flex min-w-max items-center gap-1.5">
          {STEP_LABELS.map((item) => {
            const active = item.step === step;
            const completed = item.step < step || (ob?.completedSteps || []).includes(item.step);
            return (
              <li key={item.step}>
                <button
                  type="button"
                  aria-current={active ? 'step' : undefined}
                  onClick={() => void persistStepAndMove(item.step)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                    active
                      ? 'border-primary bg-primary/10 text-primary-ink'
                      : completed
                        ? 'border-success/30 bg-success/5 text-success-ink'
                        : 'border-border bg-surface text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span
                    className={cn(
                      'inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold',
                      active
                        ? 'bg-primary text-primary-foreground'
                        : completed
                          ? 'bg-success/20 text-success-ink'
                          : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {completed && !active ? <Check className="h-2.5 w-2.5" /> : item.step}
                  </span>
                  <span>{item.short}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {errorMsg && (
        <div role="alert" aria-live="polite" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs font-medium text-destructive-ink">
          {errorMsg}
        </div>
      )}

      <div className="rounded-2xl border border-border bg-surface p-5 space-y-4">
        <div className="border-b border-border/70 pb-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Step {step} of 8
          </p>
          <h3 ref={headingRef} tabIndex={-1} className="text-base font-semibold text-foreground outline-none">
            {STEP_LABELS[step - 1]?.title}
          </h3>
        </div>

        {step === 1 && (
          <fieldset className="space-y-3">
            <legend className="text-xs text-muted-foreground mb-2">
              Choose the optional foundation modules to activate for this workspace. Unselected modules stay hidden cleanly.
            </legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label
                className={cn(
                  'flex items-start gap-3 rounded-xl border p-4 cursor-pointer transition-colors',
                  selectedModules.includes('records') ? 'border-primary bg-primary/5' : 'border-border bg-background',
                )}
              >
                <input
                  type="checkbox"
                  checked={selectedModules.includes('records')}
                  onChange={() => handleToggleModule('records')}
                  className="mt-1"
                />
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Database className="h-4 w-4 text-primary-ink" />
                    <span>Records Database</span>
                    <Badge variant="success">Available</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Configurable entity types, dynamic custom fields, relationships, duplicate merge and CSV/XLSX import.
                  </p>
                </div>
              </label>

              <label
                className={cn(
                  'flex items-start gap-3 rounded-xl border p-4 transition-colors',
                  !inventoryAvailableInPlan ? 'opacity-65 cursor-not-allowed bg-muted/40 border-border' : 'cursor-pointer',
                  selectedModules.includes('inventory') ? 'border-primary bg-primary/5' : 'border-border bg-background',
                )}
              >
                <input
                  type="checkbox"
                  disabled={!inventoryAvailableInPlan}
                  checked={selectedModules.includes('inventory')}
                  onChange={() => handleToggleModule('inventory')}
                  className="mt-1"
                />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                    <Package className="h-4 w-4 text-primary-ink" />
                    <span>Inventory Master Data</span>
                    <Badge variant={inventoryAvailableInPlan ? 'success' : 'warning'}>
                      {isPersonalWorkspace ? 'Org Only' : inventoryAvailableInPlan ? 'Requires Records' : 'Upgrade Required'}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Item catalog, nested categories, variants matrix, Decimal units of measure, SKUs/QR & warehouse hierarchy.
                  </p>
                </div>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 pt-2">
              {overview.modules
                .filter((m) => !m.activatable)
                .map((m) => (
                  <div key={m.key} className="rounded-xl border border-dashed border-border bg-muted/30 p-3 flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-foreground">{m.name}</div>
                      <p className="text-[11px] text-muted-foreground mt-0.5">{m.description}</p>
                    </div>
                    <Badge variant="secondary">{m.plannedPhase || 'Future Phase'}</Badge>
                  </div>
                ))}
            </div>
          </fieldset>
        )}

        {step === 2 && (
          <fieldset className="space-y-3">
            <legend className="text-xs text-muted-foreground">
              Select your business profile to prefill starter entity schemas, categories, and terminology.
            </legend>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {overview.industries.map((ind) => {
                const selected = industryKey === ind.key;
                return (
                  <button
                    key={ind.key}
                    type="button"
                    onClick={() => handleSelectIndustry(ind.key)}
                    aria-pressed={selected}
                    className={cn(
                      'rounded-xl border p-3.5 text-left transition-colors',
                      selected ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-border bg-background hover:bg-muted/40',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">{ind.label}</span>
                      {selected && <Check className="h-3.5 w-3.5 text-primary-ink" />}
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Starts with {ind.starterRecordTypes.map((r) => r.pluralName).join(', ')} &bull; {ind.defaultLocationName}
                    </p>
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}

        {step === 3 && (
          <fieldset className="space-y-3">
            <legend className="text-xs text-muted-foreground">
              Choose UI complexity and governance defaults. You can switch modes anytime without losing records.
            </legend>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {overview.presets.map((p) => {
                const selected = presetKey === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setPresetKey(p.key)}
                    aria-pressed={selected}
                    className={cn(
                      'rounded-xl border p-4 text-left flex flex-col justify-between transition-colors',
                      selected ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-border bg-background hover:bg-muted/40',
                    )}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">{p.name}</span>
                        <Badge variant={selected ? 'success' : 'outline'}>{p.settings.uiComplexity}</Badge>
                      </div>
                      <p className="mt-1.5 text-xs text-muted-foreground">{p.description}</p>
                    </div>
                    <p className="mt-3 text-[11px] text-muted-foreground border-t border-border/60 pt-2">
                      Best for: {p.recommendedFor}
                    </p>
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Customize how modules appear in workspace navigation, headers, and exports (e.g. Customers vs Clients, Products vs Materials).
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {(['records', 'items', 'locations'] as const).map((termKey) => (
                <div key={termKey} className="rounded-xl border border-border bg-background p-3.5 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold capitalize text-foreground">
                    <Tag className="h-3.5 w-3.5 text-primary-ink" />
                    <span>{termKey} Label</span>
                  </div>
                  <Input
                    label="Singular"
                    value={terminology[termKey]?.singular || ''}
                    onChange={(e) =>
                      setTerminology((prev) => ({
                        ...prev,
                        [termKey]: { singular: e.target.value, plural: prev[termKey]?.plural || '' },
                      }))
                    }
                    maxLength={40}
                  />
                  <Input
                    label="Plural (Navigation)"
                    value={terminology[termKey]?.plural || ''}
                    onChange={(e) =>
                      setTerminology((prev) => ({
                        ...prev,
                        [termKey]: { singular: prev[termKey]?.singular || '', plural: e.target.value },
                      }))
                    }
                    maxLength={40}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Review starter directory schemas & inventory categories included with {selectedIndustry?.label}.
            </p>
            <div className="space-y-2.5">
              <label className="flex items-center gap-2.5 rounded-xl border border-border bg-background p-3 text-xs font-medium text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={createStarterRecordTypes}
                  onChange={(e) => setCreateStarterRecordTypes(e.target.checked)}
                />
                <span>
                  Seed starter Record Types ({selectedIndustry?.starterRecordTypes.map((r) => r.pluralName).join(', ')})
                </span>
              </label>

              {selectedModules.includes('inventory') && (
                <label className="flex items-center gap-2.5 rounded-xl border border-border bg-background p-3 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createStarterCategories}
                    onChange={(e) => setCreateStarterCategories(e.target.checked)}
                  />
                  <span>
                    Seed starter Categories ({selectedIndustry?.starterCategories.map((c) => c.name).join(', ')})
                  </span>
                </label>
              )}
            </div>
          </div>
        )}

        {step === 6 && (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              {selectedModules.includes('inventory')
                ? 'Inventory setup seeds standard Units of Measure (PCS, BOX, KG, M, LTR) and can initialize your primary stock-holding location.'
                : 'Location setup applies when Inventory Master Data is selected. You can still configure it later.'}
            </p>
            {selectedModules.includes('inventory') && (
              <div className="rounded-xl border border-border bg-background p-4 space-y-3">
                <label className="flex items-center gap-2.5 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createPrimaryLocation}
                    onChange={(e) => setCreatePrimaryLocation(e.target.checked)}
                  />
                  <span>Create initial primary {terminology.locations?.singular || 'Location'}</span>
                </label>
                {createPrimaryLocation && (
                  <Input
                    label={`Primary ${terminology.locations?.singular || 'Location'} Name (${selectedIndustry?.defaultLocationType})`}
                    value={primaryLocationName}
                    onChange={(e) => setPrimaryLocationName(e.target.value)}
                    maxLength={80}
                  />
                )}
              </div>
            )}
          </div>
        )}

        {step === 7 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-xl border border-border bg-background px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <ShieldCheck className="h-4 w-4 text-primary-ink" />
                <span>Active Subscription Plan</span>
              </div>
              <Badge variant="default">{overview.planCode}</Badge>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {Object.entries(overview.quotas || {}).map(([key, quota]) => (
                <div key={key} className="rounded-xl border border-border bg-background p-3 flex items-center justify-between text-xs">
                  <span className="font-medium text-muted-foreground">{key.replace(/_/g, ' ')}</span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {quota.used} / {quota.limit === null ? 'Unlimited' : quota.limit}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {step === 8 && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-primary/25 bg-primary/5 p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Sparkles className="h-4 w-4 text-primary-ink" />
                <span>Ready to Activate Universal Resource Foundation</span>
              </div>
              <ul className="space-y-1.5 text-muted-foreground">
                <li className="flex items-center gap-2">
                  <Layers className="h-3.5 w-3.5 text-primary-ink" />
                  <span>Modules: <strong className="text-foreground">{selectedModules.join(', ')}</strong></span>
                </li>
                <li className="flex items-center gap-2">
                  <Building2 className="h-3.5 w-3.5 text-primary-ink" />
                  <span>Profile: <strong className="text-foreground">{selectedIndustry?.label}</strong> ({selectedPreset?.name})</span>
                </li>
                <li className="flex items-center gap-2">
                  <Tag className="h-3.5 w-3.5 text-primary-ink" />
                  <span>
                    Labels: <strong className="text-foreground">{terminology.records?.plural}</strong>
                    {selectedModules.includes('inventory') ? ` · ${terminology.items?.plural} · ${terminology.locations?.plural}` : ''}
                  </span>
                </li>
                {selectedModules.includes('inventory') && createPrimaryLocation && (
                  <li className="flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5 text-primary-ink" />
                    <span>Initial Location: <strong className="text-foreground">{primaryLocationName}</strong></span>
                  </li>
                )}
              </ul>
            </div>
            <p className="text-muted-foreground">
              Master Data &amp; Schemas Only: No stock balances or accounting postings are created during Master Data setup.
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {step > 1 && (
            <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => void persistStepAndMove(step - 1)}>
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Previous</span>
            </Button>
          )}
          {onClose && (
            <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onClose}>
              Save Draft &amp; Close
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {step < 8 ? (
            <Button type="button" size="sm" loading={saving} onClick={() => void persistStepAndMove(step + 1)}>
              <span>Save &amp; Continue</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          ) : (
            <Button type="submit" size="sm" loading={saving}>
              <Check className="h-3.5 w-3.5" />
              <span>Complete Setup &amp; Activate</span>
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
