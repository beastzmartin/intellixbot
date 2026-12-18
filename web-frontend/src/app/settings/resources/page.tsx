'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Database,
  Layers,
  Package,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  CardHeading,
  EmptyState,
  PageHero,
  PremiumPage,
  ProgressTrack,
  SegmentedTabs,
  StatCard,
  StatusPill,
  premiumCard,
} from '@/components/premium/kit';
import { ResourceOnboardingWizard } from '@/components/resources/ResourceOnboardingWizard';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  resourcesApi,
  type EffectiveAvailabilityState,
  type ResourceModulesOverview,
  type ResourcePresetKey,
  type TerminologyEntry,
} from '@/lib/api/resources.api';

type SettingsTab = 'modules' | 'terminology' | 'quotas';

const AVAILABILITY_META: Record<
  EffectiveAvailabilityState,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info' }
> = {
  AVAILABLE: { label: 'Active', tone: 'success' },
  DISABLED_BY_WORKSPACE: { label: 'Opt-In (Off)', tone: 'neutral' },
  DISABLED_BY_DEPENDENCY: { label: 'Needs Prerequisite', tone: 'warning' },
  BLOCKED_BY_PLAN: { label: 'Plan Upgrade Required', tone: 'warning' },
  BLOCKED_BY_PERMISSION: { label: 'Permission Restricted', tone: 'danger' },
  NOT_YET_AVAILABLE: { label: 'Future Phase', tone: 'info' },
  WORKSPACE_ARCHIVED: { label: 'Workspace Archived', tone: 'danger' },
};

