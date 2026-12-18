import { Injectable } from '@nestjs/common';
import type { WhatsAppAssistantSettings } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AssistantCapabilities, AssistantChannelContext } from './whatsapp-assistant.types';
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
  settings: WhatsAppAssistantSettings;
}

/** More than this does not fit a readable WhatsApp list. */
export const MAX_LISTED_WORKSPACES = 20;

export type ConsentPhoneResolution =
  | { ok: true; userId: string; canonicalE164: string; digits: string }
  | {
      ok: false;
      reason: 'INVALID_PHONE' | 'UNKNOWN_SENDER' | 'AMBIGUOUS_SENDER' | 'ACCOUNT_INACTIVE' | 'PHONE_NOT_VERIFIED' | 'NOT_WORKSPACE_MEMBER';
    };

/**
 * Normalizes an inbound or target international WhatsApp phone number to canonical E.164 (`+[1-9]\d{6,14}`).
 * Never falls back to a default country code on ambiguous short numbers so international numbers cannot collide.
 */
export function normalizeCanonicalWhatsAppPhone(
  raw: unknown,
): { e164: string; digits: string } | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let cleaned = String(raw).trim().replace(/[\s\-\(\)\.]/g, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('00')) {
    cleaned = `+${cleaned.slice(2)}`;
  }
  const digits = (cleaned.startsWith('+') ? cleaned.slice(1) : cleaned).replace(/\D/g, '');
  if (!/^[1-9]\d{6,14}$/.test(digits)) return null;
  return { e164: `+${digits}`, digits };
}

/** Maps an authenticated WhatsApp sender to one verified account, and that account to the workspaces it may use. */
@Injectable()
export class WhatsAppIdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly policy: WhatsAppAssistantPolicyService,
  ) {}

  /**
   * Canonical full-number resolution shared by inbound AI assistant AND STOP/START consent mutations.
   * Never matches by trailing digits (`endsWith`): different country codes share the same 8–10 trailing digits.
   */
  static async resolveCanonicalUsersForConsent(
    prisma: PrismaService,
    rawPhone: unknown,
    opts: { workspaceId?: string; requireVerified?: boolean } = {},
  ): Promise<ConsentPhoneResolution> {
    const canon = normalizeCanonicalWhatsAppPhone(rawPhone);
    if (!canon) return { ok: false, reason: 'INVALID_PHONE' };

    const users = await prisma.user.findMany({
      where: {
        deletedAt: null,
        // Legacy rows may store "+digits" or bare "digits" without "+"
        phoneNumber: { in: [canon.e164, canon.digits] },
      },
      select: { id: true, status: true, deletedAt: true, phoneVerifiedAt: true },
      take: 5,
    });

    if (users.length === 0) return { ok: false, reason: 'UNKNOWN_SENDER' };
    if (users.length > 1) return { ok: false, reason: 'AMBIGUOUS_SENDER' };

    const [u] = users;
    if (u.status !== 'ACTIVE' || u.deletedAt) return { ok: false, reason: 'ACCOUNT_INACTIVE' };
    if (opts.requireVerified !== false && !u.phoneVerifiedAt) {
      return { ok: false, reason: 'PHONE_NOT_VERIFIED' };
    }

    if (opts.workspaceId) {
      const member = await prisma.workspaceMembership.findFirst({
        where: {
          workspaceId: opts.workspaceId,
          userId: u.id,
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      if (!member) return { ok: false, reason: 'NOT_WORKSPACE_MEMBER' };
    }

    return {
      ok: true,
      userId: u.id,
      canonicalE164: canon.e164,
      digits: canon.digits,
    };
  }

  /**
   * Exact match on the full international number. Never on the last digits: the same ten digits exist in several
   * countries, and a partial match would hand one person's account to another.
   */
  async resolveSender(fromDigits: string): Promise<SenderResolution> {
    const resolved = await WhatsAppIdentityService.resolveCanonicalUsersForConsent(
      this.prisma,
      fromDigits,
      { requireVerified: true },
    );
    if (!resolved.ok) {
      if (resolved.reason === 'NOT_WORKSPACE_MEMBER') {
        return { ok: false, reason: 'UNKNOWN_SENDER' };
      }
      return { ok: false, reason: resolved.reason };
    }
    return { ok: true, userId: resolved.userId };
  }

  /** Instance helper delegating to the canonical consent resolver. */
  async resolveConsentTarget(
    rawPhone: unknown,
    opts: { workspaceId?: string; requireVerified?: boolean } = {},
  ): Promise<ConsentPhoneResolution> {
    return WhatsAppIdentityService.resolveCanonicalUsersForConsent(this.prisma, rawPhone, opts);
  }

  /**
   * Workspaces that switched the assistant on for this kind of number, and where this person may create something
   * the workspace allows. Read fresh every time, so a change applies to the next message. Permissions go through
   * AuthorizationService, so roles, overrides, plan, module switches and sign-in policy all apply.
   */
  async eligibleWorkspaces(
    userId: string,
    channel: AssistantChannelContext['kind'],
    onlyWorkspaceId?: string,
  ): Promise<EligibleWorkspace[]> {
    if (onlyWorkspaceId && !this.policy.inRollout(onlyWorkspaceId)) return [];
    const rollout = this.policy.pilotWorkspaceIds();
    if (!rollout.length) return [];
    const ids = onlyWorkspaceId ? [onlyWorkspaceId] : rollout.includes('*') ? null : rollout;
    const memberships = await this.prisma.workspaceMembership.findMany({
      where: {
        userId,
        ...(ids ? { workspaceId: { in: ids } } : {}),
        status: 'ACTIVE',
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        workspace: {
          status: 'ACTIVE',
          whatsappAssistantSettings: {
            is: {
              enabled: true,
              ...(channel === 'PLATFORM' ? { platformNumber: true } : { workspaceNumber: true }),
            },
          },
        },
      },
      select: {
        workspace: { select: { id: true, name: true, whatsappAssistantSettings: true } },
      },
      orderBy: { workspace: { name: 'asc' } },
      take: MAX_LISTED_WORKSPACES,
    });
    const out: EligibleWorkspace[] = [];
    for (const { workspace } of memberships) {
      const settings = workspace.whatsappAssistantSettings;
      if (!settings) continue;
      const [createTask, createIdea] = await Promise.all([
        settings.tasks && this.authz.can(userId, 'task.create', { workspaceId: workspace.id }),
        settings.ideas && this.authz.can(userId, 'idea.create', { workspaceId: workspace.id }),
      ]);
      if (createTask || createIdea)
        out.push({
          id: workspace.id,
          name: workspace.name,
          capabilities: { createTask, createIdea },
          settings,
        });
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
