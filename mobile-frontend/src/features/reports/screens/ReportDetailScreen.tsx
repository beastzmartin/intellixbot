import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Panel} from '../../../components/Panel';
import {formatSyncedAt} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, sizes, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {
  canShareFormat,
  fetchReportCsv,
  isNativeDocumentViewerAvailable,
  openAuthenticatedDocument,
  shareCsv,
  validateReportDownloadPath,
} from '../../../infrastructure/downloads';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  cellText,
  fetchReport,
  fetchReportAiContext,
  fetchReportData,
  fetchReportStatus,
  fetchSavedInsights,
  isActiveStatus,
  nextPollDelay,
  reportStatusLabel,
  reportStatusSemantic,
  requestDownloadLink,
  retryReport,
  summarizeReport,
  type ReportData,
  type ReportInsights,
} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'ReportDetail'>;

const REALTIME: ReadonlyArray<string> = ['notification.created'];

export function ReportDetailScreen({route}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const {reportId, workspaceId} = route.params;
  const sameScope = workspaceId === scope.workspaceId;
  const canAccess = useCapability('reports.access') === 'allowed';
  const canAiUse = useCapability('ai.use') === 'allowed';

  const report = useScopedQuery({
    scope,
    key: ['reports', 'detail', reportId],
    enabled: sameScope && canAccess,
    load: useCallback((signal: AbortSignal) => fetchReport(scope, reportId, signal), [scope, reportId]),
  });
  const status = report.data?.status ?? null;
  const {refresh} = report;

  // Poll the server's status while the job runs (bounded backoff), then reload the report once.
  const attempt = useRef(0);
  const [live, setLive] = useState<{status: string; progress: number | null} | null>(null);
  useEffect(() => {
    if (status == null || !isActiveStatus(status)) {
      attempt.current = 0;
      setLive(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();
    const tick = async (): Promise<void> => {
      const r = await fetchReportStatus(scope, reportId, controller.signal);
      if (cancelled || r == null) {
        return;
      }
      if (r.ok) {
        setLive({status: r.data.status, progress: r.data.progress ?? null});
        if (!isActiveStatus(r.data.status)) {
          invalidateScoped(['reports'], scope);
          refresh();
          return;
        }
      }
      attempt.current += 1;
      timer = setTimeout(() => void tick(), nextPollDelay(attempt.current));
    };
    timer = setTimeout(() => void tick(), nextPollDelay(0));
    return (): void => {
      cancelled = true;
      controller.abort();
      if (timer != null) {
        clearTimeout(timer);
      }
    };
  }, [status, scope, reportId, refresh]);

  // A ready/failed notification for this report ends the wait at once.
  useRealtimeEventSubscription(
    scope,
    REALTIME,
    useCallback(
      event => {
        const n = (event.data as {notification?: {resourceType?: unknown; resourceId?: unknown}} | undefined)?.notification;
        if (n?.resourceType === 'report' && n.resourceId === reportId) {
          refresh();
        }
      },
      [refresh, reportId],
    ),
  );

  if (!sameScope) {
    return <ScreenState kind="denied" message="This report belongs to another workspace." />;
  }
  if (!canAccess) {
    return <ScreenState kind="denied" message="You don’t have permission to view reports in this workspace." />;
  }
  if (report.data == null) {
    return report.status === 'loading' ? (
      <SkeletonList rows={5} leading="none" label="Loading report details" />
    ) : (
      <ScreenState kind={report.status === 'offline' ? 'offline' : report.status === 'denied' ? 'denied' : 'error'} message={report.error} onRetry={report.refresh} />
    );
  }
  const r = report.data;
  const shownStatus = live?.status ?? r.status;
  const can = (a: string): boolean => r.actions.includes(a);

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={report.refreshing} onRefresh={report.refresh} tintColor={tokens.textMuted} />}
    >
      <View style={styles.head}>
        <Text variant="headingSm">{r.name}</Text>
        <View style={styles.row}>
          <StatusTag label={reportStatusLabel(shownStatus)} semantic={reportStatusSemantic(shownStatus)} />
          <Text variant="bodySm" color="secondary">
            {r.reportTypeLabel} · {r.format}
          </Text>
        </View>
      </View>

      <Panel>
        {isActiveStatus(shownStatus) && (
          <Text variant="bodySm" color="secondary" accessibilityLiveRegion="polite">
            {shownStatus === 'QUEUED' ? 'Waiting to start…' : 'Generating…'}
            {live?.progress != null ? ` ${live.progress}%` : ''} You can leave this screen; you’ll be notified when it’s ready.
          </Text>
        )}
        {shownStatus === 'FAILED' && (
          <Text variant="bodySm" color="danger">
            {r.failureMessage ?? 'This report could not be generated.'}
          </Text>
        )}
        {shownStatus === 'EXPIRED' && (
          <Text variant="bodySm" color="warning">
            This report’s file has expired under the workspace’s retention policy. Generate it again for fresh figures.
          </Text>
        )}
        <View style={styles.bleed}>
          {r.summary.map(s => (
            <ListRow key={s.label} title={s.label} meta={s.value} />
          ))}
          {r.recordCount != null && <ListRow title="Records" meta={String(r.recordCount)} />}
          {r.completedAt != null && <ListRow title="Generated" meta={formatSyncedAt(new Date(r.completedAt).getTime())} />}
          {r.expiresAt != null && <ListRow title="Available until" meta={formatSyncedAt(new Date(r.expiresAt).getTime())} />}
        </View>
        {shownStatus === 'FAILED' && can('retry') && <RetryButton reportId={r.id} online={online} onDone={refresh} />}
      </Panel>

      {shownStatus === 'COMPLETED' && can('download') && (
        <Panel title="Download">
          <DownloadBlock reportId={r.id} format={r.format} fileName={r.fileName} online={online} />
        </Panel>
      )}

      {shownStatus === 'COMPLETED' && can('open') && <ReportTable reportId={r.id} />}

      {shownStatus === 'COMPLETED' && canAiUse && <AiSummary reportId={r.id} online={online} />}
    </ScrollView>
  );
}

