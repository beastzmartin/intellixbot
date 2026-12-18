"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  Clock,
  Download,
  FileDown,
  FileJson,
  Info,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useWorkspace } from "@/lib/workspace/WorkspaceContext";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import {
  DataExport,
  dataRetentionApi,
  ExportFile,
  RetentionItem,
  RetentionOverview,
} from "@/lib/api/data-retention.api";

const CATEGORY_LABEL: Record<string, string> = {
  ATTENDANCE: "Attendance records",
  ATTENDANCE_SELFIES: "Attendance selfies",
  ATTENDANCE_SUMMARIES: "Monthly attendance totals kept",
  TASK_TRASH: "Tasks in the trash",
  TASK_ACTIVITY: "Task activity",
  COMPLETED_TASKS: "Completed tasks (archived)",
};

const STATUS_LABEL: Record<string, string> = {
  PLANNED: "Report only",
  EXPORTED: "Exported, deletion scheduled",
  EXPORT_FAILED: "Export failed — nothing deleted",
  COMPLETED: "Completed",
  SKIPPED_LEGAL_HOLD: "Skipped (legal hold)",
  NOTHING_DUE: "Nothing due",
  FAILED: "Failed",
  BUILDING: "Preparing…",
  READY: "Ready",
  EXPIRED: "Expired",
};

const INCLUDED_CSVS = [
  "attendance_records.csv",
  "attendance_monthly_totals.csv",
  "tasks.csv",
  "task_comments.csv",
  "task_attachments.csv (metadata & file names only)",
  "task_activity.csv",
  "manifest.json (checksum/count summary)",
];

const EXCLUDED_CATEGORIES = [
  "Uploaded binary attachments, attendance selfies, and proof photos",
  "HRMS employee payroll, payslips, compensation, and expense files",
  "Inventory stock ledgers, warehouses, transfers, and custom records",
  "Projects metadata, teams, security audit logs, and billing/wallet history",
];

function errorText(e: unknown): string {
  const err = e as { detail?: string; message?: string };
  return err?.detail || err?.message || "Something went wrong.";
}

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";

function itemsSummary(items: RetentionItem[]): string {
  const parts = items
    .filter((i) => (i.deleted ?? i.archived ?? i.due) > 0)
    .map((i) => {
      const n = i.deleted ?? i.archived ?? i.due;
      return `${n.toLocaleString()} ${CATEGORY_LABEL[i.category]?.toLowerCase() || i.category}`;
    });
  return parts.length ? parts.join(" · ") : "Nothing due";
}

function parseOverrideMonths(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 12 || parsed > 120) {
    throw new Error("Custom retention periods must be whole numbers between 12 and 120 months.");
  }
  return parsed;
}

