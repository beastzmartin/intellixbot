'use client';

import { PRIMARY_TABS, type ProjectsViewMode } from './constants';
import React from 'react';
import { Archive, ArrowDown, ArrowUp, Check, ChevronDown, Clock, Kanban, LayoutGrid, List, Search, SlidersHorizontal, Table as TableIcon, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { ProjectsHub } from './useProjectsHub';

/** Tabs, more views, search, sort, view switcher, filter drawer, active chips and result summary. */
export function ProjectsToolbar({ h }: { h: ProjectsHub }) {
  const { projects, summary, members, departments, isLoading, error, viewMode, setViewMode, quickFilter, setQuickFilter, searchQuery, setSearchQuery, filterOwner, setFilterOwner, filterDepartment, setFilterDepartment, filterMember, setFilterMember, filterPriority, setFilterPriority, filterStatus, setFilterStatus, filterVisibility, setFilterVisibility, filterProjectType, setFilterProjectType, filterProgressMin, setFilterProgressMin, filterStartFrom, setFilterStartFrom, filterDueBefore, setFilterDueBefore, sortBy, setSortBy, sortDir, setSortDir, showFiltersPanel, setShowFiltersPanel, moreViewsOpen, setMoreViewsOpen, moreViewsRef, resetAllFilters, filteredProjects, activeFilterChips, isMoreViewSelected, user } = h;
  return (
    <>
      {/* Quick Navigation Tabs + Unified Search & View Toolbar */}
      <section className="rounded-xl border border-border bg-surface">
        {/* Primary Tabs + More Views */}
        <div className="flex items-center justify-between gap-2 px-3 pt-2 border-b border-border-subtle flex-wrap">
          <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
            {PRIMARY_TABS.map((tab) => {
              const selected = quickFilter === tab.id && viewMode !== 'archived';
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setQuickFilter(tab.id);
                    if (viewMode === 'archived') setViewMode('grid');
                  }}
                  className={cn(
                    'relative px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors border-b-2 -mb-px',
                    selected
                      ? 'border-primary text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Compact More Views Dropdown */}
          <div className="relative pb-1.5" ref={moreViewsRef}>
            <button
              type="button"
              onClick={() => setMoreViewsOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={moreViewsOpen}
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                isMoreViewSelected
                  ? 'border-primary/40 bg-primary/5 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              <span>More views</span>
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {moreViewsOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1 z-40 w-48 rounded-xl border border-border bg-surface p-1 shadow-lg text-xs"
              >
                {[
                  {
                    label: 'Recently Viewed',
                    active: quickFilter === 'recent' && viewMode !== 'archived',
                    onSelect: () => {
                      setQuickFilter('recent');
                      setFilterStatus('');
                      setFilterProjectType('ALL');
                      if (viewMode === 'archived') setViewMode('grid');
                    },
                  },
                  {
                    label: 'Internal Only',
                    active: filterProjectType === 'INTERNAL' && viewMode !== 'archived',
                    onSelect: () => {
                      setQuickFilter('all');
                      setFilterProjectType('INTERNAL');
                      if (viewMode === 'archived') setViewMode('grid');
                    },
                  },
                  {
                    label: 'Overdue Projects',
                    active: filterStatus === 'OVERDUE' && viewMode !== 'archived',
                    onSelect: () => {
                      setQuickFilter('all');
                      setFilterStatus('OVERDUE');
                      if (viewMode === 'archived') setViewMode('grid');
                    },
                  },
                  {
                    label: 'Completed Projects',
                    active: filterStatus === 'COMPLETED' && viewMode !== 'archived',
                    onSelect: () => {
                      setQuickFilter('all');
                      setFilterStatus('COMPLETED');
                      if (viewMode === 'archived') setViewMode('grid');
                    },
                  },
                  {
                    label: 'Archived Projects',
                    active: viewMode === 'archived',
                    onSelect: () => setViewMode('archived'),
                  },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      opt.onSelect();
                      setMoreViewsOpen(false);
                    }}
                    className="w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground hover:bg-muted/70 transition-colors"
                  >
                    <span>{opt.label}</span>
                    {opt.active && <Check className="h-3.5 w-3.5 text-primary" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Search, View Switcher, Filter Trigger & Sorting */}
        <div className="p-3 flex flex-wrap items-center justify-between gap-2.5">
          {/* Search Input */}
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-page-search
              title="Search projects (/)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, key prefix, summary, or client..."
              className="w-full h-8 rounded-lg border border-border bg-background pl-8 pr-8 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:bg-surface"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Filters Toggle */}
            <button
              type="button"
              onClick={() => setShowFiltersPanel((v) => !v)}
              aria-expanded={showFiltersPanel}
              className={cn(
                'inline-flex items-center gap-1.5 h-8 rounded-lg border px-2.5 text-xs font-medium transition-colors',
                showFiltersPanel || activeFilterChips.length > 0
                  ? 'border-primary/40 bg-primary/5 text-primary'
                  : 'border-border bg-background text-foreground hover:bg-muted/50',
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Filters</span>
              {activeFilterChips.length > 0 && (
                <span className="rounded-full bg-primary text-primary-foreground px-1.5 py-0 text-[10px] font-mono tabular-nums">
                  {activeFilterChips.length}
                </span>
              )}
            </button>

            {/* Sorting Select + Direction */}
            <div className="inline-flex items-center rounded-lg border border-border bg-background overflow-hidden">
              <select
                aria-label="Sort projects by"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="h-8 bg-transparent pl-2.5 pr-2 text-xs text-foreground focus:outline-none"
              >
                <option value="createdAt">Created</option>
                <option value="updatedAt">Updated</option>
                <option value="name">Name</option>
                <option value="dueDate">Due date</option>
                <option value="priority">Priority</option>
                <option value="progress">Progress</option>
              </select>
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                title={`Sort order: ${sortDir === 'asc' ? 'Ascending' : 'Descending'}`}
                aria-label={`Sort ${sortDir === 'asc' ? 'ascending' : 'descending'}`}
                className="h-8 w-8 border-l border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
              >
                {sortDir === 'asc' ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />}
              </button>
            </div>

            {/* 6-Mode View Switcher */}
            <div className="inline-flex items-center rounded-lg border border-border bg-background p-0.5" role="group" aria-label="View layout">
              {(
                [
                  { id: 'grid', label: 'Grid', Icon: LayoutGrid },
                  { id: 'list', label: 'List', Icon: List },
                  { id: 'table', label: 'Table', Icon: TableIcon },
                  { id: 'kanban', label: 'Kanban', Icon: Kanban },
                  { id: 'timeline', label: 'Timeline', Icon: Clock },
                  { id: 'archived', label: 'Archived', Icon: Archive },
                ] as Array<{ id: ProjectsViewMode; label: string; Icon: React.ComponentType<{ className?: string }> }>
              ).map((v) => {
                const Icon = v.Icon;
                const active = viewMode === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setViewMode(v.id)}
                    title={`${v.label} view`}
                    aria-pressed={active}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors',
                      active
                        ? 'bg-surface text-foreground shadow-xs border border-border/80'
                        : 'text-muted-foreground hover:text-foreground border border-transparent',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span className="hidden xl:inline">{v.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Collapsible Advanced Filters Drawer */}
        {showFiltersPanel && (
          <div className="border-t border-border-subtle bg-background/50 px-3 py-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <select
              aria-label="Filter by status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All statuses</option>
              <option value="ACTIVE_GROUP">All active</option>
              <option value="PLANNING">Planning</option>
              <option value="IN_PROGRESS">In progress</option>
              <option value="ON_HOLD">On hold</option>
              <option value="UNDER_REVIEW">Under review</option>
              <option value="COMPLETED">Completed</option>
              <option value="OVERDUE">Overdue only</option>
              <option value="UPCOMING_DEADLINES">Due within 14 days</option>
            </select>

            <select
              aria-label="Filter by priority"
              value={filterPriority}
              onChange={(e) => setFilterPriority(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All priorities</option>
              <option value="URGENT">Urgent</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>

            <select
              aria-label="Filter by classification"
              value={filterProjectType}
              onChange={(e) => setFilterProjectType(e.target.value as 'ALL' | 'CLIENT' | 'INTERNAL')}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="ALL">Client &amp; internal</option>
              <option value="CLIENT">Client projects</option>
              <option value="INTERNAL">Internal only</option>
            </select>

            <select
              aria-label="Filter by visibility"
              value={filterVisibility}
              onChange={(e) => setFilterVisibility(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All visibility</option>
              <option value="PUBLIC">Workspace public</option>
              <option value="PRIVATE">Private</option>
              <option value="RESTRICTED">Restricted</option>
            </select>

            <select
              aria-label="Filter by owner"
              value={filterOwner}
              onChange={(e) => setFilterOwner(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All owners</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user.displayName || m.user.email || m.user.phoneNumber}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by department"
              value={filterDepartment}
              onChange={(e) => setFilterDepartment(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by team member"
              value={filterMember}
              onChange={(e) => setFilterMember(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">Any team member</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user.displayName || m.user.email || m.user.phoneNumber}
                </option>
              ))}
            </select>

            <input
              type="date"
              aria-label="Start date on or after"
              title="Start date from"
              value={filterStartFrom}
              onChange={(e) => setFilterStartFrom(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            />

            <input
              type="date"
              aria-label="Due date on or before"
              title="Due date before"
              value={filterDueBefore}
              onChange={(e) => setFilterDueBefore(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
            />

            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={100}
                aria-label="Minimum progress percentage"
                placeholder="Min % progress"
                value={filterProgressMin}
                onChange={(e) => setFilterProgressMin(e.target.value)}
                className="w-full h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
              />
              <Button type="button" variant="ghost" size="sm" onClick={resetAllFilters} className="h-8 text-xs shrink-0">
                Reset
              </Button>
            </div>
          </div>
        )}

        {/* Active Filter Chips Row */}
        {activeFilterChips.length > 0 && (
          <div className="border-t border-border-subtle px-3 py-2 flex items-center justify-between gap-2 flex-wrap bg-muted/15">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-medium text-muted-foreground mr-1">Active:</span>
              {activeFilterChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.clear}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/60 transition-colors"
                >
                  <span>{chip.label}</span>
                  <X className="h-3 w-3 text-muted-foreground" />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={resetAllFilters}
              className="text-[11px] font-medium text-primary hover:underline shrink-0"
            >
              Clear all
            </button>
          </div>
        )}
      </section>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
          {error}
        </div>
      )}

      {/* Results Summary Line */}
      {!isLoading && filteredProjects.length > 0 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground px-0.5">
          <span className="font-mono tabular-nums">
            Showing <strong className="font-medium text-foreground">{filteredProjects.length}</strong>{' '}
            {viewMode === 'archived' ? 'archived ' : ''}
            project{filteredProjects.length === 1 ? '' : 's'}
          </span>
          {viewMode === 'kanban' && (
            <span className="hidden sm:inline text-[11px]">
              Drag a card between columns or use its menu to update status
            </span>
          )}
        </div>
      )}

    </>
  );
}
