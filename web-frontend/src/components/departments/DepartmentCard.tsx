'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  MoreVertical,
  Building2,
  Users,
  CheckCircle2,
  Clock,
  AlertCircle,
  ExternalLink,
  Edit,
  UserPlus,
  UserCheck,
  Archive,
  Trash2,
  ListTodo,
} from 'lucide-react';
import { Department } from '@/types/department';
import { cn } from '@/lib/utils';

interface DepartmentCardProps {
  department: Department;
  viewMode: 'grid' | 'list';
  onEdit: (dept: Department) => void;
  onManageMembers: (dept: Department) => void;
  onChangeHead: (dept: Department) => void;
  onArchive: (dept: Department) => void;
  onDelete: (dept: Department) => void;
}

export function DepartmentCard({
  department,
  viewMode,
  onEdit,
  onManageMembers,
  onChangeHead,
  onArchive,
  onDelete,
}: DepartmentCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const {
    id,
    name,
    code,
    description,
    color = '#4f46e5',
    status,
    manager,
    memberCount = 0,
    metrics = {
      totalTasks: 0,
      completedTasks: 0,
      pendingTasks: 0,
      overdueTasks: 0,
      completionRate: 0,
    },
  } = department;

  const statusBadgeStyles = {
    ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    INACTIVE: 'bg-slate-100 text-slate-600 border-slate-200',
    ARCHIVED: 'bg-amber-50 text-amber-700 border-amber-200',
  }[status] || 'bg-slate-100 text-slate-600 border-slate-200';

  if (viewMode === 'list') {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-4 hover:shadow-md transition-shadow flex flex-col md:flex-row md:items-center justify-between gap-4 relative">
        <div className="flex items-center space-x-4 min-w-[240px]">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 shadow-xs"
            style={{ backgroundColor: color || '#4f46e5' }}
          >
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <Link
                href={`/departments/${id}`}
                className="font-semibold text-slate-900 hover:text-indigo-600 transition-colors"
              >
                {name}
              </Link>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                {code}
              </span>
            </div>
            <p className="text-xs text-slate-500 line-clamp-1 mt-0.5 max-w-sm">
              {description || 'No description provided.'}
            </p>
          </div>
        </div>

        {/* Manager & Members */}
        <div className="flex items-center space-x-6 text-sm text-slate-600">
          <div className="flex items-center space-x-2">
            <div className="w-6 h-6 rounded-full bg-slate-200 flex items-center justify-center text-xs font-medium text-slate-700">
              {manager ? manager.displayName.charAt(0) : '?'}
            </div>
            <span className="text-xs text-slate-700 truncate max-w-[120px]">
              {manager ? manager.displayName : 'No Manager'}
            </span>
          </div>

          <div className="flex items-center space-x-1.5 text-xs text-slate-500">
            <Users className="w-4 h-4 text-slate-400" />
            <span>{memberCount} members</span>
          </div>
        </div>

        {/* Task Metrics & Progress */}
        <div className="flex items-center space-x-6">
          <div className="w-36">
            <div className="flex justify-between text-xs mb-1">
              <span className="text-slate-500">Progress</span>
              <span className="font-semibold text-slate-700">{metrics.completionRate}%</span>
            </div>
            <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-indigo-600 rounded-full transition-all duration-300"
                style={{ width: `${Math.min(metrics.completionRate, 100)}%` }}
              />
            </div>
          </div>

          <div className="hidden lg:flex items-center space-x-3 text-xs">
            <span className="text-slate-600 font-medium">{metrics.totalTasks} tasks</span>
            {metrics.overdueTasks > 0 && (
              <span className="text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200 font-medium">
                {metrics.overdueTasks} overdue
              </span>
            )}
          </div>
        </div>

        {/* Status & 3-dot Menu */}
        <div className="flex items-center justify-between md:justify-end space-x-3">
          <span className={cn('text-xs px-2.5 py-1 rounded-full border font-medium', statusBadgeStyles)}>
            {status}
          </span>

          <div className="relative">
            <button
              onClick={() => setMenuOpen(!menuOpen)}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-800 transition-colors"
              aria-label="Actions"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {menuOpen && (
              <div
                className="absolute right-0 top-8 w-48 bg-white border border-slate-200 rounded-xl shadow-lg py-1 z-30 text-sm"
                onMouseLeave={() => setMenuOpen(false)}
              >
                <Link
                  href={`/departments/${id}`}
                  className="flex items-center space-x-2 px-3 py-2 text-slate-700 hover:bg-slate-50"
                  onClick={() => setMenuOpen(false)}
                >
                  <ExternalLink className="w-4 h-4 text-slate-400" />
                  <span>View department</span>
                </Link>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit(department);
                  }}
                  className="w-full flex items-center space-x-2 px-3 py-2 text-slate-700 hover:bg-slate-50 text-left"
                >
                  <Edit className="w-4 h-4 text-slate-400" />
                  <span>Edit department</span>
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onManageMembers(department);
                  }}
                  className="w-full flex items-center space-x-2 px-3 py-2 text-slate-700 hover:bg-slate-50 text-left"
                >
                  <UserPlus className="w-4 h-4 text-slate-400" />
                  <span>Manage members</span>
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onChangeHead(department);
                  }}
                  className="w-full flex items-center space-x-2 px-3 py-2 text-slate-700 hover:bg-slate-50 text-left"
                >
                  <UserCheck className="w-4 h-4 text-slate-400" />
                  <span>Change department head</span>
                </button>
                <Link
                  href={`/departments/${id}?tab=tasks`}
                  className="flex items-center space-x-2 px-3 py-2 text-slate-700 hover:bg-slate-50"
                  onClick={() => setMenuOpen(false)}
                >
                  <ListTodo className="w-4 h-4 text-slate-400" />
                  <span>View assigned tasks</span>
                </Link>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onArchive(department);
                  }}
                  className="w-full flex items-center space-x-2 px-3 py-2 text-amber-700 hover:bg-amber-50 text-left"
                >
                  <Archive className="w-4 h-4 text-amber-500" />
                  <span>{status === 'ARCHIVED' ? 'Restore department' : 'Archive department'}</span>
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete(department);
                  }}
                  className="w-full flex items-center space-x-2 px-3 py-2 text-rose-600 hover:bg-rose-50 text-left border-t border-slate-100"
                >
                  <Trash2 className="w-4 h-4 text-rose-500" />
                  <span>Delete department</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Grid Card View
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 hover:shadow-md transition-all flex flex-col justify-between relative group">
      <div>
        {/* Card Header */}
        <div className="flex items-start justify-between">
          <div className="flex items-center space-x-3">
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center text-white shadow-xs font-semibold"
              style={{ backgroundColor: color || '#4f46e5' }}
            >
              <Building2 className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <Link
                  href={`/departments/${id}`}
                  className="font-bold text-slate-900 hover:text-indigo-600 text-base transition-colors"
                >
                  {name}
                </Link>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 font-semibold">
                  {code}
                </span>
              </div>
              <span className={cn('inline-block text-[11px] px-2 py-0.5 rounded-full border font-medium mt-1', statusBadgeStyles)}>
                {status}
              </span>
            </div>
          </div>

          {/* 3-Dot Menu */}
          <div className="relative">
            <button
              onClick={() => setMenuOpen(!menuOpen)}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-700 transition-colors"
              aria-label="Actions"
            >
              <MoreVertical className="w-5 h-5" />
            </button>

            {menuOpen && (
              <div
                className="absolute right-0 top-8 w-52 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-30 text-sm"
                onMouseLeave={() => setMenuOpen(false)}
              >
                <Link
                  href={`/departments/${id}`}
                  className="flex items-center space-x-2.5 px-3.5 py-2 text-slate-700 hover:bg-slate-50"
                  onClick={() => setMenuOpen(false)}
                >
                  <ExternalLink className="w-4 h-4 text-slate-400" />
                  <span>View department</span>
                </Link>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit(department);
                  }}
                  className="w-full flex items-center space-x-2.5 px-3.5 py-2 text-slate-700 hover:bg-slate-50 text-left"
                >
                  <Edit className="w-4 h-4 text-slate-400" />
                  <span>Edit department</span>
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onManageMembers(department);
                  }}
                  className="w-full flex items-center space-x-2.5 px-3.5 py-2 text-slate-700 hover:bg-slate-50 text-left"
                >
                  <UserPlus className="w-4 h-4 text-slate-400" />
                  <span>Manage members</span>
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onChangeHead(department);
                  }}
                  className="w-full flex items-center space-x-2.5 px-3.5 py-2 text-slate-700 hover:bg-slate-50 text-left"
                >
                  <UserCheck className="w-4 h-4 text-slate-400" />
                  <span>Change department head</span>
                </button>
                <Link
                  href={`/departments/${id}?tab=tasks`}
                  className="flex items-center space-x-2.5 px-3.5 py-2 text-slate-700 hover:bg-slate-50"
                  onClick={() => setMenuOpen(false)}
                >
                  <ListTodo className="w-4 h-4 text-slate-400" />
                  <span>View assigned tasks</span>
                </Link>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onArchive(department);
                  }}
                  className="w-full flex items-center space-x-2.5 px-3.5 py-2 text-amber-700 hover:bg-amber-50 text-left"
                >
                  <Archive className="w-4 h-4 text-amber-500" />
                  <span>{status === 'ARCHIVED' ? 'Restore department' : 'Archive department'}</span>
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete(department);
                  }}
                  className="w-full flex items-center space-x-2.5 px-3.5 py-2 text-rose-600 hover:bg-rose-50 text-left border-t border-slate-100"
                >
                  <Trash2 className="w-4 h-4 text-rose-500" />
                  <span>Delete department</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Description */}
        <p className="text-xs text-slate-600 line-clamp-2 mt-3 leading-relaxed min-h-[32px]">
          {description || 'No department description provided.'}
        </p>

        {/* Manager & Member stack */}
        <div className="flex items-center justify-between pt-4 pb-3 border-b border-slate-100 text-xs">
          <div>
            <span className="text-[11px] text-slate-400 block font-medium">Department Head</span>
            <span className="font-semibold text-slate-800">
              {manager ? manager.displayName : 'Not assigned'}
            </span>
          </div>

          <div className="flex items-center space-x-1.5">
            <Users className="w-3.5 h-3.5 text-slate-400" />
            <span className="font-semibold text-slate-800">{memberCount}</span>
            <span className="text-slate-400">members</span>
          </div>
        </div>
      </div>

      {/* Task Metrics & Progress */}
      <div className="pt-3">
        <div className="flex items-center justify-between text-xs mb-1.5">
          <span className="text-slate-500 font-medium">Task Completion</span>
          <span className="font-bold text-slate-800">{metrics.completionRate}%</span>
        </div>
        <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-indigo-600 rounded-full transition-all duration-300"
            style={{ width: `${Math.min(metrics.completionRate, 100)}%` }}
          />
        </div>

        {/* Quick Task Stats Pills */}
        <div className="grid grid-cols-4 gap-2 mt-3 text-center">
          <div className="bg-slate-50 rounded-lg p-1.5 border border-slate-100">
            <span className="block text-xs font-bold text-slate-900">{metrics.totalTasks}</span>
            <span className="text-[10px] text-slate-400">Total</span>
          </div>
          <div className="bg-slate-50 rounded-lg p-1.5 border border-slate-100">
            <span className="block text-xs font-bold text-amber-600">{metrics.pendingTasks}</span>
            <span className="text-[10px] text-slate-400">Pending</span>
          </div>
          <div className="bg-slate-50 rounded-lg p-1.5 border border-slate-100">
            <span className="block text-xs font-bold text-emerald-600">{metrics.completedTasks}</span>
            <span className="text-[10px] text-slate-400">Done</span>
          </div>
          <div className="bg-slate-50 rounded-lg p-1.5 border border-slate-100">
            <span className="block text-xs font-bold text-rose-600">{metrics.overdueTasks}</span>
            <span className="text-[10px] text-slate-400">Overdue</span>
          </div>
        </div>
      </div>
    </div>
  );
}
