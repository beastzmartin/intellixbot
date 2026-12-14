'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Save, UserCheck } from 'lucide-react';
import { myWorkplaceApi, type MyWorkplaceConfigResponse } from '@/lib/api/my-workplace.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

export function MyWorkplaceAdminConfigCard({ workspaceId }: { workspaceId: string }) {
  const { refreshContext } = useWorkspace();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<MyWorkplaceConfigResponse | null>(null);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await myWorkplaceApi.getConfig(workspaceId);
      setData(res);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    if (!data) return;
    setSaving(true);
    setStatus(null);
    try {
      await myWorkplaceApi.updateConfig(workspaceId, data.config);
      await refreshContext();
      setStatus({ type: 'success', text: 'My Workplace self-service configuration saved.' });
    } catch (e: any) {
      setStatus({ type: 'error', text: e?.message || 'Unable to save My Workplace configuration.' });
    } finally {
      setSaving(false);
    }
  };

  if (loading || !data) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <UserCheck className="h-4 w-4 text-primary" />
          My Workplace Employee Self-Service
        </CardTitle>
        <CardDescription>
          Enable or restrict personal employee self-service sections in this workspace independently of administrative HRMS access. Member permissions and plan entitlements still govern access.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {status && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs font-medium ${
              status.type === 'success'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-600'
            }`}
          >
            {status.text}
          </div>
        )}

        <div className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-semibold text-foreground">Enable My Workplace Experience</div>
            <div className="text-[11px] text-muted-foreground">
              Master toggle for workspace employees accessing `/my-workplace`.
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Enable My Workplace Experience"
            checked={data.config.enabled}
            onChange={(e) =>
              setData((prev) =>
                prev ? { ...prev, config: { ...prev.config, enabled: e.target.checked } } : prev,
              )
            }
          />
        </div>

        <div className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-semibold text-foreground">Allow Direct Personal Profile Edits</div>
            <div className="text-[11px] text-muted-foreground">
              Permits employees holding `workplace.profile.edit` to update non-confidential phone, email, address, and emergency contacts directly.
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Allow Direct Personal Profile Edits"
            checked={data.config.allowProfileSelfEdit}
            onChange={(e) =>
              setData((prev) =>
                prev ? { ...prev, config: { ...prev.config, allowProfileSelfEdit: e.target.checked } } : prev,
              )
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {data.featureDefinitions.map((f) => {
            const active = Boolean(data.config.features[f.key]);
            return (
              <label
                key={f.key}
                className={`flex items-start justify-between gap-3 rounded-xl border p-3 cursor-pointer ${
                  active ? 'border-primary/40 bg-primary/5' : 'border-border bg-background opacity-75'
                }`}
              >
                <div>
                  <div className="text-xs font-semibold text-foreground">{f.label}</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{f.description}</div>
                </div>
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) =>
                    setData((prev) =>
                      prev
                        ? {
                            ...prev,
                            config: {
                              ...prev.config,
                              features: { ...prev.config.features, [f.key]: e.target.checked },
                            },
                          }
                        : prev,
                    )
                  }
                />
              </label>
            );
          })}
        </div>

        <Button type="button" size="sm" loading={saving} onClick={() => void handleSave()}>
          <Save className="mr-1.5 h-3.5 w-3.5" />
          Save Self-Service Configuration
        </Button>
      </CardContent>
    </Card>
  );
}
