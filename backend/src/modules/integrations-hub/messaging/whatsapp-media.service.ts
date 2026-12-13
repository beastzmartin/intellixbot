import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../core/database/prisma.service';
import { sniffAudioFormat, wavDurationSeconds } from '../../ai/core/audio';
import { estimateAudioSeconds } from '../../ai/core/pricing';
import { guardedFetch, NetGuardError, privateNetworkAllowed } from '../core/net-guard';
import { AssistantChannelContext } from './whatsapp-assistant.types';
import { WhatsAppAssistantPolicyService } from './whatsapp-assistant-policy.service';
import { WhatsAppCloudService } from './whatsapp-cloud.service';

export type MediaFailure =
  'TRANSIENT' | 'EXPIRED' | 'UNSUPPORTED' | 'TOO_LARGE' | 'TOO_LONG' | 'REFUSED' | 'CONFIG';

/** `detail` holds codes and host names for operators, never tokens, URLs or message content. */
export class MediaError extends Error {
  constructor(
    readonly failure: MediaFailure,
    detail: string,
  ) {
    super(detail);
  }
}

/** Where Meta serves message media from. */
const META_MEDIA_HOSTS = ['lookaside.fbsbx.com'];
const MEDIA_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** Exact length of an Ogg Opus recording (WhatsApp voice notes): last granule position at 48 kHz, less pre-skip. */
export function oggOpusDurationSeconds(buf: Buffer): number | null {
  const head = buf.indexOf('OpusHead', 0, 'latin1');
  if (sniffAudioFormat(buf) !== 'ogg' || head < 0 || head + 12 > buf.length) return null;
  const preSkip = buf.readUInt16LE(head + 10);
  for (
    let i = buf.lastIndexOf('OggS', undefined, 'latin1');
    i >= 0;
    i = i > 0 ? buf.lastIndexOf('OggS', i - 1, 'latin1') : -1
  ) {
    if (i + 14 > buf.length) continue;
    const granule = buf.readBigInt64LE(i + 6);
    if (granule >= 0n) return Math.max(0, Number(granule) - preSkip) / 48_000;
  }
  return null;
}

/**
 * Downloads a voice note with the credentials of the number that received it. A workspace number uses only its own
 * connection's token; there is no fallback to the platform token. Tokens are sent only to the provider and the
 * known media hosts, over HTTPS, without redirects, within size and time limits. Nothing is written to disk.
 */
