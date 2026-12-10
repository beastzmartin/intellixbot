"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Archive,
  Download,
  FileDown,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useWorkspace } from "@/lib/workspace/WorkspaceContext";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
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

export default function DataRetentionSettingsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const params = useSearchParams();
  const ws = params.get("workspace") || activeWorkspaceId;
  const [data, setData] = useState<RetentionOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openExport, setOpenExport] = useState<string | null>(
    params.get("export"),
  );
  const [files, setFiles] = useState<ExportFile[] | null>(null);
  const [holdReason, setHoldReason] = useState("");

  const load = useCallback(async () => {
    if (!ws) return;
    setError(null);
    try {
      setData(await dataRetentionApi.overview(ws));
    } catch (e) {
      setError(errorText(e));
    }
  }, [ws]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!ws || !openExport) {
      setFiles(null);
      return;
    }
    dataRetentionApi
      .files(ws, openExport)
      .then((r) => setFiles(r.files))
      .catch((e) => setError(errorText(e)));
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
            Detailed data is kept for 12 months. Before anything is removed,
            owners and admins get an e-mail with a download of it, and deletion
            happens 14 days later. Deleted data can only be recovered from
            platform backups.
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
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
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
              Retention is in <strong>report-only</strong> mode on this
              platform: the numbers below show what would be removed, but
              nothing is exported or deleted yet.
            </p>
          )}
          {data.legalHold.enabled && (
            <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                <strong>Legal hold is on</strong> since{" "}
                {day(data.legalHold.setAt)}. Nothing in this workspace is
                archived or deleted while it is on.
                {data.legalHold.reason
                  ? ` Reason: ${data.legalHold.reason}`
                  : ""}
              </span>
            </p>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                What is kept, and what happens after
              </CardTitle>
              <CardDescription>
                Next monthly check: {day(data.nextRunAt)}
              </CardDescription>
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
                    const due = data.dueNow.find(
                      (d) => d.category === p.category,
                    );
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
                  <FileDown className="h-4 w-4" aria-hidden /> Export everything
                  now
                </CardTitle>
                <CardDescription>
                  Tasks, comments, activity and attendance as CSV files. We
                  e-mail you when it is ready; the download is kept for 30 days.
                  Once per 24 hours.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => dataRetentionApi.exportNow(ws),
                      "Export started. We will e-mail you when it is ready.",
                    )
                  }
                >
                  Export now
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Lock className="h-4 w-4" aria-hidden /> Legal hold
                </CardTitle>
                <CardDescription>
                  Pause all archiving and deletion for this workspace, for
                  example during an audit or a dispute. Only the owner can
                  change it.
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
                    Ask the workspace owner to change this.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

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
                          <p className="text-sm font-medium text-foreground">
                            {e.rangeLabel}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {e.kind === "RETENTION"
                              ? "Before deletion"
                              : "Requested"}{" "}
                            · {day(e.createdAt)} · {e.fileCount} files ·{" "}
                            {bytes(e.totalBytes)} · available until{" "}
                            {day(e.expiresAt)}
                          </p>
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
                              {openExport === e.id
                                ? "Hide files"
                                : "Show files"}
                            </Button>
                          )}
                        </div>
                      </div>
                      {openExport === e.id && files && (
                        <ul className="mt-2 space-y-1 rounded-lg border border-border p-2">
                          {files.map((f) => (
                            <li
                              key={f.id}
                              className="flex items-center justify-between gap-2 text-sm"
                            >
                              <span className="truncate">
                                {f.originalFileName}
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
                          ))}
                        </ul>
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
                      <span className="font-medium tabular-nums">
                        {r.cycleKey}
                      </span>
                      <span className="flex-1 text-muted-foreground">
                        {itemsSummary(r.items)}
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
