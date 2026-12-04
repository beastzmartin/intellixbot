const mockGetToken = jest.fn<string | null, []>(() => 'access-token');
jest.mock('../../../src/session', () => ({
  refreshCoordinator: {getAccessToken: () => mockGetToken()},
  sessionManager: {subscribeToSessionChanges: jest.fn(), performProtectedRequest: jest.fn()},
}));
jest.mock('../../../src/config/api', () => {
  const actual = jest.requireActual('../../../src/config/api');
  return {...actual, getApiBase: () => 'https://api.example.test/api/v1'};
});

import {
  buildReportConfig,
  cellText,
  chooseColumns,
  exportableFormats,
  isActiveStatus,
  nextPollDelay,
  ReportCardSchema,
  ReportInsightsSchema,
} from '../../../src/features/reports/api';
import {
  canShareFormat,
  contentTypeMatches,
  fetchReportCsv,
  MAX_SHARE_BYTES,
  validateReportDownloadPath,
} from '../../../src/infrastructure/downloads/secureDownload';

const TOKEN = 'eyJyIjoiMSJ9.c2lnbmF0dXJlLXZhbHVl';

describe('report configuration', () => {
  it('builds the Report Builder config the backend parser accepts', () => {
    expect(
      buildReportConfig({reportType: 'TASK', mode: 'DEFAULT', period: 'THIS_MONTH', format: 'PDF', columns: ['title', 'status']}),
    ).toEqual({
      reportType: 'TASK',
      mode: 'DEFAULT',
      period: {preset: 'THIS_MONTH'},
      columns: [{key: 'title'}, {key: 'status'}],
      output: {format: 'PDF'},
    });
    expect(
      buildReportConfig({
        reportType: 'TASK',
        mode: 'DEFAULT',
        period: 'CUSTOM',
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        format: 'CSV',
        columns: ['title'],
      }).period,
    ).toEqual({preset: 'CUSTOM', startDate: '2026-11-01', endDate: '2026-11-30'});
  });

  it('uses the server’s recommended columns, else its default-on columns', () => {
    const columns = [
      {key: 'title', label: 'Title', defaultOn: true},
      {key: 'secret', label: 'Secret', defaultOn: false},
    ];
    expect(chooseColumns({recommended: ['title', 'gone'], columns})).toEqual(['title']);
    expect(chooseColumns({recommended: [], columns})).toEqual(['title']);
  });

  it('offers only formats that are both enabled and permitted', () => {
    expect(exportableFormats(['CSV', 'XLSX', 'PDF'], new Set(['reports.export_csv']))).toEqual(['CSV']);
    expect(exportableFormats(['PDF'], new Set(['reports.export']))).toEqual(['PDF']);
    expect(exportableFormats(['CSV'], new Set())).toEqual([]);
  });

  it('polls with bounded backoff while queued or processing', () => {
    expect(isActiveStatus('QUEUED')).toBe(true);
    expect(isActiveStatus('PROCESSING')).toBe(true);
    expect(isActiveStatus('COMPLETED')).toBe(false);
    expect(nextPollDelay(0)).toBe(2000);
    expect(nextPollDelay(50)).toBe(15000);
  });

  it('renders snapshot cells as text', () => {
    expect(cellText(null)).toBe('—');
    expect(cellText('')).toBe('—');
    expect(cellText(3)).toBe('3');
    expect(cellText(['a', 'b'])).toBe('a, b');
  });

  it('parses a report card and AI insights as the server sends them', () => {
    const card = ReportCardSchema.parse({
      id: 'r1',
      name: 'Tasks',
      fileName: 'Tasks.pdf',
      reportType: 'TASK',
      reportTypeLabel: 'Task Report',
      format: 'PDF',
      status: 'PROCESSING',
      stage: 'QUERYING',
      progress: 40,
      visibility: 'PRIVATE',
      isMine: true,
      createdBy: {id: 'u1', name: 'Ana', avatarUrl: null},
      periodLabel: 'December 2026',
      timezone: 'Asia/Kolkata',
      recordCount: null,
      fileSizeBytes: null,
      failureMessage: null,
      createdAt: '2026-12-03T10:00:00.000Z',
      completedAt: null,
      expiresAt: null,
      actions: ['favourite', 'cancel'],
    });
    expect(card.progress).toBe(40);
    const ins = ReportInsightsSchema.parse({
      insights: {
        status: 'READY',
        message: null,
        depth: 'quick',
        limitedData: false,
        generatedAt: '2026-12-03T10:00:00.000Z',
        analysis: {headline: 'H', executiveSummary: 'S', summaryUnverified: [], sections: [], recommendations: [], dataGaps: [], dropped: 0},
      },
    });
    expect(ins.insights?.analysis?.headline).toBe('H');
  });
});

