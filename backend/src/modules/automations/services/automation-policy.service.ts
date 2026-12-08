import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';

/**
 * Platform-wide Automation Studio policy, set by Super Admins (Part 2). Stored as one JSON system setting so it
 * needs no schema; every change goes through the platform audit log in the admin controller.
 */
export interface AutomationPlatformPolicy {
  /** Kill switch: when false no rule starts anywhere (runs are recorded as skipped with the reason) */
  enabled: boolean;
  /** Trigger and action keys switched off platform-wide (for example an unhealthy integration) */
  disabledTriggers: string[];
  disabledActions: string[];
  /** Upper bounds that apply on top of each rule's own settings and plan limits */
  maxActionsPerRule: number;
  maxRetries: number;
  maxRunsPerWorkspacePerHour: number;
  /** Messages one person may receive from automations per hour (per-recipient rate limit) */
  maxMessagesPerRecipientPerHour: number;
  /** People one notification action may reach at most (bulk protection) */
  maxRecipientsPerAction: number;
  /** Days finished runs are kept; skipped runs are kept for `skippedRetentionDays` */
  retentionDays: number;
  skippedRetentionDays: number;
}

export const DEFAULT_POLICY: AutomationPlatformPolicy = {
  enabled: true,
  disabledTriggers: [],
  disabledActions: [],
  maxActionsPerRule: 10,
  maxRetries: 5,
  maxRunsPerWorkspacePerHour: 2000,
  maxMessagesPerRecipientPerHour: 20,
  maxRecipientsPerAction: 50,
  retentionDays: 180,
  skippedRetentionDays: 30,
};

const KEY = 'automation.platform.policy';
const int = (v: unknown, lo: number, hi: number, d: number) =>
  Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : d;
const keys = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 200) : [];

export function normalizePolicy(raw: unknown): AutomationPlatformPolicy {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    enabled: r.enabled !== false,
    disabledTriggers: keys(r.disabledTriggers),
    disabledActions: keys(r.disabledActions),
    maxActionsPerRule: int(r.maxActionsPerRule, 1, 25, DEFAULT_POLICY.maxActionsPerRule),
    maxRetries: int(r.maxRetries, 0, 10, DEFAULT_POLICY.maxRetries),
    maxRunsPerWorkspacePerHour: int(
      r.maxRunsPerWorkspacePerHour,
      1,
      1_000_000,
      DEFAULT_POLICY.maxRunsPerWorkspacePerHour,
    ),
    maxMessagesPerRecipientPerHour: int(
      r.maxMessagesPerRecipientPerHour,
      1,
      1000,
      DEFAULT_POLICY.maxMessagesPerRecipientPerHour,
    ),
    maxRecipientsPerAction: int(
      r.maxRecipientsPerAction,
      1,
      500,
      DEFAULT_POLICY.maxRecipientsPerAction,
    ),
    retentionDays: int(r.retentionDays, 7, 3650, DEFAULT_POLICY.retentionDays),
    skippedRetentionDays: int(r.skippedRetentionDays, 1, 3650, DEFAULT_POLICY.skippedRetentionDays),
  };
}

@Injectable()
export class AutomationPolicyService {
  private cache: { at: number; value: AutomationPlatformPolicy } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<AutomationPlatformPolicy> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.value;
    const row = await this.prisma.systemSetting
      .findUnique({ where: { key: KEY } })
      .catch(() => null);
    let parsed: unknown = {};
    try {
      parsed = row ? JSON.parse(row.value) : {};
    } catch {
      parsed = {};
    }
    const value = normalizePolicy(parsed);
    this.cache = { at: Date.now(), value };
    return value;
  }

  async set(
    next: Partial<AutomationPlatformPolicy>,
  ): Promise<{ previous: AutomationPlatformPolicy; current: AutomationPlatformPolicy }> {
    const previous = await this.get();
    const current = normalizePolicy({ ...previous, ...next });
    await this.prisma.systemSetting.upsert({
      where: { key: KEY },
      create: {
        id: randomUUID(),
        key: KEY,
        value: JSON.stringify(current),
        description: 'Automation Studio platform policy',
      },
      update: { value: JSON.stringify(current) },
    });
    this.cache = { at: Date.now(), value: current };
    return { previous, current };
  }
}