function RetryButton({reportId, online, onDone}: {reportId: string; online: boolean; onDone: () => void}): React.JSX.Element {
  const scope = useScope();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <View style={styles.gap}>
      <Button
        label="Retry"
        variant="secondary"
        loading={busy}
        disabled={busy || !online}
        onPress={() => {
          setBusy(true);
          setMsg(null);
          void retryReport(scope, reportId).then(({result, stillCurrent}) => {
            if (!stillCurrent) {
              return;
            }
            setBusy(false);
            if (!result.ok) {
              setMsg(result.isNetworkError ? 'No connection.' : result.problem.detail ?? 'Retry failed.');
            }
            onDone();
          });
        }}
      />
      {msg != null && (
        <Text variant="bodySm" color="danger">
          {msg}
        </Text>
      )}
    </View>
  );
}

function DownloadBlock({reportId, format, fileName, online}: {reportId: string; format: string; fileName: string; online: boolean}): React.JSX.Element {
  const scope = useScope();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{kind: 'error' | 'info'; text: string} | null>(null);

  if (!canShareFormat(format)) {
    const nativeViewerReady = isNativeDocumentViewerAvailable();
    if (!nativeViewerReady) {
      return (
        <Text variant="bodySm" color="muted">
          {format} files can’t be saved on mobile yet (a file module is pending approval). Open the report below, or download it from the web Report Center.
        </Text>
      );
    }
    const openDoc = async (): Promise<void> => {
      setBusy(true);
      setMsg(null);
      try {
        const link = await requestDownloadLink(scope, reportId);
        if (!link.stillCurrent) {
          return;
        }
        if (!link.result.ok) {
          setMsg({
            kind: 'error',
            text: link.result.isNetworkError
              ? 'No connection.'
              : link.result.problem.detail ?? 'No download link was issued.',
          });
          return;
        }
        const path = validateReportDownloadPath(link.result.data.url, scope.workspaceId, reportId);
        if (path == null) {
          setMsg({kind: 'error', text: 'The download link was not in the expected form and was not used.'});
          return;
        }
        const mime =
          format.toUpperCase() === 'PDF'
            ? 'application/pdf'
            : format.toUpperCase() === 'XLSX'
              ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
              : 'application/octet-stream';
        const opened = await openAuthenticatedDocument({
          path,
          fileName: link.result.data.fileName || fileName,
          mimeType: mime,
        });
        if (!opened.ok) {
          setMsg({kind: 'error', text: opened.failure.message});
        }
      } finally {
        setBusy(false);
      }
    };
    return (
      <View style={styles.gap}>
        <Button
          label={`Open ${format}`}
          variant="secondary"
          loading={busy}
          disabled={busy || !online}
          onPress={() => void openDoc()}
        />
        <Text variant="caption" color="muted">
          Opens via the device’s authenticated document viewer.
        </Text>
        {msg != null && (
          <Text variant="bodySm" color={msg.kind === 'error' ? 'danger' : 'secondary'} accessibilityLiveRegion="polite">
            {msg.text}
          </Text>
        )}
      </View>
    );
  }

  const run = async (): Promise<void> => {
    setBusy(true);
    setMsg(null);
    try {
      const link = await requestDownloadLink(scope, reportId);
      if (!link.stillCurrent) {
        return;
      }
      if (!link.result.ok) {
        setMsg({kind: 'error', text: link.result.isNetworkError ? 'No connection.' : link.result.problem.detail ?? 'No download link was issued.'});
        return;
      }
      const path = validateReportDownloadPath(link.result.data.url, scope.workspaceId, reportId);
      if (path == null) {
        setMsg({kind: 'error', text: 'The download link was not in the expected form and was not used.'});
        return;
      }
      const file = await fetchReportCsv(path);
      if (!file.ok) {
        setMsg({kind: 'error', text: file.message});
        return;
      }
      await shareCsv(link.result.data.fileName || fileName, file.text);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.gap}>
      <Button label="Share CSV" variant="secondary" loading={busy} disabled={busy || !online} onPress={() => void run()} />
      <Text variant="caption" color="muted">
        Opens the share sheet with the CSV content. Nothing is stored on the device.
      </Text>
      {msg != null && (
        <Text variant="bodySm" color={msg.kind === 'error' ? 'danger' : 'secondary'} accessibilityLiveRegion="polite">
          {msg.text}
        </Text>
      )}
    </View>
  );
}

