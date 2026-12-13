import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { requestAuthContext } from '../../auth/request-auth-context';
import { MeteringService } from './metering.service';

export interface MessageAttempt {
  channel: 'WHATSAPP' | 'EMAIL';
  category: string;
  recipient: string;
  template?: string;
  status: string;
  providerMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
  workspaceId?: string | null;
  /** The sender already counted and charged this message (reserve before, settle after); only log it. */
  settled?: boolean;
}

const mask = (v: string): string =>
  v.includes('@')
    ? v.replace(/^(.).*(@.).*(\.[^.]+)$/, '$1***$2***$3')
    : `${'*'.repeat(Math.max(0, v.length - 4))}${v.slice(-4)}`;

/** Records every provider attempt without message content, OTPs, or full contact details. */
@Injectable()
export class MessageLogService {
  private readonly logger = new Logger(MessageLogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metering: MeteringService,
  ) {}

  currentWorkspace(): string | null {
    return requestAuthContext.current()?.workspaceId || null;
  }

  /** Plan limit or credit check before a workspace message. OTP and security messages are never limited. */
  async blocked(category: string, workspaceId: string | null): Promise<string | null> {
    if (!workspaceId || ['OTP', 'SECURITY', 'ANNOUNCEMENT'].includes(category)) return null;
    try {
      return await this.metering.blockedReason(workspaceId, 'whatsapp_messages');
    } catch {
      return null;
    }
  }

  async record(a: MessageAttempt): Promise<void> {
    const workspaceId = a.workspaceId ?? this.currentWorkspace();
    try {
      const row = await this.prisma.messageDelivery.create({
        data: {
          channel: a.channel,
          category: a.category,
          workspaceId,
          template: a.template,
          recipientMasked: mask(a.recipient),
          status: a.status,
          providerMessageId: a.providerMessageId,
          errorCode: a.errorCode?.slice(0, 80),
          errorMessage: a.errorMessage?.slice(0, 300),
        },
      });
      if (!a.settled && workspaceId && a.channel === 'WHATSAPP' && a.category !== 'OTP' && a.status === 'ACCEPTED') {
        await this.metering.record(workspaceId, 'whatsapp_messages', `wa:${row.id}`);
      }
    } catch (err) {
      this.logger.debug(`Message log unavailable: ${(err as Error).message}`);
    }
  }
}