export default function DataRetentionSettingsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const params = useSearchParams();
  const ws = params.get("workspace") || activeWorkspaceId;
  const [data, setData] = useState<RetentionOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openExport, setOpenExport] = useState<string | null>(params.get("export"));
  const [files, setFiles] = useState<ExportFile[] | null>(null);
  const [filesLoading, setFilesLoading] = useState(false);
  const [holdReason, setHoldReason] = useState("");

  const [attMonths, setAttMonths] = useState("");
  const [trashMonths, setTrashMonths] = useState("");
  const [actMonths, setActMonths] = useState("");

  const load = useCallback(async () => {
    if (!ws) return;
    setError(null);
    try {
      const ov = await dataRetentionApi.overview(ws);
      setData(ov);
      setAttMonths(ov.overrides?.attendanceMonths ? String(ov.overrides.attendanceMonths) : "");
      setTrashMonths(ov.overrides?.taskTrashMonths ? String(ov.overrides.taskTrashMonths) : "");
      setActMonths(ov.overrides?.activityMonths ? String(ov.overrides.activityMonths) : "");
    } catch (e) {
      setError(errorText(e));
    }
  }, [ws]);

  useEffect(() => {
    void load();
  }, [load]);

  const hasBuildingExport = Boolean(data?.exports?.some((e) => e.status === "BUILDING"));

  useEffect(() => {
    if (!ws || !hasBuildingExport) return;
    const timer = window.setInterval(() => {
      void load();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [ws, hasBuildingExport, load]);

  useEffect(() => {
    if (!ws || !openExport) {
      setFiles(null);
      return;
    }
    setFilesLoading(true);
    dataRetentionApi
      .files(ws, openExport)
      .then((r) => setFiles(r.files))
      .catch((e) => setError(errorText(e)))
      .finally(() => setFilesLoading(false));
  }, [ws, openExport]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await fn();
      setNotice(done);
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSavePeriods = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ws) return;
    setError(null);
    setNotice(null);
    try {
      const payload = {
        attendanceMonths: parseOverrideMonths(attMonths),
        taskTrashMonths: parseOverrideMonths(trashMonths),
        activityMonths: parseOverrideMonths(actMonths),
      };
      await run(
        () => dataRetentionApi.setPeriods(ws, payload),
        "Retention override periods saved.",
      );
    } catch (err) {
      setError(errorText(err));
    }
  };

  if (!ws)
    return (
      <div className="p-6 text-sm text-muted-foreground">
        Choose a workspace first.
      </div>
    );

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold text-foreground">
            <ShieldCheck
              className="h-5 w-5 text-muted-foreground"
              strokeWidth={1.5}
              aria-hidden
            />
            Data &amp; retention
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Default workspace retention keeps active data for 12 months unless extended below.
            When retention removal runs, owners and admins receive CSV exports 14 days before cleanup.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={busy}
        >
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Refresh
        </Button>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive-ink"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground"
        >
          {notice}
        </p>
      )}

      {data && (
        <>
          {data.mode === "REPORT" && (
            <p className="rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground">
              Retention is in <strong>report-only</strong> mode on this platform: the
              numbers below show what would be archived or deleted, without mutating records.
            </p>
          )}
          {data.legalHold.enabled && (
            <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                <strong>Legal hold is on</strong> since {day(data.legalHold.setAt)}. Nothing in
                this workspace is archived or deleted while it is active.
                {data.legalHold.reason ? ` Reason: ${data.legalHold.reason}` : ""}
              </span>
            </p>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Info className="h-4 w-4" aria-hidden /> Export scope vs. disaster-recovery backups
              </CardTitle>
              <CardDescription>
                On-demand workspace exports generate an <code>ATTENDANCE_AND_TASK_CORE_CSVS</code>{' '}
                archive kept for 30 days (one request per 24 hours). They are structured CSV reports,{" "}
                <strong>not full database disaster-recovery backups</strong>.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 text-xs sm:grid-cols-2">
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <p className="font-semibold text-foreground">Included in package</p>
                <ul className="mt-1.5 space-y-1 text-muted-foreground">
                  {INCLUDED_CSVS.map((item) => (
                    <li key={item}>• {item}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-lg border border-warning/30 bg-warning/5 p-3">
                <p className="flex items-center gap-1.5 font-semibold text-foreground">
                  <AlertTriangle className="h-3.5 w-3.5 text-warning-ink" aria-hidden /> Excluded / not covered
                </p>
                <ul className="mt-1.5 space-y-1 text-muted-foreground">
                  {EXCLUDED_CATEGORIES.map((item) => (
                    <li key={item}>• {item}</li>
                  ))}
                </ul>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">What is kept, and what happens after</CardTitle>
              <CardDescription>Next monthly check: {day(data.nextRunAt)}</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Data</th>
                    <th className="py-2 pr-4 font-medium">Kept in the app</th>
                    <th className="py-2 pr-4 font-medium">After that</th>
                    <th className="py-2 font-medium">Due now</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.policy.map((p) => {
                    const due = data.dueNow.find((d) => d.category === p.category);
                    return (
                      <tr key={p.category}>
                        <td className="py-2 pr-4 text-foreground">{p.label}</td>
                        <td className="py-2 pr-4 tabular-nums">
                          {p.keptMonths
                            ? `${p.keptMonths} months`
                            : p.keptDays
                              ? `${p.keptDays} days`
                              : "—"}
                        </td>
                        <td className="py-2 pr-4 text-muted-foreground">
                          {p.action}
                          {p.exportKeptMonths
                            ? ` (download kept ${p.exportKeptMonths} months)`
                            : ""}
                        </td>
                        <td className="py-2 tabular-nums">
                          {due ? due.due.toLocaleString() : "—"}
                          {due?.skipped ? (
                            <span className="block text-xs text-muted-foreground">
                              {due.skipped} kept: {due.note}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileDown className="h-4 w-4" aria-hidden /> Request core CSV export
                </CardTitle>
                <CardDescription>
                  Exports core attendance, tasks, comments, activity, and attachment metadata CSVs
                  plus <code>manifest.json</code>. E-mailed when ready; kept 30 days (once per 24 hours).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                <Button
                  size="sm"
                  disabled={busy || hasBuildingExport}
                  onClick={() =>
                    run(
                      () => dataRetentionApi.exportNow(ws),
                      "Export started. Status will refresh automatically while preparing.",
                    )
                  }
                >
                  {hasBuildingExport ? "Export preparing…" : "Start CSV export"}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Lock className="h-4 w-4" aria-hidden /> Legal hold
                </CardTitle>
                <CardDescription>
                  Pause all archiving and deletion for this workspace, for example during an
                  audit or dispute. Only the workspace owner can toggle legal hold.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {data.isOwner ? (
                  data.legalHold.enabled ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => dataRetentionApi.setLegalHold(ws, false),
                          "Legal hold removed.",
                        )
                      }
                    >
                      Remove legal hold
                    </Button>
                  ) : (
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <label className="sr-only" htmlFor="hold-reason">
                        Reason
                      </label>
                      <input
                        id="hold-reason"
                        value={holdReason}
                        onChange={(e) => setHoldReason(e.target.value)}
                        maxLength={500}
                        placeholder="Reason (optional)"
                        className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-sm"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          run(
                            () =>
                              dataRetentionApi.setLegalHold(
                                ws,
                                true,
                                holdReason.trim() || undefined,
                              ),
                            "Legal hold is on.",
                          )
                        }
                      >
                        Turn on legal hold
                      </Button>
                    </div>
                  )
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Ask the workspace owner to change legal hold.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Clock className="h-4 w-4" aria-hidden /> Extend retention periods (12–120 months)
              </CardTitle>
              <CardDescription>
                Workspace admins can extend retention longer than the 12-month platform minimum.
                Leave blank to use the platform default.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSavePeriods} className="grid gap-3 sm:grid-cols-4 sm:items-end">
                <div className="space-y-1">
                  <label htmlFor="ret-att" className="text-xs font-medium text-foreground">
                    Attendance records (months)
                  </label>
                  <Input
                    id="ret-att"
                    type="number"
                    min={12}
                    max={120}
                    placeholder="Default (12)"
                    value={attMonths}
                    onChange={(e) => setAttMonths(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="ret-trash" className="text-xs font-medium text-foreground">
                    Deleted tasks in trash (months)
                  </label>
                  <Input
                    id="ret-trash"
                    type="number"
                    min={12}
                    max={120}
                    placeholder="Default (12)"
                    value={trashMonths}
                    onChange={(e) => setTrashMonths(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="ret-act" className="text-xs font-medium text-foreground">
                    Task activity logs (months)
                  </label>
                  <Input
                    id="ret-act"
                    type="number"
                    min={12}
                    max={120}
                    placeholder="Default (12)"
                    value={actMonths}
                    onChange={(e) => setActMonths(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <div className="flex gap-2">
                  <Button type="submit" size="sm" disabled={busy}>
                    Save overrides
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Download className="h-4 w-4" aria-hidden /> Exports
              </CardTitle>
            </CardHeader>
            <CardContent>
              {data.exports.length === 0 ? (
                <p className="text-sm text-muted-foreground">No exports yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {data.exports.map((e: DataExport) => (
                    <li key={e.id} className="py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-medium text-foreground">{e.rangeLabel}</p>
                          <p className="text-xs text-muted-foreground">
                            {e.kind === "RETENTION" ? "Pre-deletion archive" : "On-demand CSV export"} ·{" "}
                            {day(e.createdAt)} · {e.fileCount} files · {bytes(e.totalBytes)} ·
                            expires {day(e.expiresAt)}
                          </p>
                          {e.error && (
                            <p role="alert" className="mt-1 text-xs text-destructive-ink">
                              Export error: {e.error}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              e.status === "READY"
                                ? "success"
                                : e.status === "FAILED"
                                  ? "destructive"
                                  : "secondary"
                            }
                          >
                            {STATUS_LABEL[e.status] || e.status}
                          </Badge>
                          {e.status === "READY" && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setOpenExport(openExport === e.id ? null : e.id)
                              }
                              aria-expanded={openExport === e.id}
                            >
                              {openExport === e.id ? "Hide files" : "Show files"}
                            </Button>
                          )}
                        </div>
                      </div>
                      {openExport === e.id && (
                        <div className="mt-2 rounded-lg border border-border p-2">
                          {filesLoading && !files ? (
                            <p className="text-xs text-muted-foreground">Loading export files…</p>
                          ) : !files || files.length === 0 ? (
                            <p className="text-xs text-muted-foreground">No downloadable files found in this package.</p>
                          ) : (
                            <ul className="space-y-1">
                              {files.map((f) => {
                                const isManifest = f.originalFileName.endsWith("manifest.json");
                                return (
                                  <li
                                    key={f.id}
                                    className="flex items-center justify-between gap-2 text-sm"
                                  >
                                    <span className="flex min-w-0 items-center gap-1.5 truncate">
                                      {isManifest && (
                                        <FileJson className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                                      )}
                                      <span className="truncate">{f.originalFileName}</span>
                                      {isManifest && (
                                        <Badge variant="secondary" className="text-[10px]">
                                          Manifest
                                        </Badge>
                                      )}
                                    </span>
                                    <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                                      {bytes(f.sizeBytes)}
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() =>
                                          dataRetentionApi
                                            .download(ws, e.id, f)
                                            .catch((err) => setError(errorText(err)))
                                        }
                                      >
                                        Download
                                      </Button>
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Archive className="h-4 w-4" aria-hidden /> Monthly runs
              </CardTitle>
            </CardHeader>
            <CardContent>
              {data.runs.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No runs yet. The first check happens on {day(data.nextRunAt)}.
                </p>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {data.runs.map((r) => (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <span className="font-medium tabular-nums">{r.cycleKey}</span>
                      <span className="flex-1 text-muted-foreground">
                        {itemsSummary(r.items)}
                        {r.error ? ` — ${r.error}` : ""}
                      </span>
                      <span className="text-xs">
                        {STATUS_LABEL[r.status] || r.status}
                        {r.status === "EXPORTED" && r.deleteAfter
                          ? ` on ${day(r.deleteAfter)}`
                          : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
