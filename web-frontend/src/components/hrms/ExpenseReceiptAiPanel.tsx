'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Sparkles, Upload } from 'lucide-react';
import { AiError, AiLoading, AiMetaLine, AiNotice } from '@/components/ai/AiParts';
import { StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import {
  hrmsPayrollApi,
  validateReceiptImageForAi,
  type ExpenseAiExtractResult,
} from '@/lib/api/hrms-payroll.api';
import { formatWorkspaceAiError } from '@/lib/api/ai-workspace.api';
import { cn } from '@/lib/utils';

export interface ExpenseReceiptAiPanelProps {
  workspaceId: string;
  receiptFile: File | null;
  onSelectReceiptFile: (file: File | null) => void;
  onApplyDraft: (draft: {
    title?: string;
    expenseDate?: string;
    amount?: string;
    categoryId?: string;
    currency?: string;
    description?: string;
  }) => void;
  verifiedChecked: boolean;
  onVerifiedChange: (checked: boolean) => void;
  hasExtractedDraft: boolean;
  onDraftExtracted?: (result: ExpenseAiExtractResult) => void;
  inputId?: string;
  allowAttachmentNotice?: string;
}

export function ExpenseReceiptAiPanel({
  workspaceId,
  receiptFile,
  onSelectReceiptFile,
  onApplyDraft,
  verifiedChecked,
  onVerifiedChange,
  hasExtractedDraft,
  onDraftExtracted,
  inputId = 'exp-ai-receipt',
  allowAttachmentNotice,
}: ExpenseReceiptAiPanelProps) {
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExpenseAiExtractResult | null>(null);

  const handleFileChange = (file: File | null) => {
    setError(null);
    setResult(null);
    onVerifiedChange(false);
    onSelectReceiptFile(file);
  };

  const runExtract = async () => {
    if (!receiptFile || extracting) return;
    const validationErr = validateReceiptImageForAi(receiptFile);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setExtracting(true);
    setError(null);
    try {
      const res = await hrmsPayrollApi.extractExpenseReceipt(workspaceId, receiptFile);
      setResult(res);
      onDraftExtracted?.(res);
      onVerifiedChange(false);
      const lineSummary = res.extracted?.lineItems?.length
        ? res.extracted.lineItems
            .slice(0, 3)
            .map((li) => (li.amount ? `${li.description} (${li.amount})` : li.description))
            .join(', ')
        : null;
      const summaryParts = [
        res.extracted?.merchant ? `Merchant: ${res.extracted.merchant}` : null,
        lineSummary,
        res.extracted?.currency ? `Receipt currency: ${res.extracted.currency}` : null,
      ].filter(Boolean);
      onApplyDraft({
        title: res.draft.title || undefined,
        expenseDate: res.draft.expenseDate || undefined,
        amount: res.draft.amount !== null && res.draft.amount !== undefined ? String(res.draft.amount) : undefined,
        categoryId: res.draft.categoryId || undefined,
        currency: res.draft.currency || undefined,
        description: summaryParts.length ? summaryParts.join(' · ') : undefined,
      });
    } catch (err) {
      setError(formatWorkspaceAiError(err, 'Receipt details could not be extracted. Enter fields manually.'));
    } finally {
      setExtracting(false);
    }
  };

  const aiValidationErr = receiptFile ? validateReceiptImageForAi(receiptFile) : null;

  return (
    <div className={cn(premiumCard, 'space-y-3 border-primary/20 bg-primary/[0.025] p-3.5 text-xs')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <Sparkles className="h-3.5 w-3.5 text-primary-ink" aria-hidden />
            Receipt Upload &amp; AI Draft Extraction
            <StatusPill tone="info">Advisory</StatusPill>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {allowAttachmentNotice || 'Attach a receipt image (JPEG, PNG, WebP) to extract editable fields, or attach a PDF without AI extraction.'}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={inputId}
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-3 font-medium text-foreground hover:bg-surface-hover"
        >
          <Upload className="h-3.5 w-3.5" aria-hidden />
          {receiptFile ? receiptFile.name : 'Choose receipt file'}
        </label>
        <input
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
          className="sr-only"
        />

        {receiptFile && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={extracting || Boolean(aiValidationErr)}
            loading={extracting}
            onClick={() => void runExtract()}
            title={aiValidationErr || 'Extract editable expense fields from receipt photo'}
          >
            <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Extract details with AI
          </Button>
        )}

        {receiptFile && (
          <button
            type="button"
            onClick={() => handleFileChange(null)}
            className="text-[11px] text-muted-foreground hover:text-foreground underline"
          >
            Clear file
          </button>
        )}
      </div>

      {receiptFile && aiValidationErr && (
        <p className="text-[11px] text-warning-ink">{aiValidationErr}</p>
      )}

      {extracting && <AiLoading label="Reading receipt photo and validating totals…" lines={2} />}
      {error && <AiError message={error} onRetry={receiptFile && !aiValidationErr ? () => void runExtract() : undefined} busy={extracting} />}

      {result && (
        <div className="space-y-2 border-t border-border/70 pt-2.5">
          <AiNotice tone={result.draft.needsAttention ? 'warning' : 'muted'}>
            {result.notice}
          </AiNotice>

          {result.extracted?.unreadableFields && result.extracted.unreadableFields.length > 0 && (
            <div className="rounded-lg border border-warning/30 bg-warning/10 p-2 text-warning-ink">
              <p className="font-semibold">Unreadable or uncertain fields (check manually):</p>
              <p className="mt-0.5">{result.extracted.unreadableFields.join(', ')}</p>
            </div>
          )}

          {result.checks && (result.checks.issues.length > 0 || result.checks.consistent !== null) && (
            <div className={cn(
              'rounded-lg border p-2',
              result.checks.consistent === false
                ? 'border-warning/30 bg-warning/10 text-warning-ink'
                : 'border-success/25 bg-success/10 text-success-ink',
            )}>
              <p className="flex items-center gap-1 font-semibold">
                {result.checks.consistent === false ? (
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                )}
                {result.checks.consistent === true
                  ? 'Receipt arithmetic verified'
                  : 'Receipt consistency checks require review'}
              </p>
              {result.checks.lineItemsSum && (
                <p className="mt-0.5 text-[11px]">
                  Detected line-items sum: {result.checks.lineItemsSum}
                  {result.extracted?.total ? ` · Total: ${result.extracted.total}` : ''}
                </p>
              )}
              {result.checks.issues.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {result.checks.issues.map((issue, i) => <li key={i}>{issue}</li>)}
                </ul>
              )}
            </div>
          )}

          <AiMetaLine
            meta={{
              requestId: result.meta.requestId,
              model: result.meta.model,
              cached: result.meta.cached,
              fallbackUsed: false,
              latencyMs: result.meta.latencyMs,
            }}
            note={`${result.meta.latencyMs} ms`}
          />
        </div>
      )}

      {hasExtractedDraft && (
        <label className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-xs font-medium text-foreground">
          <input
            type="checkbox"
            checked={verifiedChecked}
            onChange={(e) => onVerifiedChange(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            I have reviewed the extracted title, amount, date, and category against the receipt before submitting this claim for normal approval.
          </span>
        </label>
      )}
    </div>
  );
}
