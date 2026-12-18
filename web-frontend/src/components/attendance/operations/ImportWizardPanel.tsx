'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload, AlertTriangle } from 'lucide-react';
import { hrApi } from '@/lib/api/hr.api';
import { isRequestAborted, triggerBrowserBlobDownload } from '@/lib/api/client';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';

export interface ImportWizardPanelProps {
  workspaceId: string;
  canEdit: boolean;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

const CANONICAL_OPTIONS = [
  'employeeCode',
  'employeeId',
  'externalBadgeId',
  'date',
  'checkInAt',
  'checkOutAt',
  'status',
  'workMode',
  'breakMinutes',
  'shiftCode',
  'notes',
] as const;

export function ImportWizardPanel({ workspaceId, canEdit, onSuccess, onError }: ImportWizardPanelProps) {
  const [fileName, setFileName] = useState('attendance-import.csv');
  const [fileType, setFileType] = useState<'CSV' | 'XLSX'>('CSV');
  const [fileBase64, setFileBase64] = useState<string>('');
  const [csvText, setCsvText] = useState<string>('');
  const [conflictStrategy, setConflictStrategy] = useState<string>('SUBMIT_CORRECTION');
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [templateName, setTemplateName] = useState('');
  const [templates, setTemplates] = useState<any[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [batches, setBatches] = useState<any[]>([]);
  const [previewResult, setPreviewResult] = useState<any>(null);
  const [allowDuplicateReimport, setAllowDuplicateReimport] = useState(false);
  const [submitForApproval, setSubmitForApproval] = useState(false);
  const [busy, setBusy] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const downloadingRef = useRef(false);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const activeWorkspaceRef = useRef(workspaceId);

  useEffect(() => {
    activeWorkspaceRef.current = workspaceId;
    downloadAbortRef.current?.abort();
    downloadAbortRef.current = null;
    downloadingRef.current = false;
    setDownloadingKey(null);
    return () => {
      downloadAbortRef.current?.abort();
      downloadAbortRef.current = null;
    };
  }, [workspaceId]);

  const refreshMeta = async () => {
    try {
      const [tpls, bList] = await Promise.all([
        hrApi.listImportTemplates(workspaceId),
        hrApi.listImportBatches(workspaceId),
      ]);
      setTemplates(Array.isArray(tpls) ? tpls : []);
      setBatches(Array.isArray(bList) ? bList : []);
    } catch {
      // ignore initial metadata load error
    }
  };

  useEffect(() => {
    refreshMeta();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const isXlsx = file.name.toLowerCase().endsWith('.xlsx');
    setFileType(isXlsx ? 'XLSX' : 'CSV');
    setPreviewResult(null);

    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const idx = result.indexOf('base64,');
        setFileBase64(idx >= 0 ? result.slice(idx + 7) : result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePreview = async () => {
    if (!fileBase64 && !csvText.trim()) {
      onError('Select a CSV/XLSX file or paste CSV rows first.');
      return;
    }
    setBusy(true);
    try {
      const res = await hrApi.previewAttendanceImport(workspaceId, {
        fileName,
        fileType,
        fileBase64: fileBase64 || undefined,
        csvContent: !fileBase64 ? csvText : undefined,
        conflictStrategy,
        columnMapping: Object.keys(columnMapping).length > 0 ? columnMapping : undefined,
        templateId: selectedTemplateId || undefined,
        submitForApproval,
      });
      setPreviewResult(res);
      if (res?.summary?.columnMapping) {
        setColumnMapping(res.summary.columnMapping);
      }
    } catch (err: any) {
      onError(err?.message || 'Import preview failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExecute = async () => {
    if (!previewResult?.batchId) {
      onError('Preview the uploaded file first.');
      return;
    }
    setBusy(true);
    try {
      const res = await hrApi.executeAttendanceImport(workspaceId, {
        batchId: previewResult.batchId,
        conflictStrategy,
        allowDuplicateReimport,
        submitForApproval,
      });
      if (res.status === 'PENDING_APPROVAL') {
        onSuccess('Import batch routed through Maker-Checker approval.');
      } else {
        onSuccess(
          `Import finished (${res.batch.status}): ${res.batch.importedRows} imported, ${res.batch.skippedRows} skipped, ${res.batch.errorRows} errors.`,
        );
      }
      setPreviewResult(null);
      await refreshMeta();
    } catch (err: any) {
      onError(err?.message || 'Import execution failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!templateName.trim()) return;
    try {
      await hrApi.upsertImportTemplate(workspaceId, {
        name: templateName.trim(),
        fileType: 'BOTH',
        columnMapping,
        conflictStrategy,
      });
      setTemplateName('');
      onSuccess('Saved import mapping template.');
      await refreshMeta();
    } catch (err: any) {
      onError(err?.message || 'Failed to save mapping template.');
    }
  };

  const runAuthenticatedDownload = async (
    key: string,
    fetcher: (signal: AbortSignal) => Promise<{ blob: Blob; filename?: string }>,
    fallbackName: string,
  ) => {
    if (downloadingRef.current) return;
    downloadingRef.current = true;
    setDownloadingKey(key);
    const requestWsId = workspaceId;
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    try {
      const { blob, filename } = await fetcher(controller.signal);
      if (controller.signal.aborted || activeWorkspaceRef.current !== requestWsId) {
        return;
      }
      triggerBrowserBlobDownload(blob, filename || fallbackName);
    } catch (err: any) {
      if (isRequestAborted(err) || controller.signal.aborted || activeWorkspaceRef.current !== requestWsId) {
        return;
      }
      onError(err?.message || 'Unable to download file.');
    } finally {
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
      }
      downloadingRef.current = false;
      setDownloadingKey(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4" />
                Guided XLSX &amp; CSV Attendance Import
              </CardTitle>
              <CardDescription>
                Download formatted Excel or CSV templates, upload files, verify column mappings, detect conflicts &amp; duplicates safely.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={downloadingKey !== null}
                onClick={() =>
                  runAuthenticatedDownload(
                    'tpl-xlsx',
                    (signal) => hrApi.downloadAttendanceImportTemplate(workspaceId, 'xlsx', { signal }),
                    'attendance-import-template.xlsx',
                  )
                }
              >
                <Download className="h-3.5 w-3.5 mr-1.5" />
                {downloadingKey === 'tpl-xlsx' ? 'Downloading...' : 'XLSX Template'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={downloadingKey !== null}
                onClick={() =>
                  runAuthenticatedDownload(
                    'tpl-csv',
                    (signal) => hrApi.downloadAttendanceImportTemplate(workspaceId, 'csv', { signal }),
                    'attendance-import-template.csv',
                  )
                }
              >
                <Download className="h-3.5 w-3.5 mr-1.5" />
                {downloadingKey === 'tpl-csv' ? 'Downloading...' : 'CSV Template'}
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label htmlFor="imp-file" className="block font-medium mb-1">Upload .XLSX or .CSV File</label>
              <input
                id="imp-file"
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={handleFileChange}
                className="block w-full text-xs file:mr-2 file:py-1.5 file:px-3 file:rounded file:border file:border-border file:bg-muted/40"
              />
            </div>
            <div>
              <label htmlFor="imp-tpl" className="block font-medium mb-1">Saved Mapping Template</label>
              <select
                id="imp-tpl"
                value={selectedTemplateId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedTemplateId(id);
                  const found = templates.find((t) => t.id === id);
                  if (found) {
                    setColumnMapping(found.columnMapping || {});
                    setConflictStrategy(found.conflictStrategy || 'SUBMIT_CORRECTION');
                  }
                }}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="">Auto-detect Headers</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name} ({t.conflictStrategy})</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="imp-strategy" className="block font-medium mb-1">Conflict Resolution Mode</label>
              <select
                id="imp-strategy"
                value={conflictStrategy}
                onChange={(e) => setConflictStrategy(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="SUBMIT_CORRECTION">Route Conflicts as Regularization Requests</option>
                <option value="CREATE_MISSING">Create Missing Days Only (Skip Existing)</option>
                <option value="SKIP">Skip Existing Conflicts</option>
                <option value="APPEND_PUNCHES">Append Raw Punch Events Only</option>
                <option value="ROUTE_REVIEW">Send Conflicts to Review Queue</option>
                <option value="REPLACE_DERIVED">Replace Derived Fields (Maker-Checker Gated)</option>
              </select>
            </div>
          </div>

          <div className="text-xs">
            <label htmlFor="imp-paste" className="block font-medium mb-1">Or Paste CSV Rows Directly</label>
            <textarea
              id="imp-paste"
              rows={3}
              placeholder="employeeCode,date,checkInAt,checkOutAt,status,notes"
              value={csvText}
              onChange={(e) => {
                setFileBase64('');
                setCsvText(e.target.value);
              }}
              className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-4 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowDuplicateReimport}
                  onChange={(e) => setAllowDuplicateReimport(e.target.checked)}
                />
                <span>Allow Repeat File Hash Re-import</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={submitForApproval}
                  onChange={(e) => setSubmitForApproval(e.target.checked)}
                />
                <span>Route Through Approval</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={handlePreview} disabled={busy}>
                <Upload className="h-4 w-4 mr-1.5" />
                {busy ? 'Inspecting...' : 'Upload & Preview'}
              </Button>
              {canEdit && previewResult?.batchId && (
                <Button type="button" onClick={handleExecute} disabled={busy}>
                  Execute Import Batch
                </Button>
              )}
            </div>
          </div>

          {busy && (
            <div role="status" aria-live="polite" className="space-y-1 text-xs text-muted-foreground">
              <progress className="w-full h-1.5 rounded overflow-hidden" />
              <span>Parsing spreadsheet, checking employee scopes and conflicts...</span>
            </div>
          )}

          {previewResult && (
            <div className="space-y-3 pt-3 border-t border-border">
              {previewResult.summary?.isDuplicateFile && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <p className="font-medium">Duplicate file detected</p>
                    <p className="text-muted-foreground">
                      This exact file checksum was previously imported in batch {previewResult.summary.previousDuplicateBatch?.id}. Enable &quot;Allow Repeat File Hash Re-import&quot; to intentionally run it again.
                    </p>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2 text-xs tabular-nums">
                  <Badge variant="outline">Rows: {previewResult.summary.totalRows}</Badge>
                  <Badge variant="outline">Valid: {previewResult.summary.validRows}</Badge>
                  <Badge variant="outline">Ready Create: {previewResult.summary.readyCreateRows}</Badge>
                  <Badge variant="outline">Conflicts: {previewResult.summary.conflictRows}</Badge>
                  <Badge variant={previewResult.summary.errorRows > 0 ? 'destructive' : 'outline'}>
                    Errors: {previewResult.summary.errorRows}
                  </Badge>
                </div>

                {canEdit && (
                  <div className="flex items-center gap-2">
                    <Input
                      placeholder="Template name..."
                      className="h-8 w-44 text-xs"
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                    />
                    <Button type="button" size="sm" variant="outline" onClick={handleSaveTemplate} disabled={!templateName.trim()}>
                      Save Mapping
                    </Button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-xs">
                {CANONICAL_OPTIONS.slice(0, 6).map((field) => (
                  <div key={field}>
                    <label className="block text-[11px] text-muted-foreground mb-0.5">{field}</label>
                    <select
                      aria-label={`Map column ${field}`}
                      value={columnMapping[field] || ''}
                      onChange={(e) => setColumnMapping((prev) => ({ ...prev, [field]: e.target.value }))}
                      className="w-full h-8 rounded border border-input bg-background px-1.5 text-xs"
                    >
                      <option value="">-- unmapped --</option>
                      {(previewResult.summary?.headers || []).map((h: string) => (
                        <option key={h} value={h}>{h}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div
                className="max-h-72 overflow-auto rounded-lg border border-border"
                style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 280px' }}
              >
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 text-left border-b border-border sticky top-0">
                    <tr>
                      <th className="py-2 px-3 font-medium">#</th>
                      <th className="py-2 px-3 font-medium">Employee</th>
                      <th className="py-2 px-3 font-medium">Date</th>
                      <th className="py-2 px-3 font-medium">Outcome</th>
                      <th className="py-2 px-3 font-medium">Errors / Warnings</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums">
                    {(previewResult.rowResults || []).map((r: any) => (
                      <tr key={r.rowNumber}>
                        <td className="py-2 px-3">{r.rowNumber}</td>
                        <td className="py-2 px-3 font-medium">{r.fullName || r.employeeCode || 'Unknown'}</td>
                        <td className="py-2 px-3">{r.dateKey || '—'}</td>
                        <td className="py-2 px-3">
                          <Badge variant={r.outcome === 'ERROR' || r.outcome === 'LOCKED_CONFLICT' ? 'destructive' : 'outline'}>
                            {r.outcome}
                          </Badge>
                        </td>
                        <td className="py-2 px-3 text-muted-foreground">
                          {[...(r.errors || []), ...(r.warnings || [])].join('; ') || 'Valid'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {batches.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Import Batch History</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead className="bg-muted/30 border-b border-border text-left">
                <tr>
                  <th className="py-2 px-3 font-medium">File</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-3 font-medium">Strategy</th>
                  <th className="py-2 px-3 font-medium">Rows</th>
                  <th className="py-2 px-3 font-medium text-right">Error Report</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {batches.slice(0, 15).map((b: any) => (
                  <tr key={b.id}>
                    <td className="py-2 px-3 font-medium">{b.fileName}</td>
                    <td className="py-2 px-3"><Badge variant="outline">{b.status}</Badge></td>
                    <td className="py-2 px-3">{b.conflictStrategy}</td>
                    <td className="py-2 px-3">
                      {b.importedRows}/{b.totalRows} imported · {b.errorRows} errors
                    </td>
                    <td className="py-2 px-3 text-right space-x-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={downloadingKey !== null}
                        onClick={() =>
                          runAuthenticatedDownload(
                            `err-csv-${b.id}`,
                            (signal) => hrApi.downloadImportBatchErrors(workspaceId, b.id, 'csv', { signal }),
                            `import-report-${b.id.slice(0, 8)}.csv`,
                          )
                        }
                      >
                        {downloadingKey === `err-csv-${b.id}` ? 'Downloading...' : 'CSV'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={downloadingKey !== null}
                        onClick={() =>
                          runAuthenticatedDownload(
                            `err-xlsx-${b.id}`,
                            (signal) => hrApi.downloadImportBatchErrors(workspaceId, b.id, 'xlsx', { signal }),
                            `import-report-${b.id.slice(0, 8)}.xlsx`,
                          )
                        }
                      >
                        {downloadingKey === `err-xlsx-${b.id}` ? 'Downloading...' : 'XLSX'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
