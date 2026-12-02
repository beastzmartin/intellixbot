export interface PersonalAnalytics {
  totalTasks: number;
  completedCount: number;
  activeCount: number;
  overdueCount: number;
  dueTodayCount: number;
  completionRate: number;
  totalTrackedSeconds: number;
  trackedHours: number;
  priorityDistribution: Record<string, number>;
  statusCategoryBreakdown: Record<string, number>;
}

export interface OperationalInsight {
  id: string;
  type: 'DEADLINES_SOON' | 'OVERDUE_URGENT' | 'UNASSIGNED_HIGH' | 'STALE_APPROVALS';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  description: string;
  count: number;
  suggestedAction: string;
  affectedIds: string[];
}

const RANGE_PRESET_MAP: Record<string, string> = {
  today: 'TODAY',
  week: 'THIS_WEEK',
  month: 'THIS_MONTH',
  quarter: 'LAST_90_DAYS',
};

export function mapAnalyticsRangePreset(range?: string): string | undefined {
  if (!range) return undefined;
  return RANGE_PRESET_MAP[range] || range;
}

export function normalizePersonalAnalytics(raw: any): PersonalAnalytics {
  const d = raw || {};
  const trackedHours = d.trackedHours ?? d.totalTrackedHours ?? 0;
  return {
    ...d,
    trackedHours,
    totalTrackedSeconds: d.totalTrackedSeconds ?? Math.round(trackedHours * 3600),
    priorityDistribution: d.priorityDistribution ?? d.priorityBreakdown ?? {},
  };
}

export function normalizeOperationalInsights(payload: any): OperationalInsight[] {
  const list: any[] = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.insights)
      ? payload.insights
      : [];
  return list.map((item) => {
    const resources = Array.isArray(item.resources) ? item.resources : [];
    const severity: OperationalInsight['severity'] =
      item.severity ||
      (item.type === 'CRITICAL' || item.type === 'WARNING' || item.type === 'INFO' ? item.type : 'INFO');
    return {
      id: item.id,
      type: item.type,
      severity,
      title: item.title,
      description: item.description,
      count: typeof item.count === 'number' ? item.count : resources.length,
      suggestedAction: item.suggestedAction || item.recommendation || '',
      affectedIds: Array.isArray(item.affectedIds) ? item.affectedIds : resources.map((r: any) => r.id),
    };
  });
}
