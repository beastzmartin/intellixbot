'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Activity,
  Search,
  Filter,
  RefreshCw,
  Download,
  Calendar,
  Layers,
  ArrowUp,
  SlidersHorizontal,
  RotateCcw,
  Plus,
  Radio,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/Skeleton';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import {
  activityApi,
  ActivityFeedItem,
  ActivityCategory,
  ActivityQuery,
} from '@/lib/api/activity.api';
import { ActivityTimelineItem } from '@/components/activity/ActivityTimelineItem';
import { ActivityDetailDrawer } from '@/components/activity/ActivityDetailDrawer';
import { ActivityFilterDrawer } from '@/components/activity/ActivityFilterDrawer';
import { ActivityExportModal } from '@/components/activity/ActivityExportModal';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { cn } from '@/lib/utils';

export default function ActivityFeedPage() {
  const { activeWorkspaceId, hasPermission, hasResolvedContext } = useWorkspace();
  const canExport = hasResolvedContext && hasPermission('audit.export');

  // Feed State
  const [activities, setActivities] = useState<ActivityFeedItem[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({});
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);

  // Filter State
  const [activeTab, setActiveTab] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [datePreset, setDatePreset] = useState<string>('all');
  const [query, setQuery] = useState<ActivityQuery>({});

  // Real-time & Live updates toggle
  const [liveUpdatesEnabled, setLiveUpdatesEnabled] = useState<boolean>(true);
  const [incomingQueue, setIncomingQueue] = useState<ActivityFeedItem[]>([]);

  // Drawer & Modal States
  const [selectedActivity, setSelectedActivity] = useState<ActivityFeedItem | null>(null);
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState<boolean>(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const effectiveWorkspaceId = activeWorkspaceId || '';

  // Construct combined query
  const combinedQuery = useMemo<ActivityQuery>(() => {
    return {
      ...query,
      quickTab: activeTab !== 'ALL' ? activeTab : undefined,
      search: searchQuery.trim() || undefined,
      datePreset: datePreset !== 'all' ? datePreset : undefined,
    };
  }, [query, activeTab, searchQuery, datePreset]);

  // Load Feed Data
  const loadFeed = useCallback(
    async (isInitial = false) => {
      if (!effectiveWorkspaceId) return;
      try {
        if (isInitial) setIsLoading(true);
        else setIsRefreshing(true);

        const res = await activityApi.getActivityFeed(effectiveWorkspaceId, {
          ...combinedQuery,
          limit: 30,
          offset: 0,
        });

        setActivities(res.items);
        setTotalCount(res.total);
        setHasMore(res.hasMore);
        setCategoryCounts(res.categoryCounts);
      } catch (err) {
        console.warn('Failed to fetch activity feed:', err);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [effectiveWorkspaceId, combinedQuery]
  );

  // Load more pagination
  const handleLoadMore = async () => {
    if (isLoadingMore || !hasMore) return;
    try {
      setIsLoadingMore(true);
      const res = await activityApi.getActivityFeed(effectiveWorkspaceId, {
        ...combinedQuery,
        limit: 30,
        offset: activities.length,
      });

      setActivities((prev) => [...prev, ...res.items]);
      setHasMore(res.hasMore);
    } catch (err) {
      console.warn('Failed to load more activities:', err);
    } finally {
      setIsLoadingMore(false);
    }
  };

  useEffect(() => {
    loadFeed(true);
  }, [loadFeed]);

  // Real-time WebSocket event handler
  const handleRealtimeActivity = useCallback(
    (eventPayload: any) => {
      if (!liveUpdatesEnabled) return;

      const newActivity: ActivityFeedItem = eventPayload.data || eventPayload;
      if (!newActivity || !newActivity.id) return;

      // Check if user is scrolled or looking at something else
      const isAtTop = window.scrollY < 120;
      if (isAtTop && activeTab === 'ALL' && !searchQuery.trim()) {
        // Prepend directly
        setActivities((prev) => {
          if (prev.some((a) => a.id === newActivity.id)) return prev;
          return [newActivity, ...prev];
        });
        setTotalCount((c) => c + 1);
        setCategoryCounts((counts) => ({
          ...counts,
          ALL: (counts.ALL || 0) + 1,
          [newActivity.category]: (counts[newActivity.category] || 0) + 1,
        }));
      } else {
        // Enqueue to show "X new activities" floating pill
        setIncomingQueue((prev) => {
          if (prev.some((a) => a.id === newActivity.id)) return prev;
          return [newActivity, ...prev];
        });
      }
    },
    [liveUpdatesEnabled, activeTab, searchQuery]
  );

  // Listen to workspace real-time room
  const { status: socketStatus } = useRealtimeChannel(
    `workspace:${effectiveWorkspaceId}`,
    {
      'activity.created': handleRealtimeActivity,
      'workspace.activity': handleRealtimeActivity,
      'task.activity': handleRealtimeActivity,
      'project.activity': handleRealtimeActivity,
    }
  );

  const applyIncomingQueue = () => {
    setActivities((prev) => [...incomingQueue, ...prev]);
    setTotalCount((c) => c + incomingQueue.length);
    setIncomingQueue([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Quick Tab definitions with live counts
  const quickTabs = [
    { key: 'ALL', label: 'All', count: categoryCounts.ALL || totalCount },
    { key: 'CREATED', label: 'Created', count: categoryCounts.CREATED || 0 },
    { key: 'STATUS', label: 'Status', count: categoryCounts.STATUS || 0 },
    { key: 'COMMENTS', label: 'Comments', count: categoryCounts.COMMENTS || 0 },
    { key: 'COMPLETED', label: 'Completed', count: categoryCounts.COMPLETED || 0 },
    { key: 'ASSIGNED', label: 'Assigned', count: categoryCounts.ASSIGNED || 0 },
    { key: 'PRIORITY', label: 'Priority', count: categoryCounts.PRIORITY || 0 },
    { key: 'AUTOMATIONS', label: 'Automations', count: categoryCounts.AUTOMATIONS || 0 },
  ];

  // Quick Date Range options
  const dateRanges = [
    { key: 'all', label: 'All Time' },
    { key: 'today', label: 'Today' },
    { key: 'yesterday', label: 'Yesterday' },
    { key: 'last7days', label: 'Last 7 Days' },
    { key: 'last30days', label: 'Last 30 Days' },
  ];

  // Group activities chronologically
  const groupedActivities = useMemo(() => {
    const today = new Date();
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);

    const groups: { [key: string]: ActivityFeedItem[] } = {
      Today: [],
      Yesterday: [],
      Earlier: [],
    };

    activities.forEach((act) => {
      const actDate = new Date(act.createdAt);
      if (actDate >= startOfToday) {
        groups.Today.push(act);
      } else if (actDate >= startOfYesterday) {
        groups.Yesterday.push(act);
      } else {
        groups.Earlier.push(act);
      }
    });

    return groups;
  }, [activities]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (query.category && query.category !== 'ALL') count++;
    if (query.actorId) count++;
    if (query.projectId) count++;
    if (query.taskId) count++;
    if (query.departmentId) count++;
    if (query.clientId) count++;
    if (query.source) count++;
    if (query.priority) count++;
    if (query.dateFrom || query.dateTo) count++;
    return count;
  }, [query]);

  const handleResetFilters = () => {
    setSearchQuery('');
    setActiveTab('ALL');
    setDatePreset('all');
    setQuery({});
  };

  return (
    <div className="min-h-screen bg-background pb-16">
      {/* Top Sticky Header */}
      <div className="sticky top-0 z-20 bg-background/95 backdrop-blur-md border-b border-border">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            {/* Title & Live Status */}
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center font-bold shadow-xs">
                  <Activity className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2.5">
                    <h1 className="text-xl font-bold tracking-tight text-foreground">
                      Activity Feed
                    </h1>
                    <Badge variant="secondary" className="font-mono text-xs px-2 py-0.5">
                      {totalCount} events
                    </Badge>

                    {/* Live WebSocket Indicator */}
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border transition-colors',
                        liveUpdatesEnabled
                          ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20'
                          : 'bg-zinc-500/10 text-zinc-500 border-zinc-500/20'
                      )}
                      title={
                        liveUpdatesEnabled
                          ? 'Live streaming active via WebSockets'
                          : 'Live updates paused'
                      }
                    >
                      <span
                        className={cn(
                          'w-1.5 h-1.5 rounded-full',
                          liveUpdatesEnabled ? 'bg-emerald-500 animate-pulse' : 'bg-zinc-400'
                        )}
                      />
                      {liveUpdatesEnabled ? 'Live' : 'Paused'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Real-time view of everything happening across your tasks, projects and teams.
                  </p>
                </div>
              </div>
            </div>

            {/* Action Buttons Header */}
            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
              {/* Live Streaming Toggle */}
              <Button
                variant={liveUpdatesEnabled ? 'outline' : 'secondary'}
                size="sm"
                onClick={() => setLiveUpdatesEnabled(!liveUpdatesEnabled)}
                className="text-xs gap-1.5 h-9"
                title="Toggle live WebSocket streaming"
              >
                {liveUpdatesEnabled ? (
                  <Wifi className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5 text-muted-foreground" />
                )}
                <span className="hidden md:inline">
                  {liveUpdatesEnabled ? 'Live Streaming' : 'Streaming Paused'}
                </span>
              </Button>

              {/* Refresh Button */}
              <Button
                variant="outline"
                size="sm"
                onClick={() => loadFeed(false)}
                disabled={isRefreshing}
                className="text-xs gap-1.5 h-9"
              >
                <RefreshCw className={cn('w-3.5 h-3.5', isRefreshing && 'animate-spin')} />
                <span className="hidden sm:inline">Refresh</span>
              </Button>

              {/* Advanced Filters Button */}
              <Button
                variant={activeFilterCount > 0 ? 'primary' : 'outline'}
                size="sm"
                onClick={() => setIsFilterDrawerOpen(true)}
                className="text-xs gap-1.5 h-9"
              >
                <Filter className="w-3.5 h-3.5" />
                <span>Filters</span>
                {activeFilterCount > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-background text-foreground font-bold">
                    {activeFilterCount}
                  </span>
                )}
              </Button>

              {/* Export Modal Trigger. Reading the feed does not include downloading it. */}
              {canExport && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsExportModalOpen(true)}
                  className="text-xs gap-1.5 h-9"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Export</span>
                </Button>
              )}
            </div>
          </div>

          {/* Quick Filters & Search Strip */}
          <div className="mt-4 pt-3 border-t border-border/60 flex flex-col sm:flex-row items-center gap-3">
            {/* Search Input */}
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search activity by title, actor, task..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-surface/80 border border-border rounded-xl pl-9 pr-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground outline-hidden focus:border-primary focus:bg-surface transition-all"
              />
            </div>

            {/* Date Range Quick Selector */}
            <div className="flex items-center gap-1 overflow-x-auto w-full sm:w-auto pb-1 sm:pb-0 scrollbar-none">
              <Calendar className="w-3.5 h-3.5 text-muted-foreground shrink-0 mr-1" />
              {dateRanges.map((dr) => (
                <button
                  key={dr.key}
                  type="button"
                  onClick={() => setDatePreset(dr.key)}
                  className={cn(
                    'px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer',
                    datePreset === dr.key
                      ? 'bg-primary text-primary-foreground font-semibold shadow-2xs'
                      : 'bg-surface hover:bg-muted text-muted-foreground hover:text-foreground'
                  )}
                >
                  {dr.label}
                </button>
              ))}
            </div>
          </div>

          {/* Horizontal Quick Category Filter Tabs */}
          <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {quickTabs.map((tab) => {
              const isActive = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border whitespace-nowrap transition-all duration-150 cursor-pointer select-none',
                    isActive
                      ? 'bg-foreground text-background border-foreground font-semibold shadow-xs'
                      : 'bg-surface hover:bg-muted/80 border-border text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span>{tab.label}</span>
                  <span
                    className={cn(
                      'px-1.5 py-0.2 rounded-full text-[10px] font-mono',
                      isActive
                        ? 'bg-background/20 text-background font-bold'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Container */}
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-6">
        {/* Floating "New Activities Available" Pill */}
        {incomingQueue.length > 0 && (
          <div className="sticky top-36 z-30 flex justify-center mb-4 animate-in slide-in-from-top-2 duration-200">
            <button
              type="button"
              onClick={applyIncomingQueue}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary text-primary-foreground text-xs font-bold shadow-lg hover:bg-primary-hover hover:scale-105 transition-all cursor-pointer ring-4 ring-primary/20"
            >
              <ArrowUp className="w-3.5 h-3.5 animate-bounce" />
              <span>
                {incomingQueue.length} new {incomingQueue.length === 1 ? 'activity' : 'activities'}{' '}
                available
              </span>
            </button>
          </div>
        )}

        {/* Loading State */}
        {isLoading ? (
          <div className="space-y-4">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="p-4 rounded-2xl border border-border bg-surface flex items-start gap-4"
              >
                <Skeleton className="w-10 h-10 rounded-xl shrink-0" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="w-48 h-4 rounded" />
                  <Skeleton className="w-full h-3 rounded" />
                  <div className="flex gap-2 pt-1">
                    <Skeleton className="w-20 h-5 rounded" />
                    <Skeleton className="w-24 h-5 rounded" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : activities.length === 0 ? (
          /* Empty State */
          <div className="py-16 text-center border border-dashed border-border rounded-2xl bg-surface/30 p-8 select-none">
            <div className="w-14 h-14 rounded-2xl bg-muted/60 text-muted-foreground flex items-center justify-center mx-auto mb-4">
              <Activity className="w-7 h-7" />
            </div>
            <h3 className="text-base font-bold text-foreground">No activities found</h3>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto mt-1 mb-5">
              We couldn't find any activities matching your active filters. Try adjusting your
              search query, category tab, or date range.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={handleResetFilters}
              className="gap-1.5 text-xs mx-auto"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset All Filters
            </Button>
          </div>
        ) : (
          /* Chronological Timeline Groups */
          <div className="space-y-8">
            {(['Today', 'Yesterday', 'Earlier'] as const).map((groupTitle) => {
              const groupItems = groupedActivities[groupTitle];
              if (!groupItems || groupItems.length === 0) return null;

              return (
                <div key={groupTitle} className="space-y-3">
                  {/* Group Header Badge */}
                  <div className="flex items-center gap-3">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      {groupTitle}
                    </h2>
                    <div className="h-px flex-1 bg-border/60" />
                    <span className="text-[11px] font-mono text-muted-foreground">
                      {groupItems.length}
                    </span>
                  </div>

                  {/* Activity Items List */}
                  <div className="space-y-2.5">
                    {groupItems.map((item) => (
                      <ActivityTimelineItem
                        key={item.id}
                        activity={item}
                        onSelect={setSelectedActivity}
                        onOpenTask={setSelectedTaskId}
                      />
                    ))}
                  </div>
                </div>
              );
            })}

            {/* Pagination / Load More Button */}
            {hasMore && (
              <div className="pt-4 flex justify-center">
                <Button
                  variant="outline"
                  size="md"
                  onClick={handleLoadMore}
                  loading={isLoadingMore}
                  className="text-xs px-6 font-semibold"
                >
                  Load More Activity
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Slide-over Activity Detail Drawer */}
      <ActivityDetailDrawer
        activity={selectedActivity}
        workspaceId={effectiveWorkspaceId}
        onClose={() => setSelectedActivity(null)}
        onSelectRelated={(item) => setSelectedActivity(item)}
        onOpenTask={(taskId) => {
          setSelectedActivity(null);
          setSelectedTaskId(taskId);
        }}
      />

      {/* Advanced Filter Drawer */}
      <ActivityFilterDrawer
        isOpen={isFilterDrawerOpen}
        onClose={() => setIsFilterDrawerOpen(false)}
        query={query}
        onApply={(newQuery) => setQuery(newQuery)}
        onReset={handleResetFilters}
      />

      {/* Activity Export Modal */}
      <ActivityExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        workspaceId={effectiveWorkspaceId}
        query={combinedQuery}
        matchingCount={totalCount}
      />

      {/* Task Detail Drawer when opening tasks */}
      <TaskDetailDrawer
        taskId={selectedTaskId}
        isOpen={!!selectedTaskId}
        onClose={() => setSelectedTaskId(null)}
        workspaceId={effectiveWorkspaceId}
      />
    </div>
  );
}
