import { isLocalRuntime } from '../../../config/runtime-mode';
import { BadRequestException, ConflictException, Injectable, OnModuleInit } from '@nestjs/common';
import type { IntegrationConnection } from '@prisma/client';
import { SmtpConnectionConfig, SmtpEncryptionMode, SmtpTransportService } from '../../notifications/services/smtp-transport.service';
import { ConnectionsService } from '../core/connections.service';
import { HubCoreService } from '../core/hub-core.service';
import {
  ALLOWED_SMTP_PORTS,
  NetGuardError,
  assertPublicHost,
  privateNetworkAllowed,
} from '../core/net-guard';
import { HubActor, parseJson, sanitizeIntegrationError } from '../core/hub-util';
import { fieldIssues } from '../core/hub-util';

export interface SmtpSettingsInput {
  name?: string;
  host?: string;
  port?: number;
  encryption?: SmtpEncryptionMode;
  username?: string;
  password?: string | null;
  senderName?: string;
  senderEmail?: string;
  replyTo?: string | null;
  fallbackToPlatform?: boolean;
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** A workspace's own SMTP server: configuration, validation, test and sending. */
@Injectable()
export class WorkspaceSmtpService implements OnModuleInit {
  private readonly smtp = new SmtpTransportService();

  constructor(
    private readonly core: HubCoreService,
    private readonly connections: ConnectionsService,
  ) {}

  onModuleInit() {
    this.connections.registerHooks('SMTP', {
      test: (c) => this.testConnection(c),
      publicConfig: (cfg) => ({
        host: cfg.host || '',
        port: cfg.port || 587,
        encryption: cfg.encryption || 'STARTTLS',
        username: cfg.username || '',
        senderName: cfg.senderName || '',
        senderEmail: cfg.senderEmail || '',
        replyTo: cfg.replyTo || '',
        fallbackToPlatform: cfg.fallbackToPlatform !== false,
      }),
    });
  }

  private get prisma() {
    return this.core.prisma;
  }

