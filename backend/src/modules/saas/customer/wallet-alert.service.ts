import { BadRequestException, forwardRef, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { DomainEvent } from '../../events/interfaces/domain-event.interface';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { WALLET_ALERT_PRODUCER } from '../core/wallets.service';

export const WALLET_ALERT_RECIPIENT_MODES = ['OWNER_ONLY', 'OWNER_AND_ADMINS', 'SELECTED'] as const;
export type WalletAlertRecipientMode = (typeof WALLET_ALERT_RECIPIENT_MODES)[number];
export const WALLET_ALERT_CHANNELS = ['IN_APP', 'EMAIL', 'WHATSAPP'] as const;
export type WalletAlertChannel = (typeof WALLET_ALERT_CHANNELS)[number];

export interface WalletAlertView {
  enabled: boolean;
  thresholdMinor: number | null;
  /** The threshold is compared with the total of every wallet kind (cash + prepaid + promotional), before holds. */
  basis: 'TOTAL_BALANCE';
  recipientMode: WalletAlertRecipientMode;
  recipientUserIds: string[];
  channels: WalletAlertChannel[];
  state: 'OFF' | 'ARMED' | 'TRIGGERED';
  lastAlertAt: string | null;
  lastAlertBalanceMinor: number | null;
  alertCount: number;
  currency: string | null;
  totalBalanceMinor: number;
  updatedAt: string | null;
}

/**
 * Customer-managed low-balance alert (P0-3, DEC-353). WalletsService detects the crossing inside the debit and
 * writes a `billing.alert` outbox event; this service turns that event into notifications for the chosen people.
 *
 * Recursion guard: the alert is a mandatory BILLING event with IN_APP always on. Paid channels (email/WhatsApp on
 * the official sender) go through the normal wallet authorization; when the wallet cannot pay, the delivery is
 * suppressed and the free in-app copy still arrives. Because the threshold is already marked as alerted, any charge
 * made by the alert itself cannot raise another alert until the balance recovers.
 */
@Injectable()
export class WalletAlertService implements OnModuleInit {
  private readonly logger = new Logger(WalletAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional()
    @Inject(forwardRef(() => NotificationEngineService))
    private readonly engine?: NotificationEngineService,
  ) {}

  onModuleInit() {
    this.outbox?.subscribe('billing.alert', (event) => this.onBillingAlert(event));
  }

  private async assertOrgBillingScope(workspaceId: string): Promise<void> {
    if (typeof (this.prisma as any).workspace?.findUnique !== 'function') return;
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { type: true } });
    if (ws && (ws.type || '').toUpperCase() === 'PERSONAL') {
      throw new BadRequestException({
        code: 'NO_SUBSCRIPTION',
        message: 'Wallet alerts are only available for team or business workspaces.',
      });
    }
  }

  async get(userId: string, workspaceId: string): Promise<WalletAlertView> {
    await this.assertOrgBillingScope(workspaceId);
    await this.authz.assertPermission(userId, PermissionKey.BILLING_VIEW, { workspaceId });
    return this.view(workspaceId);
  }

  async view(workspaceId: string): Promise<WalletAlertView> {
    const [cfg, wallets] = await Promise.all([
      this.prisma.walletAlertConfig.findUnique({ where: { workspaceId } }),
      this.prisma.wallet.findMany({ where: { workspaceId }, select: { balanceMinor: true, currency: true } }),
    ]);
    const total = wallets.reduce((n, w) => n + w.balanceMinor, 0);
    const threshold = cfg?.thresholdMinor ?? null;
    return {
      enabled: threshold !== null,
      thresholdMinor: threshold,
      basis: 'TOTAL_BALANCE',
      recipientMode: ((cfg?.recipientMode as WalletAlertRecipientMode) || 'OWNER_AND_ADMINS'),
      recipientUserIds: this.ids(cfg?.recipientUserIds),
      channels: this.channels(cfg?.channels),
      state: threshold === null ? 'OFF' : cfg?.alertedAt ? 'TRIGGERED' : 'ARMED',
      lastAlertAt: cfg?.lastAlertAt?.toISOString() ?? null,
      lastAlertBalanceMinor: cfg?.lastAlertBalanceMinor ?? null,
      alertCount: cfg?.alertCount ?? 0,
      currency: wallets[0]?.currency ?? null,
      totalBalanceMinor: total,
      updatedAt: cfg?.updatedAt?.toISOString() ?? null,
    };
  }

  async update(
    userId: string,
    workspaceId: string,
    dto: { thresholdMinor?: number | null; recipientMode?: string; recipientUserIds?: string[]; channels?: string[] },
  ): Promise<WalletAlertView> {
    await this.assertOrgBillingScope(workspaceId);
    await this.authz.assertPermission(userId, PermissionKey.BILLING_MANAGE, { workspaceId });
    const before = await this.prisma.walletAlertConfig.findUnique({ where: { workspaceId } });
    const issues: Array<{ field: string; message: string }> = [];

    let threshold = before?.thresholdMinor ?? null;
    if (dto.thresholdMinor !== undefined) {
      if (dto.thresholdMinor !== null && (!Number.isInteger(dto.thresholdMinor) || dto.thresholdMinor < 0 || dto.thresholdMinor > 1_000_000_000)) {
        issues.push({ field: 'thresholdMinor', message: 'Enter a whole amount in minor units between 0 and 1,000,000,000, or turn the alert off.' });
      }
      threshold = dto.thresholdMinor;
    }
    const mode = (dto.recipientMode ?? before?.recipientMode ?? 'OWNER_AND_ADMINS') as WalletAlertRecipientMode;
    if (!WALLET_ALERT_RECIPIENT_MODES.includes(mode)) issues.push({ field: 'recipientMode', message: 'Choose who gets the alert.' });
    let recipientUserIds = dto.recipientUserIds ?? this.ids(before?.recipientUserIds);
    if (mode === 'SELECTED') {
      recipientUserIds = [...new Set(recipientUserIds)].slice(0, 25);
      if (!recipientUserIds.length) issues.push({ field: 'recipientUserIds', message: 'Pick at least one person.' });
      else {
        // Only active members of this workspace who may see billing can receive a balance alert
        const members = await this.prisma.workspaceMembership.findMany({
          where: { workspaceId, status: 'ACTIVE', userId: { in: recipientUserIds } },
          select: { userId: true },
        });
        const allowed: string[] = [];
        for (const m of members) {
          if (await this.authz.can(m.userId, PermissionKey.BILLING_VIEW, { workspaceId })) allowed.push(m.userId);
        }
        const refused = recipientUserIds.filter((id) => !allowed.includes(id));
        if (refused.length) issues.push({ field: 'recipientUserIds', message: `${refused.length} selected ${refused.length === 1 ? 'person is' : 'people are'} not an active member with billing access.` });
      }
    } else {
      recipientUserIds = [];
    }
    let channels = (dto.channels ?? this.channels(before?.channels)) as WalletAlertChannel[];
    if (channels.some((c) => !WALLET_ALERT_CHANNELS.includes(c))) issues.push({ field: 'channels', message: 'Unknown channel.' });
    // In-app is free and always on, so the alert can still arrive when the wallet cannot pay for email/WhatsApp
    channels = [...new Set<WalletAlertChannel>(['IN_APP', ...channels])];
    if (issues.length) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Check the alert settings.', fieldIssues: issues });
    }

    const total = (await this.prisma.wallet.aggregate({ where: { workspaceId }, _sum: { balanceMinor: true } }))._sum.balanceMinor || 0;
    const thresholdChanged = threshold !== (before?.thresholdMinor ?? null);
    // A new threshold starts armed unless the balance is already at or below it: then it counts as alerted now
    // (no surprise alert on save; the dashboard shows the low balance), and it re-arms after the next recharge.
    const alertedAt = thresholdChanged ? (threshold !== null && total <= threshold ? new Date() : null) : before?.alertedAt ?? null;
    const data = {
      thresholdMinor: threshold,
      recipientMode: mode,
      recipientUserIds: recipientUserIds as Prisma.InputJsonValue,
      channels: channels as Prisma.InputJsonValue,
      alertedAt,
      updatedBy: userId,
    };
    await this.prisma.walletAlertConfig.upsert({ where: { workspaceId }, create: { workspaceId, ...data }, update: data });
    await this.audit
      ?.logEvent({
        userId,
        workspaceId,
        action: 'WALLET_ALERT_UPDATED',
        resourceType: 'wallet_alert',
        resourceId: workspaceId,
        previousValues: before
          ? { thresholdMinor: before.thresholdMinor, recipientMode: before.recipientMode, channels: before.channels }
          : null,
        newValues: { thresholdMinor: threshold, recipientMode: mode, channels },
      })
      .catch(() => undefined);
    return this.view(workspaceId);
  }

  /** Outbox consumer: one low-balance crossing becomes one notification to the configured people. */
  private async onBillingAlert(event: DomainEvent): Promise<void> {
    const data = (event.data || {}) as Record<string, unknown>;
    if (data._producer !== WALLET_ALERT_PRODUCER || data.alertType !== 'LOW_BALANCE' || !event.workspaceId) return;
    if (!this.engine) return;
    const workspaceId = event.workspaceId;
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId, deletedAt: null }, select: { ownerId: true, name: true } });
    if (!ws) return;
    const v = await this.view(workspaceId);
    const recipientTypes =
      v.recipientMode === 'OWNER_ONLY'
        ? ['WORKSPACE_OWNER']
        : v.recipientMode === 'SELECTED'
        ? ['SELECTED_EMPLOYEES']
        : ['WORKSPACE_OWNER', 'WORKSPACE_ADMINS'];
    const fmt = (minor: number | null) =>
      minor === null ? '' : `${v.currency ?? ''} ${(minor / 100).toFixed(2)}`.trim();
    await this.engine.dispatch({
      eventKey: 'billing.wallet_low_balance',
      eventId: event.eventId,
      workspaceId,
      resourceType: 'WORKSPACE',
      resourceId: workspaceId,
      occurrenceKey: `wallet-low:${event.eventId}`,
      priority: 'HIGH',
      suppressSelf: false,
      targetUserId: ws.ownerId,
      variables: {
        workspace_name: ws.name,
        balance: fmt(v.totalBalanceMinor),
        threshold: fmt(v.thresholdMinor),
        action_url: '/alerts-wallet?view=wallet',
      },
      metadata: {
        overrideRecipientTypes: recipientTypes,
        ...(v.recipientMode === 'SELECTED' ? { overrideSpecificUserIds: v.recipientUserIds } : {}),
        overrideChannels: v.channels,
        legacyType: 'LOW_BALANCE',
      },
    });
  }

  private ids(v: Prisma.JsonValue | undefined): string[] {
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  }

  private channels(v: Prisma.JsonValue | undefined): WalletAlertChannel[] {
    const list = Array.isArray(v) ? v.filter((x): x is WalletAlertChannel => WALLET_ALERT_CHANNELS.includes(x as WalletAlertChannel)) : [];
    return list.length ? list : ['IN_APP', 'EMAIL'];
  }
}
