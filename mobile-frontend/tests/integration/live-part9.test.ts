/**
 * Live checks for Part 9 against a real backend (local QA instance or staging).
 *
 * Skipped unless these are set (never commit them):
 *   MOBILE_API_URL   e.g. http://localhost:4310 (scripts/qa-backend.sh: disposable test database only)
 *   MOBILE_QA_PHONE  an approved QA account's E.164 number
 *   MOBILE_QA_OTP    the QA environment's test OTP
 * Optional:
 *   MOBILE_QA_WORKSPACE_ID  a non-personal workspace the QA account owns. When absent the
 *                           test creates one ("Mobile QA Part 9") — only do that on a disposable database.
 *
 * Every response is validated with the runtime schemas the app uses, and the
 * write flows (check-in/out, leave, report generation) are exercised the way the
 * screens use them, including the server's duplicate refusals.
 */

import {randomUUID} from 'crypto';

import {z} from 'zod';

import {unwrapSuccessEnvelope} from '../../src/api/client';
import {PersonalAnalyticsSchema} from '../../src/features/analytics/api';
import {AttendanceListSchema, AttendanceRecordSchema, isAlreadyRecorded} from '../../src/features/attendance/api';
import {parseAuthOutcome} from '../../src/features/auth/outcome';
import {DashboardListSchema, DashboardSummarySchema} from '../../src/features/dashboards/api';
import {LeaveRequestSchema, isAlreadyDecided} from '../../src/features/leave/api';
import {
  ReportColumnsSchema,
  ReportDataSchema,
  ReportDetailSchema,
  ReportSettingsSchema,
  ReportStatusSchema,
  ReportTypeSchema,
  buildReportConfig,
  chooseColumns,
  exportableFormats,
} from '../../src/features/reports/api';
import {MyTasksResponseSchema} from '../../src/features/tasks/api/schemas';
import {WorkloadResponseSchema} from '../../src/features/workload/api';
import {validateReportDownloadPath} from '../../src/infrastructure/downloads/secureDownload';

const API = process.env.MOBILE_API_URL;
const PHONE = process.env.MOBILE_QA_PHONE;
const OTP = process.env.MOBILE_QA_OTP;
const enabled = API != null && PHONE != null && OTP != null;
const d = enabled ? describe : describe.skip;

let token = '';
let workspaceId = process.env.MOBILE_QA_WORKSPACE_ID ?? '';
let grants = new Set<string>();
let userId = '';

async function call(method: string, path: string, body?: unknown): Promise<{status: number; data: unknown; raw: unknown}> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
    ...(body != null ? {body: JSON.stringify(body)} : {}),
  });
  const text = await res.text();
  const raw = text ? (JSON.parse(text) as unknown) : {};
  return {status: res.status, data: unwrapSuccessEnvelope(raw), raw};
}

function message(raw: unknown): string | undefined {
  const e = (raw as {error?: {message?: unknown}}).error;
  return typeof e?.message === 'string' ? e.message : undefined;
}