  private async validate(cfg: Record<string, any>) {
    const errors: Record<string, string> = {};
    const host = String(cfg.host || '').trim();
    if (!host || !/^[a-zA-Z0-9.-]+$/.test(host)) errors.host = 'Enter the SMTP server name, for example smtp.example.com.';
    const port = Number(cfg.port);
    if (
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      (!privateNetworkAllowed() && !ALLOWED_SMTP_PORTS.includes(port))
    ) {
      errors.port = `Use one of the SMTP ports ${ALLOWED_SMTP_PORTS.join(', ')} (usually 465 or 587).`;
    }
    if (!['SSL_TLS', 'STARTTLS'].includes(cfg.encryption)) errors.encryption = 'Choose SSL/TLS or STARTTLS. Unencrypted SMTP is not allowed.';
    if (!EMAIL_RE.test(String(cfg.senderEmail || ''))) errors.senderEmail = 'Enter a valid sender email address.';
    if (cfg.replyTo && !EMAIL_RE.test(String(cfg.replyTo))) errors.replyTo = 'Enter a valid reply-to address or leave it empty.';
    if (String(cfg.senderName || '').length > 80) errors.senderName = 'Keep the sender name under 80 characters.';
    if (/[\r\n<>"]/.test(String(cfg.senderName || ''))) errors.senderName = 'The sender name cannot contain line breaks, quotes or angle brackets.';
    if (Object.keys(errors).length) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Check the highlighted SMTP settings.', fieldIssues: fieldIssues(errors) });
    }
    if (!errors.host) {
      try {
        await assertPublicHost(host);
      } catch (err) {
        if (err instanceof NetGuardError) {
          throw new BadRequestException({ code: err.code, message: err.message, fieldIssues: fieldIssues({ host: err.message }) });
        }
        throw err;
      }
    }
  }

  runtimeConfig(c: IntegrationConnection): SmtpConnectionConfig {
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    const creds = this.core.open(c);
    return {
      host: String(cfg.host || ''),
      port: Number(cfg.port || 587),
      username: cfg.username || undefined,
      password: creds.password || undefined,
      encryptionMode: (cfg.encryption || 'STARTTLS') as SmtpEncryptionMode,
      senderEmail: String(cfg.senderEmail || ''),
      senderName: cfg.senderName || undefined,
      replyToEmail: cfg.replyTo || undefined,
      timeoutMs: 15_000,
      rejectUnauthorized: !isLocalRuntime() || process.env.INTEGRATIONS_SMTP_ALLOW_SELF_SIGNED !== 'true',
    };
  }

  async save(actor: HubActor & { userId: string }, workspaceId: string, input: SmtpSettingsInput, connectionId?: string) {
    await this.core.assert(actor.userId, workspaceId, 'integrations.manage');
    await this.core.assertAvailable('SMTP', workspaceId);
    let existing: IntegrationConnection | null = null;
    if (connectionId) {
      existing = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'manage');
      if (existing.providerKey !== 'SMTP') throw new BadRequestException({ code: 'WRONG_PROVIDER', message: 'Not an SMTP connection.' });
    } else {
      const live = await this.prisma.integrationConnection.findFirst({
        where: { workspaceId, providerKey: 'SMTP', scope: 'WORKSPACE', status: { not: 'DISCONNECTED' } },
      });
      if (live) throw new ConflictException({ code: 'ALREADY_CONNECTED', message: 'This workspace already has an SMTP connection. Edit it instead.' });
    }
    const current = existing ? parseJson<Record<string, any>>(existing.configJson, {}) : {};
    const next = {
      host: (input.host ?? current.host ?? '').trim(),
      port: Number(input.port ?? current.port ?? 587),
      encryption: input.encryption ?? current.encryption ?? 'STARTTLS',
      username: (input.username ?? current.username ?? '').trim(),
      senderName: (input.senderName ?? current.senderName ?? '').trim(),
      senderEmail: (input.senderEmail ?? current.senderEmail ?? '').trim().toLowerCase(),
      replyTo: input.replyTo === null ? '' : (input.replyTo ?? current.replyTo ?? '').trim(),
      fallbackToPlatform: input.fallbackToPlatform ?? current.fallbackToPlatform ?? true,
    };
    await this.validate(next);

    const row =
      existing ||
      (await this.prisma.integrationConnection.create({
        data: { scope: 'WORKSPACE', providerKey: 'SMTP', workspaceId, name: input.name?.trim() || 'Workspace email', status: 'PENDING', createdBy: actor.userId },
      }));
    const creds = this.core.mergeCredentials(existing ? this.core.open(existing) : {}, { password: input.password });
    const { sealed, hints } = this.core.seal(row.id, creds);
    const changedTransport =
      !existing || ['host', 'port', 'encryption', 'username', 'senderEmail'].some((k) => (current as any)[k] !== (next as any)[k]) || input.password !== undefined;
    const updated = await this.prisma.integrationConnection.update({
      where: { id: row.id },
      data: {
        name: input.name?.trim() || row.name,
        configJson: JSON.stringify(next),
        credentialsEncrypted: sealed,
        credentialHintsJson: hints,
        credentialVersion: input.password !== undefined && existing ? { increment: 1 } : undefined,
        externalAccount: next.senderEmail,
        // New transport settings must pass a test before mail is routed through them
        status: changedTransport ? 'PENDING' : row.status,
        updatedBy: actor.userId,
      },
    });
    await this.core.log({
      connection: updated,
      actor,
      action: existing ? 'CONFIG_UPDATED' : 'CREATED',
      summary: existing ? 'SMTP settings changed' : `SMTP connection added for ${next.senderEmail}`,
      detail: { ...next, passwordChanged: input.password !== undefined },
    });
    return this.connections.toSafe(updated);
  }

