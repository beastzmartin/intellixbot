'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Plus, Trash2, Info } from 'lucide-react';

export interface PolicyRuleEditorProps {
  rules: Record<string, any>;
  onChange: (nextRules: Record<string, any>) => void;
  locations: Array<{ id: string; name: string }>;
  platformPolicy?: { allowedMethods?: string[]; defaultOfflineMaxHours?: number } | null;
  disabled?: boolean;
}

const ALL_METHODS = ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'];
const WORK_MODES = ['ON_SITE', 'HYBRID', 'REMOTE', 'FIELD'];
const RULE_SECTIONS = [
  { key: 'hours', label: 'Hours & Rounding' },
  { key: 'punctuality', label: 'Punctuality & Lates' },
  { key: 'breaks', label: 'Break Management' },
  { key: 'overtime', label: 'Overtime & Comp-Off' },
  { key: 'verification', label: 'Verification & Geofence' },
  { key: 'absence', label: 'Absence & Regularization' },
] as const;

export function PolicyRuleEditor({
  rules,
  onChange,
  locations,
  platformPolicy,
  disabled,
}: PolicyRuleEditorProps) {
  const [section, setSection] = useState<(typeof RULE_SECTIONS)[number]['key']>('hours');

  const setField = (key: string, val: any) => {
    onChange({ ...rules, [key]: val });
  };

  const setNested = (parent: string, key: string, val: any) => {
    onChange({
      ...rules,
      [parent]: { ...(rules[parent] || {}), [key]: val },
    });
  };

  const toggleArrayVal = (key: string, value: string) => {
    const arr = Array.isArray(rules[key]) ? rules[key] : [];
    const exists = arr.includes(value);
    setField(key, exists ? arr.filter((x: string) => x !== value) : [...arr, value]);
  };

  const platformAllowedSet = new Set(
    Array.isArray(platformPolicy?.allowedMethods) && platformPolicy!.allowedMethods!.length
      ? platformPolicy!.allowedMethods!
      : ALL_METHODS,
  );
  const maxPlatformOffline = platformPolicy?.defaultOfflineMaxHours ?? 336;

  const breakCategories: any[] = Array.isArray(rules.breakCategories) ? rules.breakCategories : [];
  const lateDeduction = rules.lateDeduction || {};
  const otMult = rules.overtimeMultipliers || { weekday: 1.5, weekend: 2.0, holiday: 2.5, night: 1.75 };
  const combos: Record<string, string[][]> = rules.verificationCombinations || {};

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Policy configuration sections"
        className="flex gap-1.5 overflow-x-auto pb-1 border-b border-border"
      >
        {RULE_SECTIONS.map((s) => {
          const active = section === s.key;
          return (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSection(s.key)}
              className={`shrink-0 px-3 py-1.5 rounded-t-md text-xs font-medium transition-colors ${
                active
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
              }`}
            >
              {s.label}
            </button>
          );
        })}
      </div>

      {section === 'hours' && (
        <fieldset className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs border border-border rounded-lg p-3">
          <legend className="px-1.5 font-semibold text-foreground">Working Hours & Punch Rounding</legend>
          <div>
            <label htmlFor="pol-schedule-type" className="block font-medium mb-1">
              Schedule Mode
            </label>
            <select
              id="pol-schedule-type"
              disabled={disabled}
              value={rules.workModeScheduleType || 'SHIFT_BASED'}
              onChange={(e) => setField('workModeScheduleType', e.target.value)}
              className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
            >
              <option value="SHIFT_BASED">Shift-Based</option>
              <option value="FIXED_DURATION">Fixed Daily Duration</option>
              <option value="FLEXIBLE">Flexible Start / Core Window</option>
            </select>
          </div>
          <div>
            <label htmlFor="pol-fixed-mins" className="block font-medium mb-1">
              Fixed Daily Target (mins)
            </label>
            <Input
              id="pol-fixed-mins"
              type="number"
              min={60}
              max={1440}
              disabled={disabled}
              placeholder="e.g. 480"
              value={rules.fixedDailyExpectedMinutes ?? ''}
              onChange={(e) => setField('fixedDailyExpectedMinutes', e.target.value ? Number(e.target.value) : null)}
            />
          </div>
          <div>
            <label htmlFor="pol-weekly-mins" className="block font-medium mb-1">
              Weekly Target (mins)
            </label>
            <Input
              id="pol-weekly-mins"
              type="number"
              min={60}
              max={10080}
              disabled={disabled}
              placeholder="e.g. 2400"
              value={rules.weeklyTargetMinutes ?? ''}
              onChange={(e) => setField('weeklyTargetMinutes', e.target.value ? Number(e.target.value) : null)}
            />
          </div>
          <div>
            <label htmlFor="pol-min-full" className="block font-medium mb-1">
              Min Full-Day Work (mins)
            </label>
            <Input
              id="pol-min-full"
              type="number"
              min={30}
              max={1440}
              disabled={disabled}
              placeholder="Optional"
              value={rules.minFullDayMinutes ?? ''}
              onChange={(e) => setField('minFullDayMinutes', e.target.value ? Number(e.target.value) : null)}
            />
          </div>
          <div>
            <label htmlFor="pol-half-ratio" className="block font-medium mb-1">
              Half-Day Threshold Ratio
            </label>
            <Input
              id="pol-half-ratio"
              type="number"
              step="0.05"
              min={0.2}
              max={0.9}
              disabled={disabled}
              value={rules.halfDayThresholdRatio ?? 0.55}
              onChange={(e) => setField('halfDayThresholdRatio', Number(e.target.value))}
            />
          </div>
          <div>
            <label htmlFor="pol-min-payable" className="block font-medium mb-1">
              Min Payable Duration (mins)
            </label>
            <Input
              id="pol-min-payable"
              type="number"
              min={0}
              max={720}
              disabled={disabled}
              value={rules.minPayableWorkMinutes ?? 0}
              onChange={(e) => setField('minPayableWorkMinutes', Number(e.target.value))}
            />
          </div>
          <div>
            <label htmlFor="pol-undertime-buf" className="block font-medium mb-1">
              Undertime Buffer (mins)
            </label>
            <Input
              id="pol-undertime-buf"
              type="number"
              min={0}
              max={240}
              disabled={disabled}
              value={rules.undertimeThresholdMinutes ?? 0}
              onChange={(e) => setField('undertimeThresholdMinutes', Number(e.target.value))}
            />
          </div>
          <div>
            <label htmlFor="pol-flex-window" className="block font-medium mb-1">
              Flex Window Allowance (mins)
            </label>
            <Input
              id="pol-flex-window"
              type="number"
              min={0}
              max={480}
              disabled={disabled}
              value={rules.flexibleWindowMinutes ?? 0}
              onChange={(e) => setField('flexibleWindowMinutes', Number(e.target.value))}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="pol-core-start" className="block font-medium mb-1">
                Core Start
              </label>
              <Input
                id="pol-core-start"
                type="time"
                disabled={disabled}
                value={rules.flexCoreStart ?? ''}
                onChange={(e) => setField('flexCoreStart', e.target.value || null)}
              />
            </div>
            <div>
              <label htmlFor="pol-core-end" className="block font-medium mb-1">
                Core End
              </label>
              <Input
                id="pol-core-end"
                type="time"
                disabled={disabled}
                value={rules.flexCoreEnd ?? ''}
                onChange={(e) => setField('flexCoreEnd', e.target.value || null)}
              />
            </div>
          </div>
          <div>
            <label htmlFor="pol-round-int" className="block font-medium mb-1">
              Punch Rounding Interval
            </label>
            <select
              id="pol-round-int"
              disabled={disabled}
              value={rules.punchRoundingIntervalMinutes ?? 0}
              onChange={(e) => setField('punchRoundingIntervalMinutes', Number(e.target.value))}
              className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
            >
              <option value={0}>None (Exact minutes)</option>
              <option value={5}>5 minutes</option>
              <option value={10}>10 minutes</option>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>60 minutes</option>
            </select>
          </div>
          <div>
            <label htmlFor="pol-round-dir" className="block font-medium mb-1">
              Rounding Direction
            </label>
            <select
              id="pol-round-dir"
              disabled={disabled || !(rules.punchRoundingIntervalMinutes > 0)}
              value={rules.punchRoundingDirection || 'NONE'}
              onChange={(e) => setField('punchRoundingDirection', e.target.value)}
              className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
            >
              <option value="NONE">None</option>
              <option value="NEAREST">Nearest</option>
              <option value="UP">Round Up</option>
              <option value="DOWN">Round Down</option>
              <option value="FAVOR_EMPLOYEE">Favor Employee (In Down / Out Up)</option>
            </select>
          </div>
          <div>
            <label htmlFor="pol-max-sess" className="block font-medium mb-1">
              Max Session Duration (mins)
            </label>
            <Input
              id="pol-max-sess"
              type="number"
              min={60}
              max={1440}
              disabled={disabled}
              placeholder="Optional"
              value={rules.maxSessionDurationMinutes ?? ''}
              onChange={(e) => setField('maxSessionDurationMinutes', e.target.value ? Number(e.target.value) : null)}
            />
          </div>
          <div className="md:col-span-3 flex flex-wrap items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={disabled}
                checked={rules.allowMultipleSessionsPerDay !== false}
                onChange={(e) => setField('allowMultipleSessionsPerDay', e.target.checked)}
              />
              <span>Allow multiple check-in/out sessions per day</span>
            </label>
            <div className="inline-flex items-center gap-2">
              <label htmlFor="pol-max-daily-sess">Max Sessions/Day:</label>
              <Input
                id="pol-max-daily-sess"
                type="number"
                min={1}
                max={20}
                className="w-20 h-8"
                disabled={disabled || rules.allowMultipleSessionsPerDay === false}
                placeholder="∞"
                value={rules.maxDailySessions ?? ''}
                onChange={(e) => setField('maxDailySessions', e.target.value ? Number(e.target.value) : null)}
              />
            </div>
          </div>
          <p className="md:col-span-3 text-[11px] text-muted-foreground flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>Punch rounding modifies derived calculation timestamps only; raw punch timestamps remain permanently immutable.</span>
          </p>
        </fieldset>
      )}

      {section === 'punctuality' && (
        <fieldset className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs border border-border rounded-lg p-3">
          <legend className="px-1.5 font-semibold text-foreground">Punctuality, Late Allowances & Proposals</legend>
          <div>
            <label htmlFor="pol-grace" className="block font-medium mb-1">
              Late Arrival Grace (mins)
            </label>
            <Input
              id="pol-grace"
              type="number"
              min={0}
              max={240}
              disabled={disabled}
              value={rules.graceMinutes ?? 15}
              onChange={(e) => setField('graceMinutes', Number(e.target.value))}
            />
          </div>
          <div>
            <label htmlFor="pol-early-grace" className="block font-medium mb-1">
              Early Departure Grace (mins)
            </label>
            <Input
              id="pol-early-grace"
              type="number"
              min={0}
              max={180}
              disabled={disabled}
              value={rules.earlyDepartureGraceMinutes ?? 0}
              onChange={(e) => setField('earlyDepartureGraceMinutes', Number(e.target.value))}
            />
          </div>
          <div>
            <label htmlFor="pol-late-count-cap" className="block font-medium mb-1">
              Monthly Allowed Late Count
            </label>
            <Input
              id="pol-late-count-cap"
              type="number"
              min={0}
              max={31}
              disabled={disabled}
              placeholder="Unlimited"
              value={rules.allowedLateOccurrencesPerPeriod ?? ''}
              onChange={(e) => setField('allowedLateOccurrencesPerPeriod', e.target.value !== '' ? Number(e.target.value) : null)}
            />
          </div>
          <div>
            <label htmlFor="pol-late-mins-budget" className="block font-medium mb-1">
              Monthly Late Minute Budget
            </label>
            <Input
              id="pol-late-mins-budget"
              type="number"
              min={0}
              max={1200}
              disabled={disabled}
              placeholder="Unlimited"
              value={rules.monthlyLateMinuteAllowance ?? ''}
              onChange={(e) => setField('monthlyLateMinuteAllowance', e.target.value !== '' ? Number(e.target.value) : null)}
            />
          </div>
          <div>
            <label htmlFor="pol-rep-late" className="block font-medium mb-1">
              Repeated Late Threshold / Mo
            </label>
            <Input
              id="pol-rep-late"
              type="number"
              min={1}
              max={31}
              disabled={disabled}
              placeholder="Optional"
              value={rules.repeatedLateThresholdPerMonth ?? ''}
              onChange={(e) => setField('repeatedLateThresholdPerMonth', e.target.value ? Number(e.target.value) : null)}
            />
          </div>
          <div className="md:col-span-3 rounded-lg border border-border p-3 space-y-3 bg-muted/20">
            <label className="flex items-center gap-2 font-medium cursor-pointer">
              <input
                type="checkbox"
                disabled={disabled}
                checked={Boolean(lateDeduction.enabled)}
                onChange={(e) => setNested('lateDeduction', 'enabled', e.target.checked)}
              />
              <span>Enable Late-to-Half/Full-Day Leave/Deduction Conversion Proposals</span>
            </label>
            {lateDeduction.enabled && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="pol-ld-thresh" className="block font-medium mb-1">
                    Late Incident Threshold (mins)
                  </label>
                  <Input
                    id="pol-ld-thresh"
                    type="number"
                    min={1}
                    max={240}
                    disabled={disabled}
                    value={lateDeduction.thresholdMinutes ?? 15}
                    onChange={(e) => setNested('lateDeduction', 'thresholdMinutes', Number(e.target.value))}
                  />
                </div>
                <div>
                  <label htmlFor="pol-ld-half" className="block font-medium mb-1">
                    Lates per Half-Day
                  </label>
                  <Input
                    id="pol-ld-half"
                    type="number"
                    min={1}
                    max={30}
                    disabled={disabled}
                    value={lateDeduction.latesPerHalfDay ?? 3}
                    onChange={(e) => setNested('lateDeduction', 'latesPerHalfDay', Number(e.target.value))}
                  />
                </div>
                <div>
                  <label htmlFor="pol-ld-full" className="block font-medium mb-1">
                    Lates per Full-Day
                  </label>
                  <Input
                    id="pol-ld-full"
                    type="number"
                    min={1}
                    max={60}
                    disabled={disabled}
                    value={lateDeduction.latesPerFullDay ?? 6}
                    onChange={(e) => setNested('lateDeduction', 'latesPerFullDay', Number(e.target.value))}
                  />
                </div>
                <label className="flex items-center gap-2 self-end pb-2 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={lateDeduction.requiresApprovalBeforePayrollDeduction !== false}
                    onChange={(e) => setNested('lateDeduction', 'requiresApprovalBeforePayrollDeduction', e.target.checked)}
                  />
                  <span>Require HR approval before payroll</span>
                </label>
              </div>
            )}
          </div>
        </fieldset>
      )}

      {section === 'breaks' && (
        <fieldset className="space-y-4 text-xs border border-border rounded-lg p-3">
          <legend className="px-1.5 font-semibold text-foreground">Advanced Break Management</legend>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label htmlFor="pol-paid-brk" className="block font-medium mb-1">
                Paid Break Cap (mins/day)
              </label>
              <Input
                id="pol-paid-brk"
                type="number"
                min={0}
                max={240}
                disabled={disabled}
                value={rules.paidBreakMinutes ?? 0}
                onChange={(e) => setField('paidBreakMinutes', Number(e.target.value))}
              />
            </div>
            <div>
              <label htmlFor="pol-unpaid-max" className="block font-medium mb-1">
                Max Unpaid Break (mins)
              </label>
              <Input
                id="pol-unpaid-max"
                type="number"
                min={0}
                max={360}
                disabled={disabled}
                placeholder="No limit"
                value={rules.unpaidBreakMaxMinutes ?? ''}
                onChange={(e) => setField('unpaidBreakMaxMinutes', e.target.value !== '' ? Number(e.target.value) : null)}
              />
            </div>
            <div>
              <label htmlFor="pol-brk-count" className="block font-medium mb-1">
                Max Breaks / Day
              </label>
              <Input
                id="pol-brk-count"
                type="number"
                min={0}
                max={20}
                disabled={disabled}
                placeholder="No limit"
                value={rules.maxBreakCountPerDay ?? ''}
                onChange={(e) => setField('maxBreakCountPerDay', e.target.value !== '' ? Number(e.target.value) : null)}
              />
            </div>
            <div>
              <label htmlFor="pol-brk-chkout" className="block font-medium mb-1">
                Checkout While On Break
              </label>
              <select
                id="pol-brk-chkout"
                disabled={disabled}
                value={rules.checkoutDuringBreakPolicy || 'AUTO_CLOSE_BREAK'}
                onChange={(e) => setField('checkoutDuringBreakPolicy', e.target.value)}
                className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
              >
                <option value="AUTO_CLOSE_BREAK">Auto-Close Break</option>
                <option value="BLOCK">Block Until Break Ended</option>
              </select>
            </div>
            <div>
              <label htmlFor="pol-mand-brk" className="block font-medium mb-1">
                Mandatory Min Break (mins)
              </label>
              <Input
                id="pol-mand-brk"
                type="number"
                min={0}
                max={180}
                disabled={disabled}
                value={rules.mandatoryBreakMinimumMinutes ?? 0}
                onChange={(e) => setField('mandatoryBreakMinimumMinutes', Number(e.target.value))}
              />
            </div>
            <div>
              <label htmlFor="pol-mand-after" className="block font-medium mb-1">
                Mandatory After Worked (mins)
              </label>
              <Input
                id="pol-mand-after"
                type="number"
                min={60}
                max={720}
                disabled={disabled}
                placeholder="300"
                value={rules.mandatoryBreakAfterMinutes ?? ''}
                onChange={(e) => setField('mandatoryBreakAfterMinutes', e.target.value ? Number(e.target.value) : null)}
              />
            </div>
            <div>
              <label htmlFor="pol-implicit-brk" className="block font-medium mb-1">
                Auto-Deduct Min Worked (mins)
              </label>
              <Input
                id="pol-implicit-brk"
                type="number"
                min={60}
                max={720}
                disabled={disabled}
                placeholder="Disabled"
                value={rules.implicitBreakMinWorkedMinutes ?? ''}
                onChange={(e) => setField('implicitBreakMinWorkedMinutes', e.target.value ? Number(e.target.value) : null)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">Break Categories (Never Double-Deducted)</span>
              {!disabled && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setField('breakCategories', [
                      ...breakCategories,
                      { key: 'CUSTOM', label: 'Rest / Prayer', isPaid: true, minMinutes: 5, maxMinutes: 30, maxPerDay: 1 },
                    ])
                  }
                  className="h-7 text-[11px] gap-1"
                >
                  <Plus className="w-3 h-3" /> Add Category
                </Button>
              )}
            </div>
            <div className="space-y-2">
              {breakCategories.map((cat, idx) => (
                <div key={`${cat.key}-${idx}`} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center rounded border border-border p-2">
                  <Input
                    aria-label="Category key"
                    value={cat.key}
                    disabled={disabled}
                    onChange={(e) => {
                      const next = [...breakCategories];
                      next[idx] = { ...cat, key: e.target.value.toUpperCase() };
                      setField('breakCategories', next);
                    }}
                    className="h-8 text-xs font-mono"
                  />
                  <Input
                    aria-label="Category label"
                    value={cat.label}
                    disabled={disabled}
                    onChange={(e) => {
                      const next = [...breakCategories];
                      next[idx] = { ...cat, label: e.target.value };
                      setField('breakCategories', next);
                    }}
                    className="h-8 text-xs"
                  />
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={Boolean(cat.isPaid)}
                      onChange={(e) => {
                        const next = [...breakCategories];
                        next[idx] = { ...cat, isPaid: e.target.checked };
                        setField('breakCategories', next);
                      }}
                    />
                    <span>Paid</span>
                  </label>
                  <Input
                    type="number"
                    aria-label="Max mins"
                    placeholder="Max mins"
                    value={cat.maxMinutes}
                    disabled={disabled}
                    onChange={(e) => {
                      const next = [...breakCategories];
                      next[idx] = { ...cat, maxMinutes: Number(e.target.value) };
                      setField('breakCategories', next);
                    }}
                    className="h-8 text-xs"
                  />
                  <Input
                    type="number"
                    aria-label="Max per day"
                    placeholder="Max/day"
                    value={cat.maxPerDay}
                    disabled={disabled}
                    onChange={(e) => {
                      const next = [...breakCategories];
                      next[idx] = { ...cat, maxPerDay: Number(e.target.value) };
                      setField('breakCategories', next);
                    }}
                    className="h-8 text-xs"
                  />
                  {!disabled && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setField('breakCategories', breakCategories.filter((_, i) => i !== idx))}
                      aria-label={`Remove ${cat.label} category`}
                      className="h-8 px-2 text-destructive"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </fieldset>
      )}

      {section === 'overtime' && (
        <fieldset className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs border border-border rounded-lg p-3">
          <legend className="px-1.5 font-semibold text-foreground">Overtime Limits, Multipliers & Comp-Off</legend>
          <label className="inline-flex items-center gap-2 cursor-pointer md:col-span-1">
            <input
              type="checkbox"
              disabled={disabled}
              checked={rules.overtimeEnabled !== false}
              onChange={(e) => setField('overtimeEnabled', e.target.checked)}
            />
            <span>Overtime Eligible</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer md:col-span-1">
            <input
              type="checkbox"
              disabled={disabled}
              checked={rules.overtimeRequiresApproval !== false}
              onChange={(e) => setField('overtimeRequiresApproval', e.target.checked)}
            />
            <span>Overtime Requires Approval</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer md:col-span-1">
            <input
              type="checkbox"
              disabled={disabled}
              checked={Boolean(rules.overtimePreApprovalRequired)}
              onChange={(e) => setField('overtimePreApprovalRequired', e.target.checked)}
            />
            <span>Strict Pre-Approval Required</span>
          </label>
          <div>
            <label htmlFor="pol-ot-min-qual" className="block font-medium mb-1">
              Min Qualification (mins)
            </label>
            <Input
              id="pol-ot-min-qual"
              type="number"
              min={0}
              max={240}
              disabled={disabled}
              value={rules.minOvertimeQualificationMinutes ?? 15}
              onChange={(e) => setField('minOvertimeQualificationMinutes', Number(e.target.value))}
            />
          </div>
          <div>
            <label htmlFor="pol-ot-max-day" className="block font-medium mb-1">
              Daily OT Cap (mins)
            </label>
            <Input
              id="pol-ot-max-day"
              type="number"
              min={15}
              max={720}
              disabled={disabled}
              placeholder="No cap"
              value={rules.maxDailyOvertimeMinutes ?? ''}
              onChange={(e) => setField('maxDailyOvertimeMinutes', e.target.value ? Number(e.target.value) : null)}
            />
          </div>
          <div>
            <label htmlFor="pol-ot-auto" className="block font-medium mb-1">
              Auto-Approve Below (mins)
            </label>
            <Input
              id="pol-ot-auto"
              type="number"
              min={1}
              max={480}
              disabled={disabled}
              placeholder="Manual only"
              value={rules.overtimeAutoApproveBelowMinutes ?? ''}
              onChange={(e) => setField('overtimeAutoApproveBelowMinutes', e.target.value ? Number(e.target.value) : null)}
            />
          </div>
          <div>
            <label htmlFor="pol-ot-week" className="block font-medium mb-1">
              Weekly OT Cap (mins)
            </label>
            <Input
              id="pol-ot-week"
              type="number"
              min={30}
              max={3600}
              disabled={disabled}
              placeholder="No cap"
              value={rules.maxWeeklyOvertimeMinutes ?? ''}
              onChange={(e) => setField('maxWeeklyOvertimeMinutes', e.target.value ? Number(e.target.value) : null)}
            />
          </div>
          <div>
            <label htmlFor="pol-ot-month" className="block font-medium mb-1">
              Monthly OT Cap (mins)
            </label>
            <Input
              id="pol-ot-month"
              type="number"
              min={30}
              max={12000}
              disabled={disabled}
              placeholder="No cap"
              value={rules.maxMonthlyOvertimeMinutes ?? ''}
              onChange={(e) => setField('maxMonthlyOvertimeMinutes', e.target.value ? Number(e.target.value) : null)}
            />
          </div>
          <div className="md:col-span-3 grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
            {(['weekday', 'weekend', 'holiday', 'night'] as const).map((cat) => (
              <div key={cat}>
                <label htmlFor={`pol-mult-${cat}`} className="block font-medium mb-1 capitalize">
                  {cat} Multiplier (x)
                </label>
                <Input
                  id={`pol-mult-${cat}`}
                  type="number"
                  step="0.25"
                  min={1}
                  max={5}
                  disabled={disabled}
                  value={otMult[cat] ?? 1.5}
                  onChange={(e) => setNested('overtimeMultipliers', cat, Number(e.target.value))}
                />
              </div>
            ))}
          </div>
          <div className="md:col-span-3 border-t border-border pt-3 grid grid-cols-2 md:grid-cols-4 gap-3">
            <label className="inline-flex items-center gap-2 cursor-pointer md:col-span-4">
              <input
                type="checkbox"
                disabled={disabled}
                checked={rules.compOffEnabled !== false}
                onChange={(e) => setField('compOffEnabled', e.target.checked)}
              />
              <span className="font-medium">Enable Compensatory Off (Prevents Double Compensation with OT Pay)</span>
            </label>
            <div>
              <label htmlFor="pol-co-half" className="block font-medium mb-1">
                Comp-Off Half-Day (mins)
              </label>
              <Input
                id="pol-co-half"
                type="number"
                min={60}
                max={480}
                disabled={disabled}
                value={rules.compOffHalfDayThresholdMinutes ?? 180}
                onChange={(e) => setField('compOffHalfDayThresholdMinutes', Number(e.target.value))}
              />
            </div>
            <div>
              <label htmlFor="pol-co-full" className="block font-medium mb-1">
                Comp-Off Full-Day (mins)
              </label>
              <Input
                id="pol-co-full"
                type="number"
                min={120}
                max={720}
                disabled={disabled}
                value={rules.compOffFullDayThresholdMinutes ?? 360}
                onChange={(e) => setField('compOffFullDayThresholdMinutes', Number(e.target.value))}
              />
            </div>
            <div>
              <label htmlFor="pol-co-exp" className="block font-medium mb-1">
                Comp-Off Expiry (days)
              </label>
              <Input
                id="pol-co-exp"
                type="number"
                min={7}
                max={730}
                disabled={disabled}
                value={rules.compOffExpiryDays ?? 90}
                onChange={(e) => setField('compOffExpiryDays', e.target.value ? Number(e.target.value) : null)}
              />
            </div>
            <div>
              <label htmlFor="pol-co-pref" className="block font-medium mb-1">
                Compensation Mode
              </label>
              <select
                id="pol-co-pref"
                disabled={disabled}
                value={rules.compOffCompensationPreference || 'EMPLOYEE_CHOICE'}
                onChange={(e) => setField('compOffCompensationPreference', e.target.value)}
                className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
              >
                <option value="EMPLOYEE_CHOICE">Employee Choice (OT or Comp-Off)</option>
                <option value="OVERTIME_PAY">Overtime Pay Only</option>
                <option value="COMP_OFF">Comp-Off Credit Only</option>
              </select>
            </div>
          </div>
        </fieldset>
      )}

      {section === 'verification' && (
        <fieldset className="space-y-4 text-xs border border-border rounded-lg p-3">
          <legend className="px-1.5 font-semibold text-foreground">Capture Channels, Verification Combos & Geofence</legend>
          <div>
            <span className="block font-medium mb-1.5">Allowed Work Modes</span>
            <div className="flex flex-wrap gap-2">
              {WORK_MODES.map((m) => (
                <label key={m} className="inline-flex items-center gap-1.5 rounded border border-border px-2.5 py-1 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={(rules.allowedWorkModes || WORK_MODES).includes(m)}
                    onChange={() => toggleArrayVal('allowedWorkModes', m)}
                  />
                  <span>{m.replace('_', ' ')}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <span className="block font-medium mb-1.5">Allowed Punch Methods (Bounded by Platform Policy)</span>
            <div className="flex flex-wrap gap-2">
              {ALL_METHODS.map((m) => {
                const platformOk = platformAllowedSet.has(m);
                return (
                  <label
                    key={m}
                    className={`inline-flex items-center gap-1.5 rounded border border-border px-2.5 py-1 ${platformOk ? 'cursor-pointer' : 'opacity-45 cursor-not-allowed'}`}
                  >
                    <input
                      type="checkbox"
                      disabled={disabled || !platformOk}
                      checked={platformOk && (rules.allowedMethods || ALL_METHODS).includes(m)}
                      onChange={() => toggleArrayVal('allowedMethods', m)}
                    />
                    <span>{m}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="pol-gps-mode" className="block font-medium mb-1">GPS Mode</label>
              <select
                id="pol-gps-mode"
                disabled={disabled}
                value={rules.gpsMode || 'OPTIONAL'}
                onChange={(e) => setField('gpsMode', e.target.value)}
                className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
              >
                <option value="OFF">Off</option>
                <option value="OPTIONAL">Optional</option>
                <option value="REQUIRED_ON_SITE">Required On-Site</option>
                <option value="REQUIRED_ALL">Required Always</option>
              </select>
            </div>
            <div>
              <label htmlFor="pol-qr-mode" className="block font-medium mb-1">QR Verification</label>
              <select
                id="pol-qr-mode"
                disabled={disabled}
                value={rules.qrVerificationMode || 'OFF'}
                onChange={(e) => setField('qrVerificationMode', e.target.value)}
                className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
              >
                <option value="OFF">Off</option>
                <option value="OPTIONAL">Optional</option>
                <option value="REQUIRED_ON_SITE">Required On-Site</option>
              </select>
            </div>
            <div>
              <label htmlFor="pol-selfie-mode" className="block font-medium mb-1">Selfie Verification</label>
              <select
                id="pol-selfie-mode"
                disabled={disabled}
                value={rules.selfieVerificationMode || 'OFF'}
                onChange={(e) => setField('selfieVerificationMode', e.target.value)}
                className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
              >
                <option value="OFF">Off</option>
                <option value="OPTIONAL">Optional</option>
                <option value="REQUIRED_ON_SITE">Required On-Site</option>
                <option value="REQUIRED_ALL">Required Always</option>
              </select>
            </div>
            <div>
              <label htmlFor="pol-geo-enf" className="block font-medium mb-1">Geofence Enforcement</label>
              <select
                id="pol-geo-enf"
                disabled={disabled}
                value={rules.geofenceEnforcement || 'FLAG_DISCREPANCY'}
                onChange={(e) => setField('geofenceEnforcement', e.target.value)}
                className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
              >
                <option value="FLAG_DISCREPANCY">Flag Discrepancy</option>
                <option value="WARN">Warn Only</option>
                <option value="BLOCK">Block Outside Geofence</option>
              </select>
            </div>
            <div>
              <label htmlFor="pol-gps-acc" className="block font-medium mb-1">Max GPS Accuracy (m)</label>
              <Input
                id="pol-gps-acc"
                type="number"
                min={10}
                max={5000}
                disabled={disabled}
                placeholder="Workspace default"
                value={rules.maxGpsAccuracyMeters ?? ''}
                onChange={(e) => setField('maxGpsAccuracyMeters', e.target.value ? Number(e.target.value) : null)}
              />
            </div>
            <div>
              <label htmlFor="pol-manual-mode" className="block font-medium mb-1">Manual Entry Rule</label>
              <select
                id="pol-manual-mode"
                disabled={disabled}
                value={rules.manualEntryMode || 'APPROVAL_REQUIRED'}
                onChange={(e) => setField('manualEntryMode', e.target.value)}
                className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
              >
                <option value="APPROVAL_REQUIRED">Approval / Supervisor Allowed</option>
                <option value="ALLOWED">Allowed</option>
                <option value="PROHIBITED">Prohibited</option>
              </select>
            </div>
            <div>
              <label htmlFor="pol-offline-hrs" className="block font-medium mb-1">
                Offline Sync Window (max {maxPlatformOffline}h)
              </label>
              <Input
                id="pol-offline-hrs"
                type="number"
                min={1}
                max={maxPlatformOffline}
                disabled={disabled || rules.allowOfflineCheckIn === false}
                value={Math.min(maxPlatformOffline, rules.offlineMaxAgeHours ?? 72)}
                onChange={(e) => setField('offlineMaxAgeHours', Number(e.target.value))}
              />
            </div>
            <label className="inline-flex items-center gap-2 self-end pb-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={disabled}
                checked={rules.allowOfflineCheckIn !== false}
                onChange={(e) => setField('allowOfflineCheckIn', e.target.checked)}
              />
              <span>Allow Offline Check-In Sync</span>
            </label>
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <span className="block font-medium">Multi-Factor Combination Rules (e.g. Field: GPS + SELFIE)</span>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {WORK_MODES.map((m) => {
                const modeCombos = combos[m] || [];
                const activeComboStr = modeCombos.map((c) => c.join('+')).join(', ');
                return (
                  <div key={m} className="rounded border border-border p-2 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{m}</span>
                      <span className="text-[11px] font-mono text-muted-foreground">{activeComboStr || 'Any enabled'}</span>
                    </div>
                    {!disabled && (
                      <div className="flex flex-wrap gap-1">
                        {[
                          { label: 'Clear', val: [] as string[][] },
                          { label: 'GPS + Selfie', val: [['GPS', 'SELFIE']] },
                          { label: 'QR + GPS', val: [['QR', 'GPS']] },
                          { label: 'GPS or QR', val: [['GPS'], ['QR']] },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              const next = { ...combos };
                              if (preset.val.length === 0) delete next[m];
                              else next[m] = preset.val;
                              setField('verificationCombinations', next);
                            }}
                            className="px-2 py-0.5 rounded border border-border text-[10px] hover:bg-muted"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {locations.length > 0 && (
            <div className="space-y-1.5 border-t border-border pt-3">
              <span className="block font-medium">Permitted Geofence Locations (empty = all workspace active locations)</span>
              <div className="flex flex-wrap gap-2">
                {locations.map((loc) => (
                  <label key={loc.id} className="inline-flex items-center gap-1.5 rounded border border-border px-2.5 py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={(rules.allowedLocationIds || []).includes(loc.id)}
                      onChange={() => toggleArrayVal('allowedLocationIds', loc.id)}
                    />
                    <span>{loc.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </fieldset>
      )}

      {section === 'absence' && (
        <fieldset className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs border border-border rounded-lg p-3">
          <legend className="px-1.5 font-semibold text-foreground">Absence Handling & Regularization Quotas</legend>
          <div>
            <label htmlFor="pol-abs-pol" className="block font-medium mb-1">Unlogged Scheduled Day Action</label>
            <select
              id="pol-abs-pol"
              disabled={disabled}
              value={rules.absencePolicy || 'AUTO_ABSENT_LOP'}
              onChange={(e) => setField('absencePolicy', e.target.value)}
              className="w-full h-9 rounded-md border border-border bg-input px-2 text-xs"
            >
              <option value="AUTO_ABSENT_LOP">Auto-Absent (LOP)</option>
              <option value="FLAG_FOR_REVIEW">Flag for Manager Review</option>
            </select>
          </div>
          <div>
            <label htmlFor="pol-miss-hrs" className="block font-medium mb-1">Missing Checkout Flag After (hrs)</label>
            <Input
              id="pol-miss-hrs"
              type="number"
              min={4}
              max={24}
              disabled={disabled}
              value={rules.requireCheckoutAfterHours ?? 14}
              onChange={(e) => setField('requireCheckoutAfterHours', Number(e.target.value))}
            />
          </div>
          <div>
            <label htmlFor="pol-reg-win" className="block font-medium mb-1">Regularization Window (days)</label>
            <Input
              id="pol-reg-win"
              type="number"
              min={1}
              max={365}
              disabled={disabled}
              placeholder="Unlimited"
              value={rules.regularizationSubmissionWindowDays ?? ''}
              onChange={(e) => setField('regularizationSubmissionWindowDays', e.target.value !== '' ? Number(e.target.value) : null)}
            />
          </div>
          <div>
            <label htmlFor="pol-reg-quota" className="block font-medium mb-1">Max Regularizations / Month</label>
            <Input
              id="pol-reg-quota"
              type="number"
              min={0}
              max={50}
              disabled={disabled}
              placeholder="Unlimited"
              value={rules.maxRegularizationRequestsPerMonth ?? ''}
              onChange={(e) => setField('maxRegularizationRequestsPerMonth', e.target.value !== '' ? Number(e.target.value) : null)}
            />
          </div>
          <div>
            <label htmlFor="pol-rep-vio" className="block font-medium mb-1">Repeated Violation Threshold</label>
            <Input
              id="pol-rep-vio"
              type="number"
              min={2}
              max={30}
              disabled={disabled}
              value={rules.repeatedViolationThreshold ?? 3}
              onChange={(e) => setField('repeatedViolationThreshold', Number(e.target.value))}
            />
          </div>
          <div>
            <label htmlFor="pol-rep-win" className="block font-medium mb-1">Violation Rolling Window (days)</label>
            <Input
              id="pol-rep-win"
              type="number"
              min={3}
              max={31}
              disabled={disabled}
              value={rules.repeatedViolationWindowDays ?? 7}
              onChange={(e) => setField('repeatedViolationWindowDays', Number(e.target.value))}
            />
          </div>
          <div className="md:col-span-3 flex flex-wrap gap-5 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={disabled}
                checked={Boolean(rules.regularizationRequireEvidence)}
                onChange={(e) => setField('regularizationRequireEvidence', e.target.checked)}
              />
              <span>Require Proof / Evidence Attachment on Regularization</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={disabled}
                checked={rules.regularizationRequiresApproval !== false}
                onChange={(e) => setField('regularizationRequiresApproval', e.target.checked)}
              />
              <span>Require Approval Workflow for Regularizations</span>
            </label>
          </div>
        </fieldset>
      )}
    </div>
  );
}
