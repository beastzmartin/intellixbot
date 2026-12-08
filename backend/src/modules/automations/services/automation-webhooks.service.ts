import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { triggerByKey } from '../domain/catalog';
import { WebhookField, normalizeDefinition } from '../domain/definition';
import { AutomationRuntimeService } from './automation-runtime.service';
import { API_PUBLIC_URL } from '../../integrations-hub/core/hub-util';

export const WEBHOOK_MAX_BYTES = 64 * 1024;
export const WEBHOOK_TOLERANCE_SECONDS = 300;
export const WEBHOOK_MAX_PER_MINUTE = 60;
const context = (id: string) => `automation-webhook:${id}`;

/** HMAC the sender computes: hex(HMAC-SHA256(secret, `${timestamp}.${rawBody}`)), sent as `sha256=<hex>`. */
export function signWebhook(secret: string, timestamp: string, raw: Buffer | string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex')}`;
}

/** Checks a payload against the fields the rule declared. Returns the variables or the problems. */
export function readWebhookPayload(
  payload: unknown,
  fields: WebhookField[],
): { vars: Record<string, unknown>; problems: string[] } {
  const problems: string[] = [];
  const vars: Record<string, unknown> = {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    return { vars, problems: ['The body must be a JSON object.'] };
  const p = payload as Record<string, unknown>;
  for (const f of fields) {
    const v = p[f.name];
    if (v === undefined || v === null || v === '') {
      if (f.required) problems.push(`"${f.name}" is required.`);
      continue;
    }
    if (f.type === 'number' && typeof v !== 'number')
      problems.push(`"${f.name}" must be a number.`);
    else if (f.type === 'boolean' && typeof v !== 'boolean')
      problems.push(`"${f.name}" must be true or false.`);
    else if (f.type === 'date' && (typeof v !== 'string' || Number.isNaN(Date.parse(v))))
      problems.push(`"${f.name}" must be a date.`);
    else if (f.type === 'text' && typeof v !== 'string') problems.push(`"${f.name}" must be text.`);
    else vars[`webhook.${f.name}`] = typeof v === 'string' ? v.slice(0, 2000) : v;
  }
  return { vars, problems };
}

/**
 * Incoming webhooks (Part 2). Each rule with the "Incoming webhook" trigger gets an endpoint with its own signing
 * secret (sealed at rest, shown once). A call must be signed, recent (replay window), small, match the declared
 * fields and stay under a per-minute rate; the same delivery twice starts one run.
 */
@Injectable()
export class AutomationWebhooksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secretBox: SecretBoxService,
    private readonly runtime: AutomationRuntimeService,
  ) {}

  /** Absolute when the server knows its public API address (API_PUBLIC_URL), as for WhatsApp webhooks. */
  publicUrl(id: string) {
    return `${API_PUBLIC_URL()}/webhooks/automations/${id}`;
  }

  async view(workspaceId: string, ruleId: string) {
    const h = await this.prisma.automationWebhook.findFirst({ where: { ruleId, workspaceId } });
    return h
      ? {
          id: h.id,
          url: this.publicUrl(h.id),
          secretHint: h.secretHint,
          isEnabled: h.isEnabled,
          lastReceivedAt: h.lastReceivedAt,
          rejectedCount: h.rejectedCount,
        }
      : null;
  }

  /** Creates the endpoint, or rotates its secret. The secret is returned only here. */
  async issue(workspaceId: string, ruleId: string, userId: string) {
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const existing = await this.prisma.automationWebhook.findFirst({
      where: { ruleId, workspaceId },
    });
    const id = existing?.id;
    const row = id
      ? await this.prisma.automationWebhook.update({
          where: { id },
          data: {
            secretSealed: this.secretBox.seal(secret, context(id)),
            secretHint: `…${secret.slice(-4)}`,
          },
        })
      : await (async () => {
          const created = await this.prisma.automationWebhook.create({
            data: {
              workspaceId,
              ruleId,
              secretSealed: 'pending',
              secretHint: `…${secret.slice(-4)}`,
              createdById: userId,
            },
          });
          return this.prisma.automationWebhook.update({
            where: { id: created.id },
            data: { secretSealed: this.secretBox.seal(secret, context(created.id)) },
          });
        })();
    return { id: row.id, url: this.publicUrl(row.id), secret, secretHint: row.secretHint };
  }

  async receive(
    id: string,
    raw: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>,
    now = new Date(),
  ) {
    const hook = await this.prisma.automationWebhook.findUnique({
      where: { id },
      include: { rule: true },
    });
    // Unknown, disabled, or rule not on: same answer, so the endpoint does not reveal which rules exist
    if (
      !hook ||
      !hook.isEnabled ||
      hook.rule.status !== 'ACTIVE' ||
      hook.rule.triggerKey !== 'webhook.received' ||
      !hook.rule.publishedVersionId
    ) {
      throw new NotFoundException({
        code: 'WEBHOOK_NOT_FOUND',
        message: 'No active automation listens here.',
      });
    }
    const reject = async (status: number, code: string, message: string): Promise<never> => {
      await this.prisma.automationWebhook
        .update({ where: { id }, data: { rejectedCount: { increment: 1 } } })
        .catch(() => undefined);
      throw new HttpException({ code, message }, status);
    };
    const h = (k: string) => {
      const v = headers[k];
      return Array.isArray(v) ? v[0] : v;
    };
    if (!raw || !raw.length)
      return reject(HttpStatus.BAD_REQUEST, 'WEBHOOK_EMPTY', 'The body is empty.');
    if (raw.length > WEBHOOK_MAX_BYTES)
      return reject(
        HttpStatus.PAYLOAD_TOO_LARGE,
        'WEBHOOK_TOO_LARGE',
        `The body is larger than ${WEBHOOK_MAX_BYTES / 1024} KB.`,
      );
    const ts = h('x-intellix-timestamp') || '';
    const sig = h('x-intellix-signature') || '';
    const tsNum = Number(ts);
    if (
      !Number.isInteger(tsNum) ||
      Math.abs(now.getTime() / 1000 - tsNum) > WEBHOOK_TOLERANCE_SECONDS
    ) {
      return reject(
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_STALE',
        'The timestamp is missing or more than 5 minutes off.',
      );
    }
    const secret = this.secretBox.open(hook.secretSealed, context(id));
    const expected = Buffer.from(signWebhook(secret, ts, raw));
    const given = Buffer.from(sig);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return reject(HttpStatus.UNAUTHORIZED, 'WEBHOOK_SIGNATURE', 'The signature does not match.');
    }
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      return reject(HttpStatus.BAD_REQUEST, 'WEBHOOK_JSON', 'The body is not JSON.');
    }
    const version = await this.prisma.automationRuleVersion.findUnique({
      where: { id: hook.rule.publishedVersionId },
    });
    const def = normalizeDefinition(version?.definition);
    const { vars, problems } = readWebhookPayload(payload, def.trigger.config?.webhookFields || []);
    if (problems.length)
      return reject(HttpStatus.UNPROCESSABLE_ENTITY, 'WEBHOOK_SCHEMA', problems.join(' '));
    const recent = await this.prisma.automationRun.count({
      where: { ruleId: hook.ruleId, createdAt: { gt: new Date(now.getTime() - 60_000) } },
    });
    if (recent >= WEBHOOK_MAX_PER_MINUTE)
      return reject(
        HttpStatus.TOO_MANY_REQUESTS,
        'WEBHOOK_RATE',
        `At most ${WEBHOOK_MAX_PER_MINUTE} calls per minute.`,
      );

    // Replays inside the window carry the same delivery id (or the same signed bytes): one run only
    const delivery =
      (h('x-intellix-delivery') || '').slice(0, 100) ||
      createHash('sha256').update(`${ts}.`).update(raw).digest('hex');
    const runId = await this.runtime.enqueue(hook.rule, triggerByKey.get('webhook.received')!, {
      dedupeKey: `webhook:${delivery}`,
      resourceId: null,
      extraVars: { ...vars, 'webhook.receivedAt': now.toISOString() },
      correlationId: delivery,
    });
    await this.prisma.automationWebhook.update({ where: { id }, data: { lastReceivedAt: now } });
    return { accepted: true, duplicate: runId === null, runId };
  }
}