/** The stored snapshot, page by page (GET …/data). Never mixed with live data. */
function ReportTable({reportId}: {reportId: string}): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const q = useScopedQuery<ReportData>({
    scope,
    key: ['reports', 'data', reportId, page],
    enabled: expanded,
    load: useCallback((signal: AbortSignal) => fetchReportData(scope, reportId, page, signal), [scope, reportId, page]),
  });
  return (
    <View style={styles.breakdownWrap}>
      <MoreOptionsToggle
        label="More breakdown"
        summary={q.data != null ? `${q.data.meta.total} rows · Page ${q.data.meta.page} of ${q.data.meta.totalPages}` : 'Inspect itemized report table rows'}
        expanded={expanded}
        onToggle={() => setExpanded(v => !v)}
      >
        <Panel title="Report rows">
          {q.data == null ? (
            q.status === 'loading' ? (
              <SkeletonList rows={4} leading="none" label="Loading report rows" />
            ) : (
              <ScreenState kind={q.status === 'offline' ? 'offline' : q.status === 'denied' ? 'denied' : 'error'} message={q.error} onRetry={q.refresh} />
            )
          ) : q.data.rows.length === 0 ? (
            <Text variant="bodySm" color="muted">
              This report has no rows.
            </Text>
          ) : (
            <TableBody data={q.data} page={page} setPage={setPage} hairline={tokens.hairline} />
          )}
        </Panel>
      </MoreOptionsToggle>
    </View>
  );
}

