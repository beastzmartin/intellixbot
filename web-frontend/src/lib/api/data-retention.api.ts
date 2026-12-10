import { apiClient, apiDownloadBlob } from "./client";

export interface RetentionPolicyRow {
  category: string;
  label: string;
  keptMonths: number | null;
  keptDays?: number;
  action: string;
  exportKeptMonths: number | null;
}

export interface RetentionItem {
  category: string;
  due: number;
  exported?: number;
  deleted?: number;
  archived?: number;
  skipped?: number;
  note?: string;
}

export interface RetentionRun {
  id: string;
  cycleKey: string;
  mode: "REPORT" | "APPLY";
  status: string;
  items: RetentionItem[];
  exportId: string | null;
  deleteAfter: string | null;
  completedAt: string | null;
  error: string | null;
  createdAt: string;
}

export interface DataExport {
  id: string;
  kind: "RETENTION" | "ON_DEMAND";
  status: "BUILDING" | "READY" | "FAILED" | "EXPIRED";
  rangeLabel: string;
  fileCount: number;
  totalBytes: number;
  expiresAt: string;
  readyAt: string | null;
  createdAt: string;
  error: string | null;
}

export interface RetentionOverview {
  mode: "REPORT" | "APPLY";
  isOwner: boolean;
  policy: RetentionPolicyRow[];
  overrides: {
    attendanceMonths: number | null;
    taskTrashMonths: number | null;
    activityMonths: number | null;
  };
  legalHold: { enabled: boolean; reason: string | null; setAt: string | null };
  nextRunAt: string;
  dueNow: RetentionItem[];
  runs: RetentionRun[];
  exports: DataExport[];
}

export interface ExportFile {
  id: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
}

const base = (ws: string) => `/workspaces/${ws}/data-retention`;

export const dataRetentionApi = {
  overview: (ws: string) =>
    apiClient.get<RetentionOverview>(base(ws)).then((r) => r.data),
  setLegalHold: (ws: string, enabled: boolean, reason?: string) =>
    apiClient
      .put<RetentionOverview["legalHold"]>(`${base(ws)}/legal-hold`, {
        enabled,
        ...(reason ? { reason } : {}),
      })
      .then((r) => r.data),
  setPeriods: (ws: string, body: Partial<RetentionOverview["overrides"]>) =>
    apiClient.put(`${base(ws)}/periods`, body).then((r) => r.data),
  exportNow: (ws: string) =>
    apiClient.post<DataExport>(`${base(ws)}/exports`, {}).then((r) => r.data),
  files: (ws: string, exportId: string) =>
    apiClient
      .get<{ export: DataExport; files: ExportFile[] }>(
        `${base(ws)}/exports/${exportId}/files`,
      )
      .then((r) => r.data),
  async download(ws: string, exportId: string, file: ExportFile) {
    const { blob } = await apiDownloadBlob(
      `${base(ws)}/exports/${exportId}/files/${file.id}/download`,
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.originalFileName.split("/").pop() || "export";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
