'use client';

import React, { useState } from 'react';
import {
  SlidersHorizontal,
  Clock,
  Calendar,
  AlertCircle,
  Save,
  CheckCircle2,
  Shield,
  Fingerprint,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

export default function AttendanceSettingsPage() {
  const { activeWorkspace } = useWorkspace();
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [settings, setSettings] = useState({
    shiftStartTime: '09:00',
    shiftEndTime: '18:00',
    graceMinutes: 15,
    halfDayHours: 4,
    minOvertimeMinutes: 60,
    overtimeMultiplier: 1.5,
    weekendDays: ['SATURDAY', 'SUNDAY'],
    autoSyncIntervalMinutes: 15,
    allowMobilePunch: true,
    requireLocationForMobilePunch: false,
  });

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setSavedNotice('Attendance and shift policies updated successfully.');
    setTimeout(() => setSavedNotice(null), 3500);
  };

  const toggleWeekend = (day: string) => {
    setSettings((prev) => ({
      ...prev,
      weekendDays: prev.weekendDays.includes(day)
        ? prev.weekendDays.filter((d) => d !== day)
        : [...prev.weekendDays, day],
    }));
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
              <SlidersHorizontal className="w-6 h-6 text-primary" />
              <span>Attendance & Shift Policies</span>
            </h1>
            <Badge variant="outline" className="text-[10px] font-semibold text-primary border-primary/30 bg-primary/10">
              Workspace Scope
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Configure default working hours, grace periods, overtime rules, and weekend definitions for {activeWorkspace?.name || 'this workspace'}.
          </p>
        </div>

        <Button size="sm" onClick={handleSave} className="gap-1.5 text-xs font-semibold self-start sm:self-auto">
          <Save className="w-4 h-4" />
          <span>Save Changes</span>
        </Button>
      </div>

      {savedNotice && (
        <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{savedNotice}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Working Hours & Shift Rules */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Clock className="w-4 h-4 text-primary" />
              <span>Standard Shift & Hours</span>
            </CardTitle>
            <CardDescription className="text-xs">
              Default daily work shift applied to all employees without a custom shift assignment.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">Shift Start Time</label>
                <Input
                  type="time"
                  value={settings.shiftStartTime}
                  onChange={(e) => setSettings({ ...settings, shiftStartTime: e.target.value })}
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">Shift End Time</label>
                <Input
                  type="time"
                  value={settings.shiftEndTime}
                  onChange={(e) => setSettings({ ...settings, shiftEndTime: e.target.value })}
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-border">
              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Grace Period for Late Arrival (Minutes)
                </label>
                <Input
                  type="number"
                  min="0"
                  max="60"
                  value={settings.graceMinutes}
                  onChange={(e) => setSettings({ ...settings, graceMinutes: Number(e.target.value) })}
                  required
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Punches within {settings.graceMinutes} minutes after shift start are counted as on-time.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Half-Day Threshold (Minimum Hours)
                </label>
                <Input
                  type="number"
                  min="1"
                  max="8"
                  value={settings.halfDayHours}
                  onChange={(e) => setSettings({ ...settings, halfDayHours: Number(e.target.value) })}
                  required
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Employees working less than {settings.halfDayHours} hours will be marked as Half Day.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Overtime Policy */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-primary" />
              <span>Overtime Policy</span>
            </CardTitle>
            <CardDescription className="text-xs">
              Determine how extra hours beyond standard shifts are audited and rewarded.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Minimum Overtime Duration (Minutes)
                </label>
                <Input
                  type="number"
                  min="15"
                  step="15"
                  value={settings.minOvertimeMinutes}
                  onChange={(e) => setSettings({ ...settings, minOvertimeMinutes: Number(e.target.value) })}
                  required
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Minimum extra time required after shift end before overtime starts accruing.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Overtime Pay Multiplier (Rate)
                </label>
                <Input
                  type="number"
                  min="1.0"
                  max="3.0"
                  step="0.1"
                  value={settings.overtimeMultiplier}
                  onChange={(e) => setSettings({ ...settings, overtimeMultiplier: Number(e.target.value) })}
                  required
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Rate applied to calculated overtime hours in HR & payroll reports (e.g. 1.5x).
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Weekend Definitions */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Calendar className="w-4 h-4 text-primary" />
              <span>Weekend & Non-Working Days</span>
            </CardTitle>
            <CardDescription className="text-xs">
              Select days considered official weekly off-days for this workspace.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].map((day) => {
                const isSelected = settings.weekendDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleWeekend(day)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-primary text-primary-foreground shadow-xs'
                        : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    {day.charAt(0) + day.slice(1).toLowerCase()}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground mt-2">
              Punches on selected weekend days will be flagged as Weekend Overtime in monthly reports.
            </p>
          </CardContent>
        </Card>

        {/* Biometric Integration Settings */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Fingerprint className="w-4 h-4 text-primary" />
              <span>Biometric Sync & Punch Options</span>
            </CardTitle>
            <CardDescription className="text-xs">
              Hardware device communication and self-service punch permissions.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1">
                Hardware Auto-Sync Interval (Minutes)
              </label>
              <Input
                type="number"
                min="5"
                max="120"
                value={settings.autoSyncIntervalMinutes}
                onChange={(e) => setSettings({ ...settings, autoSyncIntervalMinutes: Number(e.target.value) })}
                required
              />
            </div>

            <div className="flex items-center gap-3 pt-2 border-t border-border">
              <input
                type="checkbox"
                id="allowMobilePunch"
                checked={settings.allowMobilePunch}
                onChange={(e) => setSettings({ ...settings, allowMobilePunch: e.target.checked })}
                className="w-4 h-4 rounded text-primary focus:ring-primary border-border"
              />
              <label htmlFor="allowMobilePunch" className="text-xs font-semibold text-foreground cursor-pointer">
                Allow Web & Mobile Portal Self-Punch (Check-in / Check-out button)
              </label>
            </div>
          </CardContent>
        </Card>

        <div className="flex items-center justify-end gap-3 pt-2">
          <Button type="submit" size="md" className="font-semibold gap-1.5">
            <Save className="w-4 h-4" />
            <span>Save All Policies</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
