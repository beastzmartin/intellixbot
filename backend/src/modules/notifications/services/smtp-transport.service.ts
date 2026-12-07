import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import * as net from 'net';
import * as tls from 'tls';
import { sanitizeIntegrationError } from '../../integrations/integration-crypto.util';

export type SmtpEncryptionMode = 'SSL_TLS' | 'STARTTLS' | 'NONE';

export interface SmtpConnectionConfig {
  host: string;
  port: number;
  username?: string;
  password?: string;
  encryptionMode: SmtpEncryptionMode;
  senderEmail: string;
  senderName?: string;
  replyToEmail?: string;
  timeoutMs?: number;
  rejectUnauthorized?: boolean;
  /**
   * Address to open the TCP connection to, already checked by the outbound network guard. The TLS certificate is
   * still verified against `host`. Set for customer-owned servers so a second DNS answer cannot redirect the
   * connection to an internal address after the check (DNS rebinding).
   */
  connectAddress?: string;
}

export interface SmtpMailMessage {
  to: string;
  subject: string;
  html?: string;
  text: string;
  headers?: Record<string, string>;
}

export interface SmtpSendResult {
  success: boolean;
  /**
   * SMTP_ACCEPTED means the remote SMTP server returned 250 OK for DATA.
   * It explicitly does NOT assert end-recipient inbox delivery (RFC 5321).
   * TIMEOUT means the outcome is unknown: the message body was handed to the server and the connection then timed
   * out or dropped before a reply, so the server may have accepted it. Resending could duplicate the message.
   * A timeout before the body was sent is reported as FAILED (errorCategory TIMEOUT), which is safe to retry.
   */
  status: 'ACCEPTED' | 'FAILED' | 'TIMEOUT' | 'CONFIGURATION_ERROR';
  providerMessageId?: string;
  smtpResponseCode?: string;
  smtpResponseText?: string;
  errorCategory?: 'CONFIG' | 'AUTH' | 'NETWORK' | 'TIMEOUT' | 'PROVIDER_REJECTED';
  errorMessage?: string;
}

interface SmtpReply {
  code: number;
  lines: string[];
  raw: string;
}

/**
 * Pure Node.js RFC 5321 / 5322 / 4954 / 3207 SMTP Transport Client.
 * Zero external dependencies; never leaks credentials in logs or errors.
 */
@Injectable()
export class SmtpTransportService {
  private readonly logger = new Logger(SmtpTransportService.name);

  validateConfig(cfg: Partial<SmtpConnectionConfig>): { valid: boolean; missing: string[] } {
    const missing: string[] = [];
    if (!cfg.host?.trim()) missing.push('host');
    if (!cfg.port || !Number.isFinite(Number(cfg.port))) missing.push('port');
    if (!cfg.senderEmail?.trim()) missing.push('senderEmail');
    return { valid: missing.length === 0, missing };
  }

  async testConnection(cfg: SmtpConnectionConfig): Promise<{
    ok: boolean;
    message: string;
    capabilities?: string[];
    latencyMs: number;
    errorCategory?: string;
  }> {
    const started = Date.now();
    const v = this.validateConfig(cfg);
    if (!v.valid) {
      return {
        ok: false,
        message: `Missing required SMTP fields: ${v.missing.join(', ')}`,
        latencyMs: Date.now() - started,
        errorCategory: 'CONFIG',
      };
    }

    let client: SmtpSocketSession | null = null;
    try {
      client = new SmtpSocketSession(cfg);
      const capabilities = await client.connectAndAuthenticate();
      await client.sendCommand('NOOP', [250]);
      await client.quit();
      return {
        ok: true,
        message: `SMTP connection & authentication verified (${cfg.host}:${cfg.port}, ${cfg.encryptionMode}).`,
        capabilities,
        latencyMs: Date.now() - started,
      };
    } catch (err: any) {
      const safe = sanitizeIntegrationError(err, [cfg.password]);
      return {
        ok: false,
        message: safe,
        latencyMs: Date.now() - started,
        errorCategory: err?.errorCategory || 'NETWORK',
      };
    } finally {
      client?.destroy();
    }
  }