function TableBody({
  data,
  page,
  setPage,
  hairline,
}: {
  data: ReportData;
  page: number;
  setPage: React.Dispatch<React.SetStateAction<number>>;
  hairline: string;
}): React.JSX.Element {
  return (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator>
            <View>
              <View style={[styles.tr, {borderBottomColor: hairline}]}>
                {data.columns.map(c => (
                  <Text key={c.key} variant="labelSm" color="secondary" style={styles.td} numberOfLines={2}>
                    {c.label}
                  </Text>
                ))}
              </View>
              {data.rows.map(row => (
                <View key={row.n} style={[styles.tr, {borderBottomColor: hairline}]}>
                  {data.columns.map((c, i) => (
                    <Text key={c.key} variant="bodySm" style={[styles.td, styles.cell]} numberOfLines={3}>
                      {cellText(row.cells[i])}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
          <View style={styles.pager}>
            <Button label="Previous" variant="ghost" size="sm" disabled={page <= 1} onPress={() => setPage(p => Math.max(1, p - 1))} />
            <Text variant="caption" color="muted">
              Page {data.meta.page} of {data.meta.totalPages} · {data.meta.total} rows
            </Text>
            <Button label="Next" variant="ghost" size="sm" disabled={page >= data.meta.totalPages} onPress={() => setPage(p => p + 1)} />
          </View>
        </>
  );
}

/** "Summarize with AI": the server's quick insights from the report's stored statistics. */
function AiSummary({reportId, online}: {reportId: string; online: boolean}): React.JSX.Element | null {
  const scope = useScope();
  const ctx = useScopedQuery({
    scope,
    key: ['reports', 'ai-context'],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchReportAiContext(scope, signal), [scope]),
  });
  const saved = useScopedQuery({
    scope,
    key: ['reports', 'ai-insights', reportId],
    enabled: ctx.data?.features.summary?.available === true,
    load: useCallback((signal: AbortSignal) => fetchSavedInsights(scope, reportId, signal), [scope, reportId]),
  });
  const [fresh, setFresh] = useState<ReportInsights | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  if (ctx.data == null) {
    return null;
  }
  const feature = ctx.data.features.summary;
  if (feature == null) {
    return null;
  }
  const insights = fresh?.insights ?? saved.data?.insights ?? null;

  const run = async (): Promise<void> => {
    setBusy(true);
    setMsg(null);
    const {result, stillCurrent} = await summarizeReport(scope, reportId, insights != null);
    if (!stillCurrent) {
      return;
    }
    setBusy(false);
    if (result.ok) {
      setFresh(result.data);
    } else {
      setMsg(result.isNetworkError ? 'No connection. AI summaries need a connection.' : result.problem.detail ?? 'The summary could not be written.');
    }
  };

  return (
    <Panel title="AI summary">
      {!feature.available ? (
        <Text variant="bodySm" color="muted">
          {feature.reason ?? 'AI summaries aren’t available here.'}
        </Text>
      ) : (
        <>
          {insights?.analysis != null ? (
            <View style={styles.gap}>
              <Text variant="labelMd">{insights.analysis.headline}</Text>
              <Text variant="bodySm">{insights.analysis.executiveSummary}</Text>
              {insights.analysis.recommendations.slice(0, 3).map(rec => (
                <Text key={rec.title} variant="bodySm" color="secondary">
                  • {rec.title}: {rec.detail}
                </Text>
              ))}
              {insights.limitedData === true && (
                <Text variant="caption" color="muted">
                  Based on limited data.
                </Text>
              )}
              <Text variant="caption" color="muted">
                Written by AI from this report’s figures. Check important numbers in the report itself.
              </Text>
            </View>
          ) : insights != null ? (
            <Text variant="bodySm" color="muted">
              {insights.message ?? 'There isn’t enough data in this report for a summary.'}
            </Text>
          ) : null}
          <Button
            label={insights != null ? 'Summarize again' : 'Summarize with AI'}
            variant="secondary"
            loading={busy}
            disabled={busy || !online}
            onPress={() => void run()}
          />
          {msg != null && (
            <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
              {msg}
            </Text>
          )}
        </>
      )}
    </Panel>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  head: {paddingHorizontal: spacing.base, paddingTop: spacing.base, gap: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  bleed: {marginHorizontal: -spacing.base},
  breakdownWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
  gap: {gap: spacing.sm},
  tr: {flexDirection: 'row', borderBottomWidth: hairlineWidth, paddingVertical: spacing.sm},
  td: {width: 140, paddingRight: spacing.sm},
  cell: {fontFamily: fontFamilies.sansRegular, fontVariant: ['tabular-nums']},
  pager: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
});