@Injectable()
export class WhatsAppMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly policy: WhatsAppAssistantPolicyService,
    private readonly cloud: WhatsAppCloudService,
  ) {}

  async fetchVoice(channel: AssistantChannelContext, mediaId: string): Promise<Buffer> {
    if (!this.policy.voiceEnabled(channel.kind)) throw new MediaError('CONFIG', 'VOICE_DISABLED');
    if (!MEDIA_ID_RE.test(mediaId)) throw new MediaError('REFUSED', 'INVALID_MEDIA_ID');
    const limits = this.policy.audioLimits();
    const { meta, accessToken, hosts } =
      channel.kind === 'PLATFORM'
        ? await this.platformLookup(mediaId)
        : await this.workspaceLookup(channel, mediaId);

    if (meta?.id && String(meta.id) !== mediaId)
      throw new MediaError('REFUSED', 'MEDIA_ID_MISMATCH');
    if (typeof meta?.mime_type === 'string' && !meta.mime_type.toLowerCase().startsWith('audio/')) {
      throw new MediaError('UNSUPPORTED', 'NOT_AUDIO');
    }
    if (Number(meta?.file_size) > limits.maxBytes) throw new MediaError('TOO_LARGE', 'FILE_SIZE');
    if (typeof meta?.url !== 'string' || !meta.url) throw new MediaError('EXPIRED', 'NO_MEDIA_URL');

    const buffer = await this.download(
      meta.url,
      accessToken,
      [...hosts, ...limits.extraHosts],
      limits.maxBytes,
    );
    const format = sniffAudioFormat(buffer);
    if (!format) throw new MediaError('UNSUPPORTED', 'UNKNOWN_FORMAT');
    const seconds =
      oggOpusDurationSeconds(buffer) ??
      wavDurationSeconds(buffer) ??
      estimateAudioSeconds(buffer.length, format);
    if (seconds > limits.maxSeconds)
      throw new MediaError('TOO_LONG', `SECONDS_${Math.round(seconds)}`);
    return buffer;
  }

  private async platformLookup(mediaId: string) {
    const accessToken = this.config.get<string>('intellix.accessToken', '').trim();
    const base = this.config.get<string>('intellix.apiUrl', '').replace(/\/+$/, '');
    const version = this.config.get<string>('intellix.apiVersion', 'v19.0');
    if (!accessToken || !base) throw new MediaError('CONFIG', 'PLATFORM_TOKEN_MISSING');
    const res = await this.guard(() =>
      guardedFetch(`${base}/${version}/${mediaId}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        timeoutMs: 10_000,
        maxBytes: 64 * 1024,
      }),
    );
    if (!res.ok) {
      res.abort();
      throw this.httpError(res.status, 'LOOKUP');
    }
    const meta = await this.guard(() => res.json<any>());
    return { meta, accessToken, hosts: [new URL(base).hostname, ...META_MEDIA_HOSTS] };
  }

  private async workspaceLookup(
    channel: Extract<AssistantChannelContext, { kind: 'WORKSPACE' }>,
    mediaId: string,
  ) {
    const c = await this.prisma.integrationConnection.findUnique({
      where: { id: channel.connectionId },
    });
    if (
      !c ||
      c.providerKey !== 'WHATSAPP_CLOUD' ||
      c.workspaceId !== channel.workspaceId ||
      !c.isEnabled ||
      c.status !== 'CONNECTED'
    ) {
      throw new MediaError('CONFIG', 'CONNECTION_UNAVAILABLE');
    }
    try {
      const { meta, accessToken } = await this.cloud.mediaLookup(c, mediaId);
      return { meta, accessToken, hosts: META_MEDIA_HOSTS };
    } catch (err: any) {
      throw this.httpError(Number(err?.status) || 0, 'LOOKUP');
    }
  }

  private async download(
    rawUrl: string,
    accessToken: string,
    hosts: string[],
    maxBytes: number,
  ): Promise<Buffer> {
    let host: string;
    try {
      host = new URL(rawUrl).hostname.toLowerCase();
    } catch {
      throw new MediaError('REFUSED', 'INVALID_MEDIA_URL');
    }
    // Local development stand-ins only; privateNetworkAllowed() is always false in production
    if (!hosts.includes(host) && !privateNetworkAllowed())
      throw new MediaError('REFUSED', `MEDIA_HOST:${host}`.slice(0, 120));
    const res = await this.guard(() =>
      guardedFetch(rawUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
        timeoutMs: 20_000,
        maxBytes,
      }),
    );
    if (!res.ok) {
      res.abort();
      throw this.httpError(res.status, 'DOWNLOAD');
    }
    const body = await this.guard(() => res.bytes());
    if (!body.length) throw new MediaError('UNSUPPORTED', 'EMPTY_FILE');
    return body;
  }

  private httpError(status: number, step: string): MediaError {
    if (status === 400 || status === 404 || status === 410)
      return new MediaError('EXPIRED', `${step}_${status}`);
    if (status === 401 || status === 403) return new MediaError('CONFIG', `${step}_${status}`);
    return new MediaError('TRANSIENT', `${step}_${status}`);
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err: any) {
      if (err instanceof NetGuardError) {
        if (err.code === 'RESPONSE_TOO_LARGE') throw new MediaError('TOO_LARGE', err.code);
        if (['TIMEOUT', 'NETWORK_ERROR', 'DNS_FAILED', 'INVALID_JSON'].includes(err.code))
          throw new MediaError('TRANSIENT', err.code);
        throw new MediaError('REFUSED', err.code);
      }
      // A body that stops half-way (timeout or reset) surfaces as a plain fetch error
      throw new MediaError('TRANSIENT', 'BODY_INTERRUPTED');
    }
  }
}