  async testConnection(c: IntegrationConnection) {
    const cfg = this.runtimeConfig(c);
    try {
      cfg.connectAddress = await vettedAddress(cfg);
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
    const res = await this.smtp.testConnection(cfg);
    await this.core.countUsage(c, 'API_CALL', res.ok);
    if (res.ok && c.isEnabled) {
      await this.prisma.integrationConnection.update({ where: { id: c.id }, data: { status: 'CONNECTED' } });
    }
    return {
      ok: res.ok,
      message: res.ok ? `Connected to ${cfg.host}:${cfg.port} and signed in.` : res.message,
      detail: { latencyMs: res.latencyMs, capabilities: res.capabilities, errorCategory: res.errorCategory },
    };
  }

  async sendTest(actor: HubActor & { userId: string }, workspaceId: string, connectionId: string, to: string) {
    const c = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'manage');
    if (!EMAIL_RE.test(String(to || ''))) throw new BadRequestException({ code: 'INVALID_EMAIL', message: 'Enter a valid recipient address.' });
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
    const started = Date.now();
    const res = await this.send(c, {
      to,
      subject: `Test email from ${ws?.name || 'your workspace'}`,
      text: `This is a test email sent through your own SMTP server for ${ws?.name || 'your workspace'} on Intellix.Bot.\n\nIf you received it, workspace emails will be delivered from this address.`,
      html: `<p>This is a test email sent through your own SMTP server for <strong>${escapeHtml(ws?.name || 'your workspace')}</strong> on Intellix.Bot.</p><p>If you received it, workspace emails will be delivered from this address.</p>`,
    }, { workspaceId, source: 'TEST' });
    await this.core.markHealth(c.id, res.success, res.errorMessage || null, res.success && c.isEnabled ? { status: 'CONNECTED' } : {});
    await this.core.log({
      connection: c,
      actor,
      action: 'TEST_EMAIL',
      status: res.success ? 'SUCCESS' : 'FAILED',
      summary: res.success ? `Test email accepted by the server for ${maskTo(to)}` : `Test email failed: ${res.errorMessage}`,
      durationMs: Date.now() - started,
    });
    return { ok: res.success, message: res.success ? 'Your server accepted the test email.' : res.errorMessage, responseCode: res.smtpResponseCode || null };
  }

  /** Sends one message and writes the message log. */
  async send(c: IntegrationConnection, mail: { to: string; subject: string; text: string; html?: string; headers?: Record<string, string> }, meta: { workspaceId: string; source: string; deliveryId?: string | null }) {
    const cfg = this.runtimeConfig(c);
    let res;
    try {
      cfg.connectAddress = await vettedAddress(cfg);
      res = await this.smtp.sendEmail(cfg, mail);
    } catch (err: any) {
      res = { success: false, status: 'CONFIGURATION_ERROR' as const, errorCategory: 'CONFIG' as const, errorMessage: sanitizeIntegrationError(err) };
    }
    await this.core.countUsage(c, res.success ? 'MESSAGE_SENT' : 'MESSAGE_FAILED', res.success);
    await this.prisma.integrationMessageLog
      .create({
        data: {
          connectionId: c.id,
          workspaceId: meta.workspaceId,
          channel: 'EMAIL',
          route: 'WORKSPACE',
          source: meta.source,
          deliveryId: meta.deliveryId || null,
          recipientMasked: maskTo(mail.to),
          subject: mail.subject.slice(0, 200),
          status: res.success ? 'ACCEPTED' : 'FAILED',
          providerMessageId: res.providerMessageId || null,
          errorCode: res.success ? null : res.smtpResponseCode ? `SMTP_${res.smtpResponseCode}` : res.errorCategory || 'SMTP_ERROR',
          errorMessage: res.success ? null : (res.errorMessage || '').slice(0, 500),
        },
      })
      .catch(() => undefined);
    if (!res.success) await this.core.markHealth(c.id, false, res.errorMessage || 'SMTP send failed');
    else await this.core.markHealth(c.id, true);
    return res;
  }
}

/**
 * Checks the port and resolves the host once, refusing internal addresses, and returns the address the socket must
 * use. Connecting by name after the check would let a second DNS answer point at an internal host (DNS rebinding).
 */
export async function vettedAddress(
  cfg: Pick<SmtpConnectionConfig, 'host' | 'port'>,
): Promise<string | undefined> {
  // Local stand-in servers on random ports are allowed only with the development opt-in (never in production).
  if (!privateNetworkAllowed() && !ALLOWED_SMTP_PORTS.includes(Number(cfg.port))) {
    throw new NetGuardError(
      'PORT_NOT_ALLOWED',
      `SMTP port ${cfg.port} is not allowed. Use ${ALLOWED_SMTP_PORTS.join(', ')}.`,
    );
  }
  const addresses = await assertPublicHost(cfg.host);
  // Local development opt-in: the guard did not resolve the name, so connect by name.
  if (privateNetworkAllowed()) return undefined;
  return addresses[0];
}

function maskTo(email: string) {
  const [u, d] = String(email).split('@');
  return d ? `${u.slice(0, 2)}•••@${d}` : '•••';
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string);
}
