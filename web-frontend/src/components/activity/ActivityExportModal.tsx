'use client';

import React, { useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileCode,
  CheckCircle2,
  AlertCircle,
  X,
  Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { activityApi, ActivityQuery } from '@/lib/api/activity.api';

interface ActivityExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  query: ActivityQuery;
  matchingCount: number;
}

export function ActivityExportModal({
  isOpen,
  onClose,
  workspaceId,
  query,
  matchingCount,
}: ActivityExportModalProps) {
  const [format, setFormat] = useState<'csv' | 'json'>('csv');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleExport = async () => {
    try {
      setLoading(true);
      setError(null);

      const { blob, filename } = await activityApi.exportActivity(workspaceId, {
        ...query,
        format,
      });

      // Trigger browser download
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);

      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to export activity history. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 select-none animate-in fade-in duration-200">
      <div
        className="w-full max-w-md bg-surface border border-border rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="h-16 px-6 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Download className="w-5 h-5 text-primary" />
            <h3 className="text-sm font-bold text-foreground">Export Activity History</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          <div className="p-3 rounded-xl border border-border/80 bg-muted/20">
            <p className="text-xs text-muted-foreground">
              Exporting activity based on current filters:{' '}
              <span className="font-bold text-foreground">{matchingCount} record{matchingCount !== 1 ? 's' : ''}</span>.
            </p>
          </div>

          {/* Format Selection */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-foreground">Choose Export Format</label>
            <div className="grid grid-cols-2 gap-3">
              {/* CSV Option */}
              <button
                type="button"
                onClick={() => setFormat('csv')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  format === 'csv'
                    ? 'border-primary bg-primary/5 text-primary ring-1 ring-primary'
                    : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                }`}
              >
                <div className="flex items-center gap-2 mb-1.5">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  <span className="font-bold text-xs text-foreground">CSV Spreadsheet</span>
                </div>
                <p className="text-[11px] text-muted-foreground leading-snug">
                  Compatible with Microsoft Excel, Google Sheets, and Numbers.
                </p>
              </button>

              {/* JSON Option */}
              <button
                type="button"
                onClick={() => setFormat('json')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  format === 'json'
                    ? 'border-primary bg-primary/5 text-primary ring-1 ring-primary'
                    : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                }`}
              >
                <div className="flex items-center gap-2 mb-1.5">
                  <FileCode className="w-4 h-4 text-sky-600" />
                  <span className="font-bold text-xs text-foreground">JSON Payload</span>
                </div>
                <p className="text-[11px] text-muted-foreground leading-snug">
                  Complete structured event data for audits, API integrations, and archival.
                </p>
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-border bg-surface flex items-center justify-end gap-2.5">
          <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleExport}
            loading={loading}
            className="gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download {format.toUpperCase()}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