export default function ResourceSettingsPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission, refreshContext } = useWorkspace();
  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const canManage =
    Boolean(activeWorkspace?.isOwner) ||
    hasPermission('resources.settings.manage') ||
    hasPermission('settings.security');

  const [tab, setTab] = useState<SettingsTab>('modules');
  const [overview, setOverview] = useState<ResourceModulesOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);

  const [terminology, setTerminology] = useState<Record<string, TerminologyEntry>>({
    records: { singular: 'Record', plural: 'Records' },
    items: { singular: 'Item', plural: 'Items' },
    locations: { singular: 'Location', plural: 'Locations' },
  });
  const [uiComplexity, setUiComplexity] = useState<'SIMPLE' | 'STANDARD' | 'ENTERPRISE'>('SIMPLE');
  const [autoGenerateCodes, setAutoGenerateCodes] = useState(true);
  const [requireCategoryForItems, setRequireCategoryForItems] = useState(false);

  const [presetPreview, setPresetPreview] = useState<any | null>(null);
  const [deactivateConfirmKey, setDeactivateConfirmKey] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const data = await resourcesApi.getModulesOverview(activeWorkspaceId);
      setOverview(data);
      setTerminology({
        records: data.terminology?.records || { singular: 'Record', plural: 'Records' },
        items: data.terminology?.items || { singular: 'Item', plural: 'Items' },
        locations: data.terminology?.locations || { singular: 'Location', plural: 'Locations' },
      });
      const recMod = data.modules.find((m) => m.key === 'records');
      if (recMod?.settings) {
        if (recMod.settings.uiComplexity) setUiComplexity(recMod.settings.uiComplexity);
        if (typeof recMod.settings.autoGenerateCodes === 'boolean') {
          setAutoGenerateCodes(recMod.settings.autoGenerateCodes);
        }
        if (typeof recMod.settings.requireCategoryForItems === 'boolean') {
          setRequireCategoryForItems(recMod.settings.requireCategoryForItems);
        }
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to load Resource settings.' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleActivate = async (moduleKey: string, includeDeps = true) => {
    if (!activeWorkspaceId) return;
    setBusyKey(moduleKey);
    setStatusMsg(null);
    try {
      await resourcesApi.activateModule(activeWorkspaceId, moduleKey, {
        includeDependencies: includeDeps,
      });
      await Promise.all([loadOverview(), refreshContext()]);
      setStatusMsg({ type: 'success', text: `Module "${moduleKey}" activated for workspace.` });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || `Unable to activate "${moduleKey}".` });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeactivate = async (moduleKey: string, acknowledgeDependentDisable = false) => {
    if (!activeWorkspaceId) return;
    setBusyKey(moduleKey);
    setStatusMsg(null);
    try {
      await resourcesApi.deactivateModule(activeWorkspaceId, moduleKey, {
        acknowledgeDependentDisable,
      });
      setDeactivateConfirmKey(null);
      await Promise.all([loadOverview(), refreshContext()]);
      setStatusMsg({ type: 'success', text: `Module "${moduleKey}" disabled. Existing records remain preserved.` });
    } catch (err: any) {
      if (err?.code === 'MODULE_DEPENDENCY_WARNING' || err?.code === 'MODULE_DEPENDENCY_CONFIRMATION_REQUIRED') {
        setDeactivateConfirmKey(moduleKey);
      } else {
        setStatusMsg({ type: 'error', text: err?.detail || err?.message || `Unable to disable "${moduleKey}".` });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handlePreviewPreset = async (presetKey: ResourcePresetKey) => {
    if (!activeWorkspaceId) return;
    setBusyKey(`preset-${presetKey}`);
    setStatusMsg(null);
    try {
      const diff = await resourcesApi.applyPreset(activeWorkspaceId, { presetKey, dryRun: true });
      setPresetPreview(diff);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to preview preset.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleApplyPreset = async (presetKey: ResourcePresetKey) => {
    if (!activeWorkspaceId) return;
    setBusyKey(`preset-${presetKey}`);
    setStatusMsg(null);
    try {
      await resourcesApi.applyPreset(activeWorkspaceId, { presetKey, dryRun: false });
      setPresetPreview(null);
      await Promise.all([loadOverview(), refreshContext()]);
      setStatusMsg({ type: 'success', text: `Applied "${presetKey}" configuration preset.` });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to apply preset.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveTerminology = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setBusyKey('terminology');
    setStatusMsg(null);
    try {
      await resourcesApi.updateSettings(activeWorkspaceId, {
        moduleKey: 'records',
        terminologyOverrides: terminology,
        settings: {
          uiComplexity,
          autoGenerateCodes,
          requireCategoryForItems,
        },
      });
      await Promise.all([loadOverview(), refreshContext()]);
      setStatusMsg({ type: 'success', text: 'Workspace terminology and preferences updated.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to update settings.' });
    } finally {
      setBusyKey(null);
    }
  };

  const activeModuleCount = overview?.modules.filter((m) => m.availabilityState === 'AVAILABLE').length ?? 0;
  const completedStepsCount = overview?.onboarding?.completedSteps?.length ?? 0;

  return (
    <PremiumPage>
        <PageHero
          icon={Layers}
          tone="primary"
          crumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Records & Inventory' }]}
          title="Records & Inventory Foundation"
          description="Opt-in workspace configuration for Records Database, Inventory Master Data, presets, dynamic terminology, and plan quotas."
          actions={
            <>
              <Button variant="outline" size="sm" onClick={() => void loadOverview()} disabled={loading}>
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Refresh</span>
              </Button>
              {canManage && overview && (
                <Button size="sm" onClick={() => setWizardOpen(true)}>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {overview.onboarding?.status === 'IN_PROGRESS'
                      ? `Resume Setup (${overview.onboarding.currentStep}/8)`
                      : 'Launch 8-Step Setup Wizard'}
                  </span>
                </Button>
              )}
            </>
          }
        />

        {statusMsg && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-xl border px-4 py-3 text-xs font-medium ${
              statusMsg.type === 'success'
                ? 'border-success/25 bg-success/10 text-success-ink'
                : 'border-destructive/25 bg-destructive/10 text-destructive-ink'
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        {deactivateConfirmKey && (
          <div className="rounded-xl border border-warning/30 bg-warning/10 p-4 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-warning-ink">
              <AlertTriangle className="h-4 w-4" />
              <span>Disable {deactivateConfirmKey} and Dependent Modules?</span>
            </div>
            <p className="text-foreground">
              Disabling <strong>records</strong> will also disable <strong>inventory</strong> because Inventory relies on shared Records infrastructure. All stored records and items remain preserved in PostgreSQL.
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="destructive" loading={busyKey === deactivateConfirmKey} onClick={() => void handleDeactivate(deactivateConfirmKey, true)}>
                Confirm Disable Both
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDeactivateConfirmKey(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {loading || !overview ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Active Modules" value={activeModuleCount} tone="primary" icon={Layers} hint="Opt-in workspace activation" />
              <StatCard label="Plan Tier" value={overview.planCode} tone="info" icon={ShieldCheck} hint={`Access: ${overview.subscriptionAccess}`} />
              <StatCard
                label="Setup Progress"
                value={overview.onboarding.status === 'COMPLETED' ? 'Complete' : `${completedStepsCount}/8`}
                tone={overview.onboarding.status === 'COMPLETED' ? 'success' : 'neutral'}
                icon={Sparkles}
                hint={overview.onboarding.presetKey || 'SIMPLE preset'}
              />
              <StatCard
                label={overview.terminology?.items?.plural || 'Items'}
                value={overview.quotas?.inventory_items_max?.used ?? 0}
                tone="neutral"
                icon={Package}
                hint={
                  overview.quotas?.inventory_items_max?.limit != null
                    ? `of ${overview.quotas.inventory_items_max.limit} limit`
                    : 'Master Data Only'
                }
              />
            </div>

            <SegmentedTabs
              label="Resource Settings Sections"
              value={tab}
              onChange={setTab}
              items={[
                { id: 'modules', label: 'Modules & Presets', icon: Layers },
                { id: 'terminology', label: 'Terminology & Complexity', icon: Tag },
                { id: 'quotas', label: 'Plan Quotas', icon: ShieldCheck },
              ]}
            />

            {tab === 'modules' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {overview.modules.map((mod) => {
                    const meta = AVAILABILITY_META[mod.availabilityState] || AVAILABILITY_META.DISABLED_BY_WORKSPACE;
                    const isActive = mod.workspaceStatus === 'ACTIVE' && mod.availabilityState === 'AVAILABLE';
                    const canToggle = mod.activatable && canManage && mod.availabilityState !== 'BLOCKED_BY_PLAN' && mod.availabilityState !== 'WORKSPACE_ARCHIVED';
                    return (
                      <div key={mod.key} className={`${premiumCard} p-5 space-y-3`}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <span className="rounded-xl border border-border bg-muted p-2">
                              {mod.key === 'inventory' ? (
                                <Package className="h-4 w-4 text-primary-ink" />
                              ) : (
                                <Database className="h-4 w-4 text-primary-ink" />
                              )}
                            </span>
                            <div>
                              <h2 className="text-sm font-semibold text-foreground">{mod.name}</h2>
                              <p className="mt-0.5 text-xs text-muted-foreground">{mod.description}</p>
                            </div>
                          </div>
                          <StatusPill tone={meta.tone} live={isActive}>
                            {meta.label}
                          </StatusPill>
                        </div>

                        {mod.dependsOn.length > 0 && (
                          <div className="text-[11px] text-muted-foreground">
                            Requires: <span className="font-medium text-foreground">{mod.dependsOn.join(', ')}</span>
                          </div>
                        )}

                        {mod.features.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {mod.features.map((f) => (
                              <Badge
                                key={f.key}
                                variant={!f.activatable ? 'secondary' : f.availabilityState === 'AVAILABLE' ? 'success' : 'outline'}
                              >
                                {f.name}
                                {!f.activatable ? ` (${f.plannedPhase || 'Later'})` : ''}
                              </Badge>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                          <div className="flex items-center gap-2 text-xs">
                            {isActive && mod.key === 'records' && (
                              <Link href="/records" className="inline-flex items-center gap-1 font-medium text-primary-ink hover:underline">
                                <span>Open {overview.terminology?.records?.plural || 'Records'}</span>
                                <ArrowRight className="h-3 w-3" />
                              </Link>
                            )}
                            {isActive && mod.key === 'inventory' && (
                              <Link href="/inventory" className="inline-flex items-center gap-1 font-medium text-primary-ink hover:underline">
                                <span>Open {overview.terminology?.items?.plural || 'Inventory'}</span>
                                <ArrowRight className="h-3 w-3" />
                              </Link>
                            )}
                          </div>

                          {canToggle ? (
                            isActive ? (
                              <Button
                                size="sm"
                                variant="outline"
                                loading={busyKey === mod.key}
                                onClick={() => void handleDeactivate(mod.key, false)}
                              >
                                Disable Module
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                loading={busyKey === mod.key}
                                onClick={() => void handleActivate(mod.key, true)}
                              >
                                Activate Module
                              </Button>
                            )
                          ) : (
                            <span className="text-[11px] font-medium text-muted-foreground">
                              {!mod.activatable ? `${mod.plannedPhase || 'Future Phase'} — Coming Later` : meta.label}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className={`${premiumCard} p-5 space-y-4`}>
                  <CardHeading
                    icon={SlidersHorizontal}
                    title="Configuration Presets"
                    hint="Preview feature impact cleanly before switching between Simple, Professional, and Enterprise profiles."
                  />
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {overview.presets.map((p) => (
                      <div key={p.key} className="rounded-xl border border-border bg-background p-4 flex flex-col justify-between gap-3">
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-semibold text-foreground">{p.name}</span>
                            <Badge variant="outline">{p.settings.uiComplexity}</Badge>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">{p.description}</p>
                        </div>
                        {canManage && (
                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              loading={busyKey === `preset-${p.key}`}
                              onClick={() => void handlePreviewPreset(p.key)}
                            >
                              Preview
                            </Button>
                            <Button
                              size="sm"
                              loading={busyKey === `preset-${p.key}`}
                              onClick={() => void handleApplyPreset(p.key)}
                            >
                              Apply
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {presetPreview && (
                    <div className="rounded-xl border border-primary/25 bg-primary/5 p-4 text-xs space-y-2">
                      <div className="font-semibold text-foreground">
                        Dry-Run Impact Preview ({presetPreview.preset?.key})
                      </div>
                      <p className="text-muted-foreground">
                        UI Complexity: <strong>{presetPreview.preset?.settings?.uiComplexity}</strong> · Enabled Features ({(presetPreview.preset?.enabledFeatures || []).length}): {(presetPreview.preset?.enabledFeatures || []).join(', ')}
                      </p>
                      <Button size="sm" onClick={() => void handleApplyPreset(presetPreview.preset?.key)}>
                        Confirm Apply {presetPreview.preset?.key}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'terminology' && (
              <form onSubmit={handleSaveTerminology} className={`${premiumCard} p-5 space-y-5`}>
                <CardHeading
                  icon={Tag}
                  title="Workspace Terminology & Complexity"
                  hint="Renames Record, Item, and Location labels dynamically across navigation, headers, and exports."
                />

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  {(['records', 'items', 'locations'] as const).map((k) => (
                    <div key={k} className="rounded-xl border border-border bg-background p-3.5 space-y-2.5">
                      <div className="text-xs font-semibold capitalize text-foreground">{k} Labels</div>
                      <Input
                        label="Singular"
                        disabled={!canManage}
                        value={terminology[k]?.singular || ''}
                        onChange={(e) =>
                          setTerminology((prev) => ({
                            ...prev,
                            [k]: { singular: e.target.value, plural: prev[k]?.plural || '' },
                          }))
                        }
                      />
                      <Input
                        label="Plural"
                        disabled={!canManage}
                        value={terminology[k]?.plural || ''}
                        onChange={(e) =>
                          setTerminology((prev) => ({
                            ...prev,
                            [k]: { singular: prev[k]?.singular || '', plural: e.target.value },
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 border-t border-border/60 pt-4">
                  <div className="space-y-1.5">
                    <label htmlFor="ui-complexity-select" className="block text-xs font-medium text-foreground">
                      UI Disclosure Mode
                    </label>
                    <select
                      id="ui-complexity-select"
                      disabled={!canManage}
                      value={uiComplexity}
                      onChange={(e) => setUiComplexity(e.target.value as any)}
                      className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
                    >
                      <option value="SIMPLE">Simple (Essential Fields)</option>
                      <option value="STANDARD">Standard Operations</option>
                      <option value="ENTERPRISE">Enterprise Governance</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2.5 rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      disabled={!canManage}
                      checked={autoGenerateCodes}
                      onChange={(e) => setAutoGenerateCodes(e.target.checked)}
                    />
                    <span>Auto-generate record &amp; item codes</span>
                  </label>

                  <label className="flex items-center gap-2.5 rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      disabled={!canManage}
                      checked={requireCategoryForItems}
                      onChange={(e) => setRequireCategoryForItems(e.target.checked)}
                    />
                    <span>Require category on new items</span>
                  </label>
                </div>

                {canManage && (
                  <Button type="submit" size="sm" loading={busyKey === 'terminology'}>
                    Save Terminology &amp; Preferences
                  </Button>
                )}
              </form>
            )}

            {tab === 'quotas' && (
              <div className={`${premiumCard} p-5 space-y-4`}>
                <CardHeading
                  icon={ShieldCheck}
                  title="Entitlement Quotas & Downgrade Protection"
                  hint="Existing data remains readable and intact even if your subscription plan limit decreases."
                />
                {Object.keys(overview.quotas || {}).length === 0 ? (
                  <EmptyState icon={ShieldCheck} title="No quota limits configured" description="Plan limits will appear here once active." />
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {Object.entries(overview.quotas).map(([key, q]) => {
                      const ratio = q.limit && q.limit > 0 ? Math.min(1, q.used / q.limit) : 0;
                      return (
                        <div key={key} className="rounded-xl border border-border bg-background p-4 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-foreground">{key.replace(/_/g, ' ')}</span>
                            <span className="tabular-nums text-muted-foreground">
                              {q.used} / {q.limit === null ? 'Unlimited' : q.limit}
                            </span>
                          </div>
                          {q.limit !== null && (
                            <ProgressTrack value={ratio} tone={ratio >= 0.9 ? 'danger' : ratio >= 0.75 ? 'warning' : 'primary'} label={key} />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        <Dialog
          open={wizardOpen}
          onClose={() => setWizardOpen(false)}
          title="Universal Records & Inventory Setup Wizard"
          description="8-step resumable workspace activation and master data initializer"
          className="max-w-4xl"
        >
          {overview && (
            <ResourceOnboardingWizard
              workspaceId={activeWorkspaceId || ''}
              isPersonalWorkspace={isPersonal}
              overview={overview}
              onClose={() => setWizardOpen(false)}
              onCompleted={async () => {
                setWizardOpen(false);
                await Promise.all([loadOverview(), refreshContext()]);
                setStatusMsg({ type: 'success', text: 'Setup completed! Selected modules and navigation labels are now live.' });
              }}
            />
          )}
        </Dialog>
      </PremiumPage>
  );
}
