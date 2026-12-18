'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Play,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  CardHeading,
  EmptyState,
  PageHero,
  PremiumPage,
  ProgressTrack,
  StatusPill,
  premiumCard,
} from '@/components/premium/kit';
import { triggerBrowserBlobDownload } from '@/lib/api/client';
import {
  resourcesApi,
  type ResourceBulkJob,
  type ResourceRecordType,
} from '@/lib/api/resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function ResourceBulkImportPage() {
  const { activeWorkspaceId, isModuleEnabled } = useWorkspace();
  const hasInventory = isModuleEnabled('inventory');

  const [jobType, setJobType] = useState<ResourceBulkJob['jobType']>('RECORDS_IMPORT');
  const [recordTypes, setRecordTypes] = useState<ResourceRecordType[]>([]);
  const [targetTypeId, setTargetTypeId] = useState('');
  const [jobs, setJobs] = useState<ResourceBulkJob[]>([]);
  const [activeJob, setActiveJob] = useState<ResourceBulkJob | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [duplicatePolicy, setDuplicatePolicy] = useState<'FAIL' | 'SKIP' | 'UPDATE'>('FAIL');
  const [rollbackOnFailure, setRollbackOnFailure] = useState(false);
  const [uploadPct, setUploadPct] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadContext = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      const [rts, jobList] = await Promise.all([
        resourcesApi.listRecordTypes(activeWorkspaceId).catch(() => []),
        resourcesApi.listBulkJobs(activeWorkspaceId).catch(() => []),
      ]);
      setRecordTypes(rts);
      if (rts.length > 0 && !targetTypeId) setTargetTypeId(rts[0].id);
      setJobs(jobList);
    } catch {}
  }, [activeWorkspaceId, targetTypeId]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  const handleDownloadTemplate = async (format: 'csv' | 'xlsx') => {
    if (!activeWorkspaceId) return;
    setStatusMsg(null);
    try {
      const targetKey = jobType === 'RECORDS_IMPORT' ? targetTypeId : undefined;
      const { blob, filename } = await resourcesApi.downloadBulkTemplate(
        activeWorkspaceId,
        jobType,
        format,
        targetKey,
      );
      triggerBrowserBlobDownload(blob, filename || `${jobType.toLowerCase()}-template.${format}`);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to download template.' });
    }
  };

  const handleFileUpload = async (file: File) => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setStatusMsg(null);
    setUploadPct(0);
    try {
      const targetKey = jobType === 'RECORDS_IMPORT' ? targetTypeId : undefined;
      const res = await resourcesApi.uploadBulkFile(
        activeWorkspaceId,
        file,
        jobType,
        targetKey,
        setUploadPct,
      );
      setActiveJob(res.job);
      setHeaders(res.detectedHeaders || []);
      setMapping(res.suggestedMapping || {});
      await loadContext();
      setStatusMsg({ type: 'success', text: `Uploaded "${file.name}" (${res.job.totalRows} rows parsed). Map & validate below.` });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Spreadsheet upload rejected.' });
    } finally {
      setBusy(false);
    }
  };

  const handleValidate = async () => {
    if (!activeWorkspaceId || !activeJob) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await resourcesApi.validateBulkJob(activeWorkspaceId, activeJob.id, {
        mapping,
        duplicatePolicy,
        rollbackOnFailure,
      });
      const updated = await resourcesApi.getBulkJob(activeWorkspaceId, activeJob.id);
      setActiveJob(updated);
      await loadContext();
      setStatusMsg({
        type: 'success',
        text: `Validated: ${updated.validRows} valid, ${updated.errorRows} error(s).`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Validation failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleExecute = async () => {
    if (!activeWorkspaceId || !activeJob) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const updated = await resourcesApi.executeBulkJob(activeWorkspaceId, activeJob.id, true);
      setActiveJob(updated);
      await loadContext();
      setStatusMsg({
        type: 'success',
        text: `Import finished (${updated.status}): ${updated.createdRows} created, ${updated.updatedRows} updated, ${updated.errorRows} failed.`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Execution failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async (jobId: string) => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const updated = await resourcesApi.rollbackBulkJob(activeWorkspaceId, jobId);
      setActiveJob(updated);
      await loadContext();
      setStatusMsg({ type: 'success', text: 'Imported entities rolled back cleanly.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Rollback failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <PremiumPage>
        <PageHero
          icon={FileSpreadsheet}
          tone="primary"
          crumbs={[{ label: 'Records', href: '/records' }, { label: 'Guided Bulk Import' }]}
          title="Guided CSV &amp; XLSX Import Center"
          description="Download schema templates, map columns, preview row validation errors, execute cleanly, or rollback."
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

        <div className={`${premiumCard} p-5 space-y-4`}>
          <CardHeading
            icon={Upload}
            title="1. Select Import Target &amp; Template"
            hint="Bounded ZIP/XLSX parser rejects macros, formulas, and oversized files."
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="bulk-job-type" className="block text-xs font-medium text-foreground">Import Type</label>
              <select
                id="bulk-job-type"
                value={jobType}
                onChange={(e) => setJobType(e.target.value as any)}
                className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
              >
                <option value="RECORDS_IMPORT">Records Directory</option>
                {hasInventory && <option value="INVENTORY_ITEMS_IMPORT">Inventory Items</option>}
                {hasInventory && <option value="CATEGORIES_IMPORT">Inventory Categories</option>}
                {hasInventory && <option value="LOCATIONS_IMPORT">Warehouse Locations</option>}
              </select>
            </div>

            {jobType === 'RECORDS_IMPORT' && (
              <div className="space-y-1.5">
                <label htmlFor="bulk-rt-select" className="block text-xs font-medium text-foreground">Record Type</label>
                <select
                  id="bulk-rt-select"
                  value={targetTypeId}
                  onChange={(e) => setTargetTypeId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
                >
                  {recordTypes.map((rt) => (
                    <option key={rt.id} value={rt.id}>{rt.pluralName}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => void handleDownloadTemplate('csv')}>
                <Download className="h-3.5 w-3.5" />
                <span>CSV Template</span>
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleDownloadTemplate('xlsx')}>
                <Download className="h-3.5 w-3.5" />
                <span>XLSX Template</span>
              </Button>
            </div>
          </div>

          <div className="border-t border-border/60 pt-4 space-y-2">
            <label htmlFor="bulk-file-input" className="block text-xs font-medium text-foreground">
              Upload CSV or XLSX File
            </label>
            <input
              id="bulk-file-input"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileUpload(f);
              }}
              className="block w-full text-xs text-foreground"
            />
            {uploadPct > 0 && uploadPct < 100 && <ProgressTrack value={uploadPct / 100} label="Upload progress" />}
          </div>
        </div>

        {activeJob && (
          <div className={`${premiumCard} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground">{activeJob.fileName}</h2>
                <p className="text-[11px] text-muted-foreground">
                  {activeJob.totalRows} rows · {activeJob.validRows} valid · {activeJob.errorRows} error(s)
                </p>
              </div>
              <StatusPill tone={activeJob.status === 'COMPLETED' ? 'success' : activeJob.status === 'FAILED' ? 'danger' : 'info'}>
                {activeJob.status}
              </StatusPill>
            </div>

            {headers.length > 0 && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {headers.map((h) => (
                  <div key={h} className="rounded-xl border border-border bg-background p-2.5 text-xs space-y-1">
                    <div className="font-medium text-muted-foreground">Column: {h}</div>
                    <input
                      aria-label={`Target field for column ${h}`}
                      value={mapping[h] || ''}
                      onChange={(e) => setMapping((prev) => ({ ...prev, [h]: e.target.value }))}
                      className="h-8 w-full rounded-lg border border-input-border bg-input px-2 text-xs text-foreground"
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 border-t border-border/60 pt-3 text-xs">
              <div className="flex items-center gap-2">
                <label htmlFor="dup-policy" className="font-medium text-foreground">Duplicates:</label>
                <select
                  id="dup-policy"
                  value={duplicatePolicy}
                  onChange={(e) => setDuplicatePolicy(e.target.value as any)}
                  className="h-8 rounded-lg border border-input-border bg-input px-2 text-xs text-foreground"
                >
                  <option value="FAIL">Fail Row</option>
                  <option value="SKIP">Skip Existing</option>
                  <option value="UPDATE">Update Existing</option>
                </select>
              </div>

              <label className="flex items-center gap-2 text-foreground">
                <input
                  type="checkbox"
                  checked={rollbackOnFailure}
                  onChange={(e) => setRollbackOnFailure(e.target.checked)}
                />
                <span>Rollback all rows on error</span>
              </label>

              <div className="flex items-center gap-2 ml-auto">
                <Button size="sm" variant="outline" loading={busy} onClick={() => void handleValidate()}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Validate</span>
                </Button>
                <Button
                  size="sm"
                  loading={busy}
                  disabled={activeJob.status === 'COMPLETED' || activeJob.status === 'ROLLED_BACK'}
                  onClick={() => void handleExecute()}
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Execute Import</span>
                </Button>
                {activeJob.createdRows > 0 && activeJob.status !== 'ROLLED_BACK' && (
                  <Button size="sm" variant="destructive" loading={busy} onClick={() => void handleRollback(activeJob.id)}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Rollback</span>
                  </Button>
                )}
              </div>
            </div>

            {activeJob.rowErrors && activeJob.rowErrors.length > 0 && (
              <div className="overflow-x-auto border-t border-border/60 pt-3">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th scope="col" className="py-1.5 pr-3">Row</th>
                      <th scope="col" className="py-1.5 pr-3">Field</th>
                      <th scope="col" className="py-1.5 pr-3">Code</th>
                      <th scope="col" className="py-1.5 pr-3">Message</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {activeJob.rowErrors.slice(0, 25).map((re) => (
                      <tr key={re.id}>
                        <td className="py-1.5 pr-3 tabular-nums">{re.rowNumber}</td>
                        <td className="py-1.5 pr-3 font-mono">{re.fieldKey || '—'}</td>
                        <td className="py-1.5 pr-3"><Badge variant="destructive">{re.errorCode}</Badge></td>
                        <td className="py-1.5 pr-3 text-muted-foreground">{re.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div className={`${premiumCard} p-5 space-y-3`}>
          <h2 className="text-sm font-semibold text-foreground">Recent Import Jobs</h2>
          {jobs.length === 0 ? (
            <EmptyState icon={FileSpreadsheet} title="No import jobs yet" description="Uploaded CSV/XLSX jobs appear here for auditing and rollback." />
          ) : (
            <div className="space-y-2">
              {jobs.map((j) => (
                <div key={j.id} className="rounded-xl border border-border bg-background px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-foreground">{j.fileName}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {j.jobType} · Created {j.createdRows} / Total {j.totalRows}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill tone={j.status === 'COMPLETED' ? 'success' : j.status === 'ROLLED_BACK' ? 'neutral' : 'info'}>
                      {j.status}
                    </StatusPill>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        if (!activeWorkspaceId) return;
                        const detail = await resourcesApi.getBulkJob(activeWorkspaceId, j.id);
                        setActiveJob(detail);
                      }}
                    >
                      Inspect
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </PremiumPage>
  );
}