describe('secure report downloads', () => {
  it('accepts only the server’s relative link for this workspace and report', () => {
    const good = `/workspaces/ws-1/generated-reports/r-1/download?token=${TOKEN}`;
    expect(validateReportDownloadPath(good, 'ws-1', 'r-1')).toBe(good);
    expect(validateReportDownloadPath(`https://evil.test${good}`, 'ws-1', 'r-1')).toBeNull();
    expect(validateReportDownloadPath(`//evil.test${good}`, 'ws-1', 'r-1')).toBeNull();
    expect(validateReportDownloadPath(good, 'ws-2', 'r-1')).toBeNull();
    expect(validateReportDownloadPath(good, 'ws-1', 'r-2')).toBeNull();
    expect(validateReportDownloadPath(`${good}&next=https://evil.test`, 'ws-1', 'r-1')).toBeNull();
    expect(validateReportDownloadPath('/workspaces/ws-1/generated-reports/r-1/../../x/download?token=' + TOKEN, 'ws-1', 'r-1')).toBeNull();
    expect(validateReportDownloadPath('/workspaces/ws-1/generated-reports/r-1/download?token=<script>', 'ws-1', 'r-1')).toBeNull();
    expect(validateReportDownloadPath(42, 'ws-1', 'r-1')).toBeNull();
  });

  it('checks content types per format', () => {
    expect(contentTypeMatches('CSV', 'text/csv; charset=utf-8')).toBe(true);
    expect(contentTypeMatches('CSV', 'text/html')).toBe(false);
    expect(contentTypeMatches('PDF', 'application/pdf')).toBe(true);
    expect(contentTypeMatches('PDF', null)).toBe(false);
    expect(canShareFormat('CSV')).toBe(true);
    expect(canShareFormat('PDF')).toBe(false);
  });

  function response(status: number, body: string, headers: Record<string, string>): Response {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {get: (k: string) => headers[k.toLowerCase()] ?? null},
      text: () => Promise.resolve(body),
    } as unknown as Response;
  }

  it('sends the bearer token only to the configured API origin', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200, 'a,b\n1,2', {'content-type': 'text/csv'}));
    const path = `/workspaces/ws-1/generated-reports/r-1/download?token=${TOKEN}`;
    const r = await fetchReportCsv(path, fetchImpl as unknown as typeof fetch);
    expect(r).toEqual({ok: true, text: 'a,b\n1,2'});
    expect(fetchImpl).toHaveBeenCalledWith(`https://api.example.test/api/v1${path}`, {
      method: 'GET',
      credentials: 'omit',
      headers: {Authorization: 'Bearer access-token', Accept: 'text/csv'},
    });
  });

  it('maps expired links, denial, wrong types, size and offline', async () => {
    const path = `/workspaces/ws-1/generated-reports/r-1/download?token=${TOKEN}`;
    const run = (res: Response | Error): Promise<unknown> =>
      fetchReportCsv(path, (res instanceof Error ? jest.fn().mockRejectedValue(res) : jest.fn().mockResolvedValue(res)) as unknown as typeof fetch);
    expect(await run(response(410, '', {}))).toMatchObject({ok: false, reason: 'expired'});
    expect(await run(response(403, '', {}))).toMatchObject({ok: false, reason: 'denied'});
    expect(await run(response(200, '<html>', {'content-type': 'text/html'}))).toMatchObject({ok: false, reason: 'wrong_type'});
    expect(await run(response(200, '', {'content-type': 'text/csv', 'content-length': String(MAX_SHARE_BYTES + 1)}))).toMatchObject({
      ok: false,
      reason: 'too_large',
    });
    expect(await run(new Error('offline'))).toMatchObject({ok: false, reason: 'offline'});
    mockGetToken.mockReturnValueOnce(null);
    expect(await run(response(200, 'x', {'content-type': 'text/csv'}))).toMatchObject({ok: false, reason: 'expired'});
  });
});