  async sendEmail(cfg: SmtpConnectionConfig, mail: SmtpMailMessage): Promise<SmtpSendResult> {
    const v = this.validateConfig(cfg);
    if (!v.valid) {
      return {
        success: false,
        status: 'CONFIGURATION_ERROR',
        errorCategory: 'CONFIG',
        errorMessage: `SMTP configuration incomplete: ${v.missing.join(', ')}`,
      };
    }

    if (!mail.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail.to.trim())) {
      return {
        success: false,
        status: 'FAILED',
        errorCategory: 'PROVIDER_REJECTED',
        errorMessage: 'Invalid recipient email address.',
      };
    }

    let client: SmtpSocketSession | null = null;
    let bodySent = false;
    try {
      client = new SmtpSocketSession(cfg);
      await client.connectAndAuthenticate();

      const envelopeFrom = this.extractAddress(cfg.senderEmail);
      const envelopeTo = this.extractAddress(mail.to);
      await client.sendCommand(`MAIL FROM:<${envelopeFrom}>`, [250]);
      await client.sendCommand(`RCPT TO:<${envelopeTo}>`, [250, 251]);
      await client.sendCommand('DATA', [354]);

      const domain = envelopeFrom.split('@')[1] || 'localhost';
      const messageId = `<${crypto.randomUUID()}@${domain}>`;
      const rawMime = this.buildMimeMessage(cfg, mail, messageId);
      bodySent = true;
      const reply = await client.sendDataBlock(rawMime);
      // The server has answered 250: accepted. A failure while saying goodbye must not turn this into an error.
      await client.quit().catch(() => undefined);

      return {
        success: true,
        status: 'ACCEPTED',
        providerMessageId: messageId,
        smtpResponseCode: String(reply.code),
        smtpResponseText: reply.raw.slice(0, 240),
      };
    } catch (err: any) {
      const safe = sanitizeIntegrationError(err, [cfg.password]);
      // An SMTP reply code after the body is a definite answer (for example 552 or 554). No reply at all means the
      // server may have queued the message: the outcome is unknown and the caller must not resend blindly.
      const ambiguous = bodySent && !err?.smtpCode;
      this.logger.warn(`SMTP send error to ${cfg.host}:${cfg.port} — ${safe}`);
      return {
        success: false,
        status: ambiguous ? 'TIMEOUT' : 'FAILED',
        smtpResponseCode: err?.smtpCode ? String(err.smtpCode) : undefined,
        errorCategory: err?.errorCategory || 'NETWORK',
        errorMessage: safe,
      };
    } finally {
      client?.destroy();
    }
  }

  private extractAddress(raw: string): string {
    const match = raw.match(/<([^>]+)>/);
    return (match ? match[1] : raw).trim().replace(/[\r\n]/g, '');
  }

  private encodeHeaderValue(val: string): string {
    const cleaned = val.replace(/[\r\n]+/g, ' ').trim();
    if (/^[\x20-\x7E]*$/.test(cleaned)) return cleaned;
    return `=?UTF-8?B?${Buffer.from(cleaned, 'utf8').toString('base64')}?=`;
  }

  private formatFromHeader(email: string, displayName?: string): string {
    const addr = this.extractAddress(email);
    if (!displayName?.trim()) return addr;
    const safeName = displayName.replace(/[\r\n"<>]/g, '').trim();
    return `${this.encodeHeaderValue(safeName)} <${addr}>`;
  }

  private chunkBase64(input: string): string {
    const b64 = Buffer.from(input, 'utf8').toString('base64');
    return b64.match(/.{1,76}/g)?.join('\r\n') || '';
  }

  private buildMimeMessage(cfg: SmtpConnectionConfig, mail: SmtpMailMessage, messageId: string): string {
    const boundary = `----=_Part_${crypto.randomBytes(12).toString('hex')}`;
    const headers: string[] = [
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: ${messageId}`,
      `From: ${this.formatFromHeader(cfg.senderEmail, cfg.senderName)}`,
      `To: ${this.extractAddress(mail.to)}`,
      `Subject: ${this.encodeHeaderValue(mail.subject)}`,
      `MIME-Version: 1.0`,
    ];

    if (cfg.replyToEmail?.trim()) {
      headers.push(`Reply-To: ${this.extractAddress(cfg.replyToEmail)}`);
    }
    if (mail.headers) {
      for (const [k, v] of Object.entries(mail.headers)) {
        if (k && v) {
          headers.push(`${k.replace(/[\r\n:]/g, '')}: ${v.replace(/[\r\n]/g, ' ')}`);
        }
      }
    }

    if (mail.html) {
      headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
      return [
        headers.join('\r\n'),
        '',
        `--${boundary}`,
        'Content-Type: text/plain; charset="utf-8"',
        'Content-Transfer-Encoding: base64',
        '',
        this.chunkBase64(mail.text || ''),
        '',
        `--${boundary}`,
        'Content-Type: text/html; charset="utf-8"',
        'Content-Transfer-Encoding: base64',
        '',
        this.chunkBase64(mail.html),
        '',
        `--${boundary}--`,
        '',
      ].join('\r\n');
    }

    headers.push('Content-Type: text/plain; charset="utf-8"');
    headers.push('Content-Transfer-Encoding: base64');
    return [headers.join('\r\n'), '', this.chunkBase64(mail.text || ''), ''].join('\r\n');
  }
}

class SmtpSocketSession {
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer = '';
  private readonly timeoutMs: number;

  constructor(private readonly cfg: SmtpConnectionConfig) {
    this.timeoutMs = Math.max(2000, Math.min(60000, Number(cfg.timeoutMs || 10000)));
  }

  async connectAndAuthenticate(): Promise<string[]> {
    this.socket = await this.openSocket();
    await this.expectReply([220]);

    const heloHost = 'atmp.local';
    let ehlo = await this.sendCommand(`EHLO ${heloHost}`, [250]);
    const parseCaps = (lines: string[]) =>
      lines.slice(1).map((l) => l.replace(/^\d{3}[ -]/, '').trim().toUpperCase());
    let capabilities = parseCaps(ehlo.lines);

    if (this.cfg.encryptionMode === 'STARTTLS') {
      const supportsStartTls = capabilities.some((c) => c.startsWith('STARTTLS'));
      if (!supportsStartTls) {
        throw this.smtpError('SMTP server does not advertise STARTTLS.', 'CONFIG');
      }
      await this.sendCommand('STARTTLS', [220]);
      this.socket = await this.upgradeToTls(this.socket as net.Socket);
      ehlo = await this.sendCommand(`EHLO ${heloHost}`, [250]);
      capabilities = parseCaps(ehlo.lines);
    }

    const user = this.cfg.username?.trim();
    const pass = this.cfg.password;
    if (user && pass) {
      const authLine = capabilities.find((c) => c.startsWith('AUTH')) || '';
      if (authLine.includes('PLAIN')) {
        const token = Buffer.from(`\0${user}\0${pass}`, 'utf8').toString('base64');
        await this.sendCommand(`AUTH PLAIN ${token}`, [235]);
      } else {
        await this.sendCommand('AUTH LOGIN', [334]);
        await this.sendCommand(Buffer.from(user, 'utf8').toString('base64'), [334]);
        await this.sendCommand(Buffer.from(pass, 'utf8').toString('base64'), [235]);
      }
    }

    return capabilities;
  }

  async sendCommand(cmd: string, expectedCodes: number[]): Promise<SmtpReply> {
    if (!this.socket || this.socket.destroyed) {
      throw this.smtpError('SMTP socket is closed.', 'NETWORK');
    }
    this.socket.write(`${cmd}\r\n`);
    return this.expectReply(expectedCodes, cmd.startsWith('AUTH') ? 'AUTH' : undefined);
  }

  async sendDataBlock(rawMime: string): Promise<SmtpReply> {
    if (!this.socket || this.socket.destroyed) {
      throw this.smtpError('SMTP socket is closed.', 'NETWORK');
    }
    // RFC 5321 transparency: dot-stuff lines starting with '.'
    const stuffed = rawMime.replace(/^\./gm, '..');
    this.socket.write(`${stuffed}\r\n.\r\n`);
    return this.expectReply([250]);
  }

  async quit(): Promise<void> {
    try {
      if (this.socket && !this.socket.destroyed) {
        this.socket.write('QUIT\r\n');
        await this.expectReply([221, 250]).catch(() => null);
      }
    } finally {
      this.destroy();
    }
  }

  destroy(): void {
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }
    this.socket = null;
  }

  /** The vetted address when one was supplied, otherwise the configured host name. */
  private connectHost(): string {
    return (this.cfg.connectAddress || this.cfg.host).trim();
  }

  private openSocket(): Promise<net.Socket | tls.TLSSocket> {
    return new Promise((resolve, reject) => {
      const rejectUnauth = this.cfg.rejectUnauthorized !== false;
      const onTimeout = () => {
        sock.destroy();
        reject(this.smtpError(`SMTP connection timed out after ${this.timeoutMs}ms`, 'TIMEOUT'));
      };

      const sock =
        this.cfg.encryptionMode === 'SSL_TLS'
          ? tls.connect(
              {
                host: this.connectHost(),
                port: Number(this.cfg.port),
                servername: this.cfg.host.trim(),
                rejectUnauthorized: rejectUnauth,
              },
              () => {
                sock.setTimeout(this.timeoutMs);
                resolve(sock);
              },
            )
          : net.createConnection(
              {
                host: this.connectHost(),
                port: Number(this.cfg.port),
              },
              () => {
                sock.setTimeout(this.timeoutMs);
                resolve(sock);
              },
            );

      sock.setTimeout(this.timeoutMs, onTimeout);
      // Buffer any server greeting sent immediately upon TCP accept before expectReply attaches.
      sock.pause();
      sock.once('error', (err) => {
        reject(this.smtpError(err.message || 'SMTP network error', 'NETWORK'));
      });
    });
  }

  private upgradeToTls(plainSocket: net.Socket): Promise<tls.TLSSocket> {
    return new Promise((resolve, reject) => {
      const rejectUnauth = this.cfg.rejectUnauthorized !== false;
      const tlsSocket = tls.connect(
        {
          socket: plainSocket,
          servername: this.cfg.host.trim(),
          rejectUnauthorized: rejectUnauth,
        },
        () => {
          tlsSocket.setTimeout(this.timeoutMs);
          resolve(tlsSocket);
        },
      );
      tlsSocket.setTimeout(this.timeoutMs, () => {
        tlsSocket.destroy();
        reject(this.smtpError('SMTP STARTTLS handshake timed out', 'TIMEOUT'));
      });
      tlsSocket.once('error', (err) => {
        reject(this.smtpError(err.message || 'SMTP STARTTLS handshake failed', 'NETWORK'));
      });
    });
  }

  private expectReply(expectedCodes: number[], context?: 'AUTH'): Promise<SmtpReply> {
    return new Promise((resolve, reject) => {
      const sock = this.socket;
      if (!sock) return reject(this.smtpError('SMTP socket unavailable', 'NETWORK'));

      const lines: string[] = [];
      let settled = false;

      const cleanup = () => {
        sock.off('data', onData);
        sock.off('error', onError);
        sock.off('close', onClose);
        sock.off('timeout', onTimeout);
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const onError = (err: Error) => fail(this.smtpError(err.message, 'NETWORK'));
      const onClose = () => fail(this.smtpError('SMTP server closed connection unexpectedly', 'NETWORK'));
      const onTimeout = () =>
        fail(this.smtpError(`SMTP server response timed out after ${this.timeoutMs}ms`, 'TIMEOUT'));

      const processBuffer = () => {
        while (true) {
          const idx = this.buffer.indexOf('\n');
          if (idx === -1) break;
          const rawLine = this.buffer.slice(0, idx).replace(/\r$/, '');
          this.buffer = this.buffer.slice(idx + 1);
          if (!rawLine) continue;
          lines.push(rawLine);

          const m = rawLine.match(/^(\d{3})([ -])(.*)$/);
          if (!m) continue;
          const code = Number(m[1]);
          const sep = m[2];
          if (sep === ' ') {
            if (settled) return;
            settled = true;
            cleanup();
            const reply: SmtpReply = { code, lines, raw: lines.join('\n') };
            if (!expectedCodes.includes(code)) {
              const category =
                context === 'AUTH' || code === 535 || code === 534
                  ? 'AUTH'
                  : 'PROVIDER_REJECTED';
              const err = this.smtpError(
                `SMTP error ${code}: ${m[3] || reply.raw}`,
                category,
                code,
              );
              return reject(err);
            }
            return resolve(reply);
          }
        }
      };

      const onData = (chunk: Buffer) => {
        this.buffer += chunk.toString('utf8');
        processBuffer();
      };

      sock.on('data', onData);
      sock.resume();
      sock.once('error', onError);
      sock.once('close', onClose);
      sock.once('timeout', onTimeout);

      // Process any buffered bytes already read
      if (this.buffer.length > 0) processBuffer();
    });
  }

  private smtpError(
    message: string,
    errorCategory: 'CONFIG' | 'AUTH' | 'NETWORK' | 'TIMEOUT' | 'PROVIDER_REJECTED',
    smtpCode?: number,
  ) {
    const err: any = new Error(message);
    err.errorCategory = errorCategory;
    if (smtpCode) err.smtpCode = smtpCode;
    return err;
  }
}
