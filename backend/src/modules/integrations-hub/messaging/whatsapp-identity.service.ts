import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AssistantCapabilities } from './whatsapp-assistant.types';
import { WhatsAppAssistantPolicyService } from './whatsapp-assistant-policy.service';

export type SenderResolution =
  | { ok: true; userId: string }
  /** Internal reason only. The sender is never told whether an account exists. */
  | {
      ok: false;
      reason:
        | 'INVALID_PHONE'
        | 'UNKNOWN_SENDER'
        | 'AMBIGUOUS_SENDER'
        | 'PHONE_NOT_VERIFIED'
        | 'ACCOUNT_INACTIVE';
    };

export interface EligibleWorkspace {
  id: string;
  name: string;
  capabilities: AssistantCapabilities;
}

/** More than this does not fit a readable WhatsApp list. */
export const MAX_LISTED_WORKSPACES = 20;

/** Maps an authenticated WhatsApp sender to one verified account, and that account to the workspaces it may use. */
@Injectable()
export class WhatsAppIdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly policy: WhatsAppAssistantPolicyService,
  ) {}

  /**
   * Exact match on the full international number. Never on the last digits: the same ten digits exist in several
   * countries, and a partial match would hand one person's account to another.
   */
  async resolveSender(fromDigits: string): Promise<SenderResolution> {
    if (!/^[1-9]\d{6,14}$/.test(fromDigits)) return { ok: false, reason: 'INVALID_PHONE' };
    const users = await this.prisma.user.findMany({
      // "919..." without "+" is a legacy spelling of the same full number
      where: { phoneNumber: { in: [`+${fromDigits}`, fromDigits] } },
      select: { id: true, status: true, deletedAt: true, phoneVerifiedAt: true },
      take: 2,
    });
    if (users.length === 0) return { ok: false, reason: 'UNKNOWN_SENDER' };
    if (users.length > 1) return { ok: false, reason: 'AMBIGUOUS_SENDER' };
    const [u] = users;
    if (u.status !== 'ACTIVE' || u.deletedAt) return { ok: false, reason: 'ACCOUNT_INACTIVE' };
    if (!u.phoneVerifiedAt) return { ok: false, reason: 'PHONE_NOT_VERIFIED' };
    return { ok: true, userId: u.id };
  }

  /**
   * Workspaces where the assistant is on and this person may create tasks or ideas. Permissions go through
   * AuthorizationService, so roles, overrides, plan, module switches and sign-in policy all apply.
   */
  async eligibleWorkspaces(userId: string, onlyWorkspaceId?: string): Promise<EligibleWorkspace[]> {
    const pilot = this.policy.pilotWorkspaceIds();
    const ids = onlyWorkspaceId
      ? pilot.filter((id) => id === onlyWorkspaceId.toLowerCase())
      : pilot;
    if (!ids.length) return [];
    const memberships = await this.prisma.workspaceMembership.findMany({
      where: {
        userId,
        workspaceId: { in: ids },
        status: 'ACTIVE',
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        workspace: { status: 'ACTIVE' },
      },
      select: { workspace: { select: { id: true, name: true } } },
      orderBy: { workspace: { name: 'asc' } },
      take: MAX_LISTED_WORKSPACES,
    });
    const out: EligibleWorkspace[] = [];
    for (const { workspace } of memberships) {
      const [createTask, createIdea] = await Promise.all([
        this.authz.can(userId, 'task.create', { workspaceId: workspace.id }),
        this.authz.can(userId, 'idea.create', { workspaceId: workspace.id }),
      ]);
      if (createTask || createIdea)
        out.push({ ...workspace, capabilities: { createTask, createIdea } });
    }
    return out;
  }

  async isOptedOut(userId: string, workspaceId: string | null): Promise<boolean> {
    const row = await this.prisma.notificationConsent.findFirst({
      where: {
        userId,
        channel: 'WHATSAPP',
        category: 'ALL',
        status: 'OPTED_OUT',
        scopeKey: { in: workspaceId ? ['GLOBAL', workspaceId] : ['GLOBAL'] },
      },
      select: { id: true },
    });
    return Boolean(row);
  }

  /** STOP / START on the platform number. Workspace numbers apply theirs in WhatsAppCloudService. */
  async setPlatformConsent(userId: string, optedOut: boolean): Promise<void> {
    const now = new Date();
    const status = optedOut ? 'OPTED_OUT' : 'OPTED_IN';
    await this.prisma.notificationConsent.upsert({
      where: {
        userId_scopeKey_channel_category: {
          userId,
          scopeKey: 'GLOBAL',
          channel: 'WHATSAPP',
          category: 'ALL',
        },
      },
      update: {
        status,
        source: 'WEBHOOK_STOP',
        revokedAt: optedOut ? now : null,
        ...(optedOut ? {} : { consentedAt: now }),
      },
      create: {
        userId,
        scopeKey: 'GLOBAL',
        workspaceId: null,
        channel: 'WHATSAPP',
        category: 'ALL',
        status,
        source: 'WEBHOOK_STOP',
        revokedAt: optedOut ? now : null,
        consentedAt: optedOut ? null : now,
      },
    });
  }
}