function todayKey(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

d('live Part 9', () => {
  jest.setTimeout(120_000);

  beforeAll(async () => {
    const sent = await call('POST', '/auth/otp/send', {phoneNumber: PHONE});
    expect(sent.status).toBe(200);
    const challengeId = (sent.data as {challengeId: string}).challengeId;
    const verified = await call('POST', '/auth/otp/verify', {challengeId, otp: OTP, clientPlatform: 'IOS'});
    expect(verified.status).toBe(200);
    const outcome = parseAuthOutcome(verified.data);
    expect(outcome?.outcome).toBe('SESSION');
    if (outcome?.outcome === 'SESSION') {
      token = outcome.accessToken;
    }
    const ctx = (await call('GET', '/me/context')).data as {
      user: {id: string};
      workspaces: Array<{id: string; isPersonal: boolean; isOwner: boolean; status: string}>;
    };
    userId = ctx.user.id;
    if (workspaceId === '') {
      const owned = ctx.workspaces.find(w => !w.isPersonal && w.isOwner && w.status === 'ACTIVE');
      if (owned != null) {
        workspaceId = owned.id;
      } else {
        const created = await call('POST', '/workspaces', {name: 'Mobile QA Part 9'});
        expect(created.status).toBe(201);
        workspaceId = (created.data as {id: string}).id;
      }
    }
    const sw = await call('POST', '/me/context/switch-workspace', {workspaceId});
    expect(sw.status).toBe(200);
    grants = new Set((sw.data as {effectivePermissions: string[]}).effectivePermissions);
  });

  afterAll(async () => {
    if (token) {
      await call('POST', '/auth/logout');
    }
  });

  it('dashboard: personal analytics, summary, upcoming tasks and custom dashboards', async () => {
    const personal = await call('GET', `/me/analytics?workspaceId=${workspaceId}&range=TODAY`);
    expect(personal.status).toBe(200);
    expect(PersonalAnalyticsSchema.safeParse(personal.data).success).toBe(true);

    const summary = await call('GET', `/workspaces/${workspaceId}/dashboard-summary`);
    expect(summary.status).toBe(200);
    expect(DashboardSummarySchema.safeParse(summary.data).success).toBe(true);

    const upcoming = await call('GET', `/me/tasks?filter=upcoming&workspaceId=${workspaceId}`);
    expect(upcoming.status).toBe(200);
    expect(MyTasksResponseSchema.safeParse(upcoming.data).success).toBe(true);

    const dashboards = await call('GET', `/workspaces/${workspaceId}/dashboards`);
    expect(dashboards.status).toBe(200);
    expect(DashboardListSchema.safeParse(dashboards.data).success).toBe(true);
  });

  it('workload matrix matches the schema (or is refused without workload.read)', async () => {
    const r = await call('GET', `/workspaces/${workspaceId}/workload`);
    if (grants.has('workload.read')) {
      expect(r.status).toBe(200);
      expect(WorkloadResponseSchema.safeParse(r.data).success).toBe(true);
    } else {
      expect(r.status).toBe(403);
    }
  });

  it('attendance: check in once, duplicate refused, check out once, list matches', async () => {
    if (!grants.has('attendance.create') || !grants.has('attendance.view')) {
      // Module or role does not grant attendance: the app hides it, and the server must refuse it.
      const refused = await call('POST', `/workspaces/${workspaceId}/attendance/check-in`, {});
      expect(refused.status).toBe(403);
      // eslint-disable-next-line no-console
      console.warn('[live-part9] attendance write flow not exercised: workspace lacks attendance.create/view');
      return;
    }
    const first = await call('POST', `/workspaces/${workspaceId}/attendance/check-in`, {});
    if (first.status === 200) {
      expect(AttendanceRecordSchema.safeParse(first.data).success).toBe(true);
    } else {
      // Already checked in by an earlier run today: the server must say so.
      expect(first.status).toBe(400);
      expect(isAlreadyRecorded(message(first.raw))).toBe(true);
    }
    const again = await call('POST', `/workspaces/${workspaceId}/attendance/check-in`, {});
    expect(again.status).toBe(400);
    expect(isAlreadyRecorded(message(again.raw))).toBe(true);

    const out = await call('POST', `/workspaces/${workspaceId}/attendance/check-out`, {});
    expect([200, 400]).toContain(out.status);
    const outAgain = await call('POST', `/workspaces/${workspaceId}/attendance/check-out`, {});
    expect(outAgain.status).toBe(400);
    expect(isAlreadyRecorded(message(outAgain.raw))).toBe(true);

    const list = await call('GET', `/workspaces/${workspaceId}/attendance?from=${todayKey()}&to=${todayKey()}&userId=${userId}`);
    expect(list.status).toBe(200);
    const rows = AttendanceListSchema.parse(list.data);
    expect(rows.filter(r => r.userId === userId).length).toBeLessThanOrEqual(1);
  });

  it('leave: apply, overlap refused, list, decide or cancel', async () => {
    if (!grants.has('leave.create') || !grants.has('leave.view')) {
      const refused = await call('GET', `/workspaces/${workspaceId}/leave-requests`);
      expect(refused.status).toBe(403);
      // eslint-disable-next-line no-console
      console.warn('[live-part9] leave flow not exercised: workspace lacks leave.create/view');
      return;
    }
    // A date far ahead, unique per run, so reruns do not overlap.
    const day = new Date(Date.UTC(2030, 0, 1) + Math.floor(Math.random() * 3000) * 86_400_000).toISOString().slice(0, 10);
    const created = await call('POST', `/workspaces/${workspaceId}/leave-requests`, {leaveType: 'CASUAL', startDate: day, endDate: day, reason: 'Mobile QA'});
    expect(created.status).toBe(201);
    const leave = LeaveRequestSchema.parse(created.data);
    expect(leave.totalDays).toBeGreaterThan(0);

    const overlap = await call('POST', `/workspaces/${workspaceId}/leave-requests`, {leaveType: 'SICK', startDate: day, endDate: day});
    expect(overlap.status).toBe(400);

    const mine = await call('GET', `/workspaces/${workspaceId}/leave-requests?userId=${userId}`);
    expect(z.array(LeaveRequestSchema).safeParse(mine.data).success).toBe(true);

    if (grants.has('leave.approve')) {
      const ok = await call('POST', `/workspaces/${workspaceId}/leave-requests/${leave.id}/approve`, {comment: 'QA'});
      expect(ok.status).toBe(200);
      const twice = await call('POST', `/workspaces/${workspaceId}/leave-requests/${leave.id}/approve`, {});
      expect(twice.status).toBe(400);
      expect(isAlreadyDecided(message(twice.raw))).toBe(true);
    } else {
      const cancelled = await call('POST', `/workspaces/${workspaceId}/leave-requests/${leave.id}/cancel`, {});
      expect(cancelled.status).toBe(200);
    }
  });

  it('reports: types, columns, idempotent queue, poll to a final state, data and download link', async () => {
    const types = await call('GET', `/workspaces/${workspaceId}/report-builder/types`);
    if (types.status === 403) {
      return; // no reporting access in this workspace or plan
    }
    expect(types.status).toBe(200);
    const list = z.array(ReportTypeSchema).parse(types.data);
    const type = list.find(t => t.key === 'TASK') ?? list[0];
    if (type == null) {
      return;
    }
    const mode = type.modes[0]?.key ?? 'DEFAULT';
    const cols = ReportColumnsSchema.parse((await call('GET', `/workspaces/${workspaceId}/report-builder/columns?type=${type.key}&mode=${mode}`)).data);
    const settings = ReportSettingsSchema.parse((await call('GET', `/workspaces/${workspaceId}/report-builder/settings`)).data);
    const format = exportableFormats(settings.allowedFormats, grants)[0];
    if (format == null) {
      return;
    }
    const key = randomUUID();
    const body = {config: buildReportConfig({reportType: type.key, mode, period: 'THIS_MONTH', format, columns: chooseColumns(cols)}), idempotencyKey: key};
    const a = await call('POST', `/workspaces/${workspaceId}/generated-reports`, body);
    expect([200, 201]).toContain(a.status);
    const report = ReportDetailSchema.parse(a.data);
    const b = await call('POST', `/workspaces/${workspaceId}/generated-reports`, body);
    expect(ReportDetailSchema.parse(b.data).id).toBe(report.id); // same key → same report

    let status = report.status;
    for (let i = 0; i < 40 && (status === 'QUEUED' || status === 'PROCESSING'); i++) {
      await new Promise(r => setTimeout(r, 1500));
      status = ReportStatusSchema.parse((await call('GET', `/workspaces/${workspaceId}/generated-reports/${report.id}/status`)).data).status;
    }
    expect(['COMPLETED', 'FAILED']).toContain(status);
    if (status === 'COMPLETED') {
      const data = await call('GET', `/workspaces/${workspaceId}/generated-reports/${report.id}/data?page=1&pageSize=25`);
      expect(ReportDataSchema.safeParse(data.data).success).toBe(true);
      const link = await call('POST', `/workspaces/${workspaceId}/generated-reports/${report.id}/download-link`, {});
      expect(link.status).toBe(200);
      expect(validateReportDownloadPath((link.data as {url: string}).url, workspaceId, report.id)).not.toBeNull();
    }
  });
});

if (!enabled) {

  console.warn('[live-part9] skipped: set MOBILE_API_URL, MOBILE_QA_PHONE and MOBILE_QA_OTP to run.');
}
