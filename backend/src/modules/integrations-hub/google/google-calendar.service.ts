import { BadRequestException, ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import type { IntegrationConnection, IntegrationJob } from '@prisma/client';
import { OutboxService } from '../../events/services/outbox.service';
import { PlatformIntegrationsService } from '../../integrations/platform-integrations.service';
import { ConnectionsService } from '../core/connections.service';
import { HubCoreService } from '../core/hub-core.service';
import { HubJobsService, PermanentJobError } from '../core/hub-jobs.service';
import { API_PUBLIC_URL, HubActor, WEB_URL, parseJson, pkcePair, randomToken, sanitizeIntegrationError, sha256 } from '../core/hub-util';
import {
  CalendarSyncSettings,
  ReadEvent,
  SyncTask,
  buildEvent,
  decide,
  eventChanges,
  eventIdFor,
  normalizeSettings,
  readEvent,
  taskInputFromEvent,
  validTimeZone,
} from './calendar-event.builder';
import * as google from './google-calendar.client';

const KIND_TASK = 'CALENDAR_SYNC_TASK';
const KIND_FULL = 'CALENDAR_FULL_RESYNC';
const KIND_IMPORT = 'CALENDAR_IMPORT';
const MAX_IMPORT_PAGES = 20;

type ImportOutcome = 'created' | 'updated' | 'unchanged' | 'skipped';
interface ImportResult {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  note?: string;
}
const MAX_FULL_RESYNC_TASKS = 1000;

interface OAuthClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/**
 * Personal Google Calendar sync. One connection per person; events go to a calendar the app creates
 * ("Intellix.Bot") and nothing else in the person's Google account is read or changed. It runs both ways on that
 * calendar: tasks are written as events, and events the person adds there become tasks assigned to them (title
 * and time edits in Google are copied back to the task).
 */
@Injectable()
export class GoogleCalendarService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GoogleCalendarService.name);
  private sweepTimer: NodeJS.Timeout | null = null;
  private sweeping = false;
  private importing = new Set<string>();

  constructor(
    private readonly core: HubCoreService,
    private readonly connections: ConnectionsService,
    private readonly jobs: HubJobsService,
    private readonly outbox: OutboxService,
    private readonly platformIntegrations: PlatformIntegrationsService,
    private readonly config: ConfigService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.jobs.register(KIND_TASK, (job, payload) => this.runTaskJob(job, payload));
    this.jobs.register(KIND_FULL, (job) => this.runFullJob(job));
    this.jobs.register(KIND_IMPORT, (job) => this.runImportJob(job));
    this.connections.registerHooks('GOOGLE_CALENDAR', {
      test: (c) => this.testConnection(c),
      disconnect: (c) => this.cleanupOnDisconnect(c),
      publicConfig: (cfg) => normalizeSettings(cfg),
    });
    this.outbox.subscribe('*', async (event) => {
      if (!event.eventType?.startsWith('task.') || event.resourceType !== 'task') return;
      await this.onTaskChanged(event.resourceId, event.workspaceId, event.data?.removedUserId).catch((err) =>
        this.logger.warn(`Calendar sync could not be queued for task ${event.resourceId}: ${err.message}`),
      );
    });
    if (process.env.NODE_ENV !== 'test') {
      this.sweepTimer = setInterval(() => void this.sweep(), 120_000);
      this.sweepTimer.unref?.();
    }
  }

  onModuleDestroy() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  private get prisma() {
    return this.core.prisma;
  }

  // ---- OAuth -------------------------------------------------------------------------------------------------

  /**
   * The Google Calendar OAuth client. Deliberately separate from Google sign-in: its own client ID, secret,
   * consent screen and redirect URI, stored encrypted as the GOOGLE_CALENDAR_OAUTH platform integration
   * (Super Admin > Integrations Hub), with GOOGLE_CALENDAR_CLIENT_ID / _SECRET as an environment fallback.
   */
  private async oauthClient(): Promise<OAuthClient & { source: 'PLATFORM' | 'ENVIRONMENT' | 'NONE' }> {
    const policy = await this.core.policy('GOOGLE_CALENDAR');
    const pcfg = this.core.policyConfig<{ redirectUri?: string }>(policy);
    const plat = await this.platformIntegrations.getInternalProvider('GOOGLE_CALENDAR_OAUTH').catch(() => null);
    const fromPlatform = Boolean(plat?.isEnabled && plat.isConfigured);
    const envId = String(process.env.GOOGLE_CALENDAR_CLIENT_ID || '').trim();
    const envSecret = String(process.env.GOOGLE_CALENDAR_CLIENT_SECRET || '').trim();
    const clientId = fromPlatform ? String(plat!.config.clientId || '').trim() : envId;
    const clientSecret = fromPlatform ? String(plat!.credentials.clientSecret || '').trim() : envSecret;
    const redirectUri = String(
      (fromPlatform && plat!.config.redirectUri) || pcfg.redirectUri || `${API_PUBLIC_URL()}/integrations/oauth/google-calendar/callback`,
    ).trim();
    const source = fromPlatform ? 'PLATFORM' : envId && envSecret ? 'ENVIRONMENT' : 'NONE';
    return { clientId, clientSecret, redirectUri, source };
  }

  async setupStatus() {
    const c = await this.oauthClient();
    return { configured: Boolean(c.clientId && c.clientSecret), redirectUri: c.redirectUri, source: c.source };
  }

  async startConnect(actor: HubActor & { userId: string }, returnPath?: string) {
    await this.core.assertAvailable('GOOGLE_CALENDAR', null);
    const client = await this.oauthClient();
    if (!client.clientId || !client.clientSecret) {
      throw new ServiceUnavailableException({
        code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
        message: 'Google Calendar is not set up on this platform yet. Ask the platform administrator to add the Google Calendar OAuth client.',
      });
    }
    const user = await this.prisma.user.findUnique({ where: { id: actor.userId }, select: { email: true } });
    const state = randomToken(32);
    const { verifier, challenge } = pkcePair();
    await this.prisma.integrationOAuthState.create({
      data: {
        stateHash: sha256(state),
        providerKey: 'GOOGLE_CALENDAR',
        userId: actor.userId,
        verifierEncrypted: this.core.sealString(verifier, `oauth-state:${sha256(state)}`),
        returnPath: safeReturnPath(returnPath),
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });
    await this.prisma.integrationOAuthState.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 3_600_000) } } });
    return {
      authorizeUrl: google.buildAuthorizeUrl({
        clientId: client.clientId,
        redirectUri: client.redirectUri,
        state,
        codeChallenge: challenge,
        loginHint: user?.email || undefined,
      }),
    };
  }

  /** Completes the Google consent. Always returns a web URL to send the browser to, with the outcome. */
  async completeConnect(params: { code?: string; state?: string; error?: string }): Promise<string> {
    const back = (path: string, q: Record<string, string>) => `${WEB_URL()}${path}?${new URLSearchParams(q).toString()}`;
    const fallbackPath = '/integrations/connected';
    if (!params.state) return back(fallbackPath, { provider: 'google-calendar', result: 'error', reason: 'missing_state' });
    const stateHash = sha256(params.state);
    const row = await this.prisma.integrationOAuthState.findUnique({ where: { stateHash } });
    const path = row?.returnPath || fallbackPath;
    if (!row || row.providerKey !== 'GOOGLE_CALENDAR' || row.usedAt || row.expiresAt < new Date()) {
      return back(path, { provider: 'google-calendar', result: 'error', reason: 'expired' });
    }
    // One use only, even if the code exchange fails
    const used = await this.prisma.integrationOAuthState.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (used.count === 0) return back(path, { provider: 'google-calendar', result: 'error', reason: 'expired' });
    if (params.error || !params.code) {
      return back(path, { provider: 'google-calendar', result: 'error', reason: params.error === 'access_denied' ? 'denied' : 'failed' });
    }
    const actor: HubActor = { userId: row.userId, label: 'Google consent' };
    try {
      await this.core.assertAvailable('GOOGLE_CALENDAR', null);
      const client = await this.oauthClient();
      const verifier = this.core.openString(row.verifierEncrypted || '', `oauth-state:${stateHash}`);
      const tokens = await google.exchangeCode({ clientId: client.clientId, clientSecret: client.clientSecret, redirectUri: client.redirectUri, code: params.code, verifier });
      if (!tokens.scope.split(/\s+/).includes(google.CALENDAR_SCOPE)) {
        await google.revokeToken(tokens.accessToken).catch(() => undefined);
        return back(path, { provider: 'google-calendar', result: 'error', reason: 'scope' });
      }
      if (!tokens.refreshToken) {
        return back(path, { provider: 'google-calendar', result: 'error', reason: 'no_refresh_token' });
      }
      const email = await google.fetchUserEmail(tokens.accessToken).catch(() => null);
      const user = await this.prisma.user.findUnique({ where: { id: row.userId }, select: { timezone: true } });
      const existing = await this.prisma.integrationConnection.findFirst({
        where: { scope: 'PERSONAL', userId: row.userId, providerKey: 'GOOGLE_CALENDAR', status: { not: 'DISCONNECTED' } },
      });
      const settings = normalizeSettings(existing ? parseJson(existing.configJson, {}) : {});
      const timeZone = validTimeZone(settings.timezone) || validTimeZone(user?.timezone) || 'UTC';

      let calendarId = settings.calendarId;
      // Reconnecting another Google account starts a fresh calendar
      const sameAccount = existing?.externalAccount && email && existing.externalAccount === email;
      if (calendarId && sameAccount) {
        try {
          await google.getCalendar(tokens.accessToken, calendarId);
        } catch {
          calendarId = undefined;
        }
      } else calendarId = undefined;
      if (!calendarId) {
        const created = await google.createCalendar(tokens.accessToken, {
          summary: 'Intellix.Bot',
          timeZone,
          description: 'Tasks assigned to you in Intellix.Bot. Managed automatically; changes here are replaced at the next sync.',
        });
        calendarId = created.id;
      }
      // Remembered so a later change of the OAuth client asks this person to reconnect
      const nextSettings = { ...settings, calendarId, calendarName: 'Intellix.Bot', oauthClientId: client.clientId };
      const connection =
        existing ||
        (await this.prisma.integrationConnection.create({
          data: {
            scope: 'PERSONAL',
            providerKey: 'GOOGLE_CALENDAR',
            userId: row.userId,
            name: 'Google Calendar',
            status: 'PENDING',
            createdBy: row.userId,
          },
        }));
      const { sealed, hints } = this.core.seal(connection.id, {
        oauthAccessToken: tokens.accessToken,
        oauthRefreshToken: tokens.refreshToken,
      });
      if (!sameAccount && existing) {
        // Event links pointed at the old account's calendar
        await this.prisma.calendarEventLink.deleteMany({ where: { connectionId: existing.id } });
      }
      await this.prisma.integrationConnection.update({
        where: { id: connection.id },
        data: {
          status: 'CONNECTED',
          isEnabled: true,
          externalAccount: email,
          configJson: JSON.stringify(nextSettings),
          credentialsEncrypted: sealed,
          credentialHintsJson: hints,
          credentialVersion: { increment: existing ? 1 : 0 },
          tokenExpiresAt: tokens.expiresAt,
          lastSuccessAt: new Date(),
          lastCheckedAt: new Date(),
          lastError: null,
          consecutiveFailures: 0,
          updatedBy: row.userId,
        },
      });
      await this.core.log({
        connection,
        actor,
        action: existing ? 'RECONNECTED' : 'CONNECTED',
        summary: `Google Calendar connected${email ? ` as ${email}` : ''}`,
        detail: { calendarCreated: !settings.calendarId || settings.calendarId !== calendarId },
      });
      await this.enqueueFull(connection.id, row.userId, 'Connected');
      await this.enqueueImport(connection.id, row.userId, 5_000);
      return back(path, { provider: 'google-calendar', result: 'connected' });
    } catch (err: any) {
      const message = sanitizeIntegrationError(err);
      await this.core.log({ providerKey: 'GOOGLE_CALENDAR', actor, action: 'CONNECT_FAILED', status: 'FAILED', summary: `Google Calendar connection failed: ${message}` });
      return back(path, { provider: 'google-calendar', result: 'error', reason: 'failed' });
    }
  }

  /** Returns a valid access token, refreshing it when it expires within a minute. */
  private async accessToken(connection: IntegrationConnection): Promise<string> {
    const creds = this.core.open(connection);
    if (!creds.oauthRefreshToken) {
      await this.markNeedsReauth(connection, 'The Google authorization is missing. Reconnect Google Calendar.');
      throw new PermanentJobError('Google Calendar needs to be reconnected.');
    }
    const client = await this.oauthClient();
    const madeWith = parseJson<Record<string, any>>(connection.configJson, {}).oauthClientId;
    if (!client.clientId || !client.clientSecret || (madeWith && madeWith !== client.clientId)) {
      await this.markNeedsReauth(
        connection,
        client.clientId ? 'The platform changed its Google Calendar app. Reconnect Google Calendar.' : 'Google Calendar is not set up on this platform any more.',
      );
      throw new PermanentJobError('The Google Calendar OAuth client changed or was removed.');
    }
    if (creds.oauthAccessToken && connection.tokenExpiresAt && connection.tokenExpiresAt.getTime() - Date.now() > 60_000) {
      return creds.oauthAccessToken;
    }
    try {
      const t = await google.refreshTokens({ clientId: client.clientId, clientSecret: client.clientSecret, refreshToken: creds.oauthRefreshToken });
      const { sealed, hints } = this.core.seal(connection.id, { oauthAccessToken: t.accessToken, oauthRefreshToken: t.refreshToken });
      await this.prisma.integrationConnection.update({
        where: { id: connection.id },
        data: { credentialsEncrypted: sealed, credentialHintsJson: hints, tokenExpiresAt: t.expiresAt },
      });
      connection.credentialsEncrypted = sealed;
      connection.tokenExpiresAt = t.expiresAt;
      await this.core.countUsage(connection, 'API_CALL');
      return t.accessToken;
    } catch (err) {
      if (err instanceof google.GoogleApiError && err.needsReauth) {
        await this.markNeedsReauth(connection, 'Google access was revoked or expired. Reconnect Google Calendar.');
        throw new PermanentJobError('Google access was revoked or expired.');
      }
      throw err;
    }
  }

  private async markNeedsReauth(connection: IntegrationConnection, message: string) {
    await this.prisma.integrationConnection.update({
      where: { id: connection.id },
      data: { status: 'NEEDS_REAUTH', lastError: message, lastErrorAt: new Date(), consecutiveFailures: { increment: 1 } },
    });
    await this.core.log({ connection, action: 'NEEDS_REAUTH', status: 'FAILED', summary: message });
  }

  // ---- settings, manual resync, test --------------------------------------------------------------------------

  async myConnection(userId: string) {
    const c = await this.prisma.integrationConnection.findFirst({
      where: { scope: 'PERSONAL', userId, providerKey: 'GOOGLE_CALENDAR', status: { not: 'DISCONNECTED' } },
    });
    if (!c) return null;
    const [synced, failed, pending] = await Promise.all([
      this.prisma.calendarEventLink.count({ where: { connectionId: c.id, status: 'SYNCED' } }),
      this.prisma.calendarEventLink.count({ where: { connectionId: c.id, status: 'FAILED' } }),
      this.prisma.integrationJob.count({ where: { connectionId: c.id, status: { in: ['PENDING', 'PROCESSING', 'FAILED'] } } }),
    ]);
    return { ...this.connections.toSafe(c), stats: { synced, failed, pending } };
  }

  async updateSettings(actor: HubActor & { userId: string }, connectionId: string, input: Partial<CalendarSyncSettings>) {
    const c = await this.connections.load(actor.userId, connectionId, 'manage');
    if (c.providerKey !== 'GOOGLE_CALENDAR') throw new BadRequestException({ code: 'WRONG_PROVIDER', message: 'Not a Google Calendar connection.' });
    const current = normalizeSettings(parseJson(c.configJson, {}));
    if (input.timezone !== undefined && input.timezone !== null && input.timezone !== '' && !validTimeZone(input.timezone)) {
      throw new BadRequestException({ code: 'INVALID_TIMEZONE', message: 'Choose a valid time zone, for example Asia/Kolkata.' });
    }
    // Workspaces in the filter must be ones the person belongs to
    if (input.workspaceIds?.length) {
      const memberOf = await this.activeWorkspaceIds(actor.userId);
      const foreign = input.workspaceIds.filter((w) => !memberOf.has(w));
      if (foreign.length) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'You can only sync workspaces you belong to.' });
    }
    if (input.importWorkspaceId) {
      const memberOf = await this.activeWorkspaceIds(actor.userId);
      if (!memberOf.has(input.importWorkspaceId)) {
        throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'New tasks from Google can only go to a workspace you belong to.' });
      }
    }
    const next = normalizeSettings({ ...current, ...input, calendarId: current.calendarId, calendarName: current.calendarName });
    const updated = await this.prisma.integrationConnection.update({
      where: { id: c.id },
      data: { configJson: JSON.stringify(next), updatedBy: actor.userId },
    });
    if (next.timezone !== current.timezone && current.calendarId && c.status === 'CONNECTED') {
      const token = await this.accessToken(c).catch(() => null);
      const tz = validTimeZone(next.timezone);
      if (token && tz) await google.patchCalendar(token, current.calendarId, { timeZone: tz }).catch(() => undefined);
    }
    await this.core.log({ connection: c, actor, action: 'CONFIG_UPDATED', summary: 'Calendar sync settings changed', detail: next });
    if (c.isEnabled && c.status === 'CONNECTED') {
      await this.enqueueFull(c.id, actor.userId, 'Settings changed');
      if (next.importFromGoogle) await this.enqueueImport(c.id, actor.userId, 3_000);
    }
    return this.connections.toSafe(updated);
  }

  async resync(actor: HubActor & { userId: string }, connectionId: string) {
    const c = await this.connections.load(actor.userId, connectionId, 'manage');
    if (c.status !== 'CONNECTED' || !c.isEnabled) {
      throw new ConflictException({ code: 'CONNECTION_NOT_ACTIVE', message: 'Reconnect or resume Google Calendar before syncing.' });
    }
    const job = await this.enqueueFull(c.id, actor.userId, 'Manual resync');
    if (normalizeSettings(parseJson(c.configJson, {})).importFromGoogle) await this.enqueueImport(c.id, actor.userId, 3_000);
    await this.core.log({ connection: c, actor, action: 'RESYNC_REQUESTED', status: 'INFO', summary: 'Manual resync requested' });
    return { jobId: job.id, status: job.status };
  }

  private async testConnection(c: IntegrationConnection) {
    const settings = normalizeSettings(parseJson(c.configJson, {}));
    try {
      const token = await this.accessToken(c);
      if (!settings.calendarId) return { ok: false, message: 'The Intellix.Bot calendar has not been created yet. Reconnect Google Calendar.' };
      const cal = await google.getCalendar(token, settings.calendarId);
      await this.core.countUsage(c, 'API_CALL');
      return { ok: true, message: `Connected to the "${cal?.summary || 'Intellix.Bot'}" calendar.` };
    } catch (err: any) {
      return { ok: false, message: sanitizeIntegrationError(err) };
    }
  }

  private async cleanupOnDisconnect(c: IntegrationConnection) {
    const settings = normalizeSettings(parseJson(c.configJson, {}));
    const creds = this.core.open(c);
    try {
      if (settings.removeCalendarOnDisconnect && settings.calendarId && creds.oauthRefreshToken) {
        const token = await this.accessToken(c);
        await google.deleteCalendar(token, settings.calendarId).catch((err) => {
          if (!(err instanceof google.GoogleApiError && (err.status === 404 || err.status === 410))) throw err;
        });
      }
    } finally {
      await this.prisma.calendarEventLink.deleteMany({ where: { connectionId: c.id } });
      // Revoking the refresh token also invalidates every access token issued from it
      const token = creds.oauthRefreshToken || creds.oauthAccessToken;
      if (token) await google.revokeToken(token).catch(() => undefined);
    }
  }

  // ---- change detection ---------------------------------------------------------------------------------------

  private async enqueueFull(connectionId: string, userId: string, reason: string) {
    return this.jobs.enqueue({ kind: KIND_FULL, connectionId, dedupeKey: `gcal-full:${connectionId}`, payload: { reason }, createdBy: userId });
  }

  private async enqueueImport(connectionId: string, userId: string | null, delayMs = 0) {
    return this.jobs.enqueue({ kind: KIND_IMPORT, connectionId, dedupeKey: `gcal-import:${connectionId}`, payload: {}, delayMs, maxAttempts: 3, createdBy: userId });
  }

  private async enqueueTask(connectionId: string, taskId: string, workspaceId: string | null, delayMs = 1500) {
    return this.jobs.enqueue({
      kind: KIND_TASK,
      connectionId,
      workspaceId,
      dedupeKey: `gcal-task:${connectionId}:${taskId}`,
      payload: { taskId },
      delayMs,
    });
  }

  /** Queues a sync for everyone who has, or had, this task on their calendar. */
  async onTaskChanged(taskId: string, workspaceId: string, removedUserId?: string) {
    const [assignees, links] = await Promise.all([
      this.prisma.taskAssignment.findMany({ where: { taskId }, select: { userId: true } }),
      this.prisma.calendarEventLink.findMany({ where: { taskId }, select: { connectionId: true } }),
    ]);
    const userIds = [...new Set([...assignees.map((a) => a.userId), ...(removedUserId ? [removedUserId] : [])])];
    const connections = userIds.length
      ? await this.prisma.integrationConnection.findMany({
          where: { scope: 'PERSONAL', providerKey: 'GOOGLE_CALENDAR', status: 'CONNECTED', isEnabled: true, userId: { in: userIds } },
          select: { id: true, configJson: true },
        })
      : [];
    const ids = new Set<string>();
    for (const c of connections) if (normalizeSettings(parseJson(c.configJson, {})).autoSync) ids.add(c.id);
    for (const l of links) ids.add(l.connectionId);
    for (const id of ids) await this.enqueueTask(id, taskId, workspaceId);
    return ids.size;
  }

  /**
   * Safety net for changes that did not produce an event (bulk edits, generated recurrences, deadlines that just
   * passed): compares stored links with the current task state and queues what differs.
   */
  async sweep(now = new Date()): Promise<number> {
    if (this.sweeping) return 0;
    this.sweeping = true;
    let queued = 0;
    try {
      const conns = await this.prisma.integrationConnection.findMany({
        where: { scope: 'PERSONAL', providerKey: 'GOOGLE_CALENDAR', status: 'CONNECTED', isEnabled: true },
        select: { id: true, userId: true, configJson: true, lastSyncAt: true },
        take: 500,
      });
      for (const c of conns) {
        const settings = normalizeSettings(parseJson(c.configJson, {}));
        if (!settings.autoSync || !c.userId) continue;
        const since = c.lastSyncAt || new Date(0);
        const changed = await this.prisma.task.findMany({
          where: { updatedAt: { gt: since }, dueDate: { not: null }, assignments: { some: { userId: c.userId } } },
          select: { id: true, workspaceId: true },
          take: 200,
        });
        const stale = await this.prisma.$queryRaw<Array<{ task_id: string; workspace_id: string }>>`
          SELECT l.task_id, l.workspace_id FROM calendar_event_links l
          LEFT JOIN tasks t ON t.id = l.task_id
          LEFT JOIN task_assignments a ON a.task_id = l.task_id AND a.user_id = ${c.userId}
          WHERE l.connection_id = ${c.id} AND l.status IN ('SYNCED', 'FAILED')
            AND (t.id IS NULL OR t.deleted_at IS NOT NULL OR t.is_archived OR a.id IS NULL
                 OR (t.due_date < ${now} AND (l.last_synced_at IS NULL OR l.last_synced_at < t.due_date))
                 OR (l.status = 'FAILED'))
          LIMIT 200`;
        for (const t of changed) {
          await this.enqueueTask(c.id, t.id, t.workspaceId, 0);
          queued++;
        }
        for (const t of stale) {
          await this.enqueueTask(c.id, t.task_id, t.workspace_id, 0);
          queued++;
        }
      }
      // Events added or edited in Google: polled here rather than queued, so idle checks leave no job rows
      for (const c of conns) {
        if (!normalizeSettings(parseJson(c.configJson, {})).importFromGoogle) continue;
        const live = await this.liveConnection(c.id);
        if (live) await this.importEvents(live).catch((err) => this.logger.warn(`Calendar import for ${c.id}: ${err.message}`));
      }
    } catch (err: any) {
      this.logger.warn(`Calendar sweep: ${err.message}`);
    } finally {
      this.sweeping = false;
    }
    return queued;
  }

  // ---- sync engine -------------------------------------------------------------------------------------------

  private async activeWorkspaceIds(userId: string): Promise<Set<string>> {
    const rows = await this.prisma.workspaceMembership.findMany({
      where: { userId, status: 'ACTIVE', workspace: { status: 'ACTIVE' } },
      select: { workspaceId: true },
    });
    return new Set(rows.map((r) => r.workspaceId));
  }

  /** Workspaces whose plan includes calendar sync, per the platform's plan allow-list. */
  private async allowedWorkspaces(userId: string): Promise<Set<string>> {
    const active = await this.activeWorkspaceIds(userId);
    const allowed = new Set<string>();
    for (const id of active) {
      const a = await this.core.availability('GOOGLE_CALENDAR', id);
      if (a.available) allowed.add(id);
    }
    return allowed;
  }

  private async loadTask(taskId: string): Promise<SyncTask | null> {
    const t = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: {
        assignments: { select: { userId: true } },
        departments: { select: { departmentId: true } },
        status: { select: { name: true, category: true } },
        project: { select: { name: true } },
        workspace: { select: { name: true } },
      } as any,
    });
    if (!t) return null;
    const task = t as any;
    let recurrenceSummary: string | null = null;
    const seriesId = task.recurrenceSeriesId;
    const rule = await this.prisma.recurrenceRule
      .findFirst({ where: { OR: [{ sourceTaskId: task.id }, ...(seriesId ? [{ id: seriesId }, { sourceTaskId: seriesId }] : [])] } })
      .catch(() => null);
    if (rule) recurrenceSummary = describeRule(rule);
    return {
      id: task.id,
      workspaceId: task.workspaceId,
      workspaceName: task.workspace?.name,
      taskKey: task.taskKey,
      title: task.title,
      description: task.description,
      priority: task.priority,
      dueDate: task.dueDate,
      startDate: task.startDate,
      isAllDay: task.isAllDay,
      dueTimezone: task.dueTimezone,
      estimatedMinutes: task.estimatedMinutes,
      projectId: task.projectId,
      projectName: task.project?.name,
      departmentIds: [...new Set<string>([task.departmentId, ...(task.departments || []).map((d: any) => d.departmentId)].filter(Boolean))],
      statusName: task.status?.name,
      statusCategory: task.status?.category || 'ACTIVE',
      assigneeIds: (task.assignments || []).map((a: any) => a.userId),
      deletedAt: task.deletedAt,
      isArchived: task.isArchived,
      recurrenceSummary,
    };
  }

  private async liveConnection(connectionId: string): Promise<IntegrationConnection | null> {
    const c = await this.prisma.integrationConnection.findUnique({ where: { id: connectionId } });
    if (!c || c.status !== 'CONNECTED' || !c.isEnabled || !c.userId) return null;
    return c;
  }

  private async runTaskJob(job: IntegrationJob, payload: Record<string, any>) {
    const c = await this.liveConnection(job.connectionId || '');
    if (!c) return { skipped: 'Connection is not active' };
    const allowed = await this.allowedWorkspaces(c.userId!);
    const token = await this.accessToken(c);
    const outcome = await this.syncOne(c, token, String(payload.taskId), allowed);
    await this.core.markHealth(c.id, true, null, { lastSyncAt: new Date() });
    return { outcome };
  }

  private async runFullJob(job: IntegrationJob) {
    const c = await this.liveConnection(job.connectionId || '');
    if (!c) return { skipped: 'Connection is not active' };
    const started = Date.now();
    const settings = normalizeSettings(parseJson(c.configJson, {}));
    const token = await this.accessToken(c);
    // The person may have deleted the calendar in Google; create it again and re-add every event
    if (settings.calendarId) {
      try {
        await google.getCalendar(token, settings.calendarId);
      } catch (err) {
        if (err instanceof google.GoogleApiError && (err.status === 404 || err.status === 410)) {
          await this.recreateCalendar(c, token, settings);
        } else throw err;
      }
    } else {
      await this.recreateCalendar(c, token, settings);
    }
    const allowed = await this.allowedWorkspaces(c.userId!);
    const tasks = await this.prisma.task.findMany({
      where: {
        assignments: { some: { userId: c.userId! } },
        dueDate: { not: null },
        deletedAt: null,
        isArchived: false,
        workspaceId: { in: [...allowed] },
        status: { category: { notIn: ['DONE', 'CANCELLED'] } },
      },
      select: { id: true },
      orderBy: { dueDate: 'asc' },
      take: MAX_FULL_RESYNC_TASKS,
    });
    const linked = await this.prisma.calendarEventLink.findMany({ where: { connectionId: c.id, status: { not: 'REMOVED' } }, select: { taskId: true } });
    const ids = [...new Set([...tasks.map((t) => t.id), ...linked.map((l) => l.taskId)])];
    const counts: Record<string, number> = { created: 0, updated: 0, unchanged: 0, removed: 0, skipped: 0, failed: 0 };
    let lastError: string | null = null;
    const fresh = (await this.prisma.integrationConnection.findUniqueOrThrow({ where: { id: c.id } })) as IntegrationConnection;
    for (const id of ids) {
      try {
        const r = await this.syncOne(fresh, token, id, allowed);
        counts[r] = (counts[r] || 0) + 1;
      } catch (err: any) {
        counts.failed++;
        lastError = sanitizeIntegrationError(err);
        if (err instanceof PermanentJobError) throw err;
      }
    }
    const ok = counts.failed === 0;
    await this.core.markHealth(c.id, ok, lastError, { lastSyncAt: new Date() });
    await this.core.log({
      connection: c,
      action: 'SYNC',
      status: ok ? 'SUCCESS' : 'FAILED',
      summary: `Full sync: ${counts.created} added, ${counts.updated} updated, ${counts.removed} removed, ${counts.unchanged} unchanged${counts.failed ? `, ${counts.failed} failed` : ''}`,
      detail: { ...counts, truncated: tasks.length >= MAX_FULL_RESYNC_TASKS, lastError },
      durationMs: Date.now() - started,
    });
    return counts;
  }

  private async recreateCalendar(c: IntegrationConnection, token: string, settings: CalendarSyncSettings) {
    const user = await this.prisma.user.findUnique({ where: { id: c.userId! }, select: { timezone: true } });
    const created = await google.createCalendar(token, {
      summary: 'Intellix.Bot',
      timeZone: validTimeZone(settings.timezone) || validTimeZone(user?.timezone) || 'UTC',
      description: 'Tasks assigned to you in Intellix.Bot. Managed automatically; changes here are replaced at the next sync.',
    });
    await this.prisma.calendarEventLink.deleteMany({ where: { connectionId: c.id } });
    const next = { ...settings, calendarId: created.id };
    await this.prisma.integrationConnection.update({ where: { id: c.id }, data: { configJson: JSON.stringify(next) } });
    c.configJson = JSON.stringify(next);
    await this.core.countUsage(c, 'API_CALL');
    await this.core.log({ connection: c, action: 'CALENDAR_RECREATED', status: 'INFO', summary: 'The Intellix.Bot calendar was missing in Google and has been created again' });
  }

  /** Brings one task's event in line with the task. Idempotent: an unchanged task makes no Google call. */
  async syncOne(
    c: IntegrationConnection,
    token: string,
    taskId: string,
    allowedWorkspaces: Set<string>,
  ): Promise<'created' | 'updated' | 'unchanged' | 'removed' | 'skipped'> {
    const settings = normalizeSettings(parseJson(c.configJson, {}));
    const calendarId = settings.calendarId;
    if (!calendarId) throw new PermanentJobError('The Intellix.Bot calendar is missing; reconnect Google Calendar.');
    const task = await this.loadTask(taskId);
    const link = await this.prisma.calendarEventLink.findUnique({ where: { connectionId_taskId: { connectionId: c.id, taskId } } });
    const decision = decide(task, c.userId!, settings, allowedWorkspaces, new Date(), { importedFromGoogle: link?.origin === 'GOOGLE' });

    if (!decision.sync) {
      if (!link || link.status === 'REMOVED' || !link.externalId) {
        if (link && link.status !== 'REMOVED') {
          await this.prisma.calendarEventLink.update({ where: { id: link.id }, data: { status: 'REMOVED', lastError: null } });
        }
        return 'skipped';
      }
      try {
        await google.deleteEvent(token, link.calendarId, link.externalId);
        await this.core.countUsage(c, 'API_CALL');
        await this.prisma.calendarEventLink.update({
          where: { id: link.id },
          data: { status: 'REMOVED', contentHash: null, lastSyncedAt: new Date(), lastError: null, failureCount: 0 },
        });
        return 'removed';
      } catch (err) {
        await this.recordLinkFailure(link.id, err);
        throw err;
      }
    }

    const user = await this.prisma.user.findUnique({ where: { id: c.userId! }, select: { timezone: true } });
    const built = buildEvent(task!, { settings, userTimeZone: user?.timezone || 'UTC', webUrl: WEB_URL(), connectionId: c.id });
    if (link && link.status === 'SYNCED' && link.contentHash === built.hash && link.calendarId === calendarId && link.externalId) {
      return 'unchanged';
    }
    const eventId = link?.externalId && link.calendarId === calendarId ? link.externalId : eventIdFor(c.id, taskId);
    let outcome: 'created' | 'updated';
    try {
      if (link?.externalId && link.calendarId === calendarId && link.status !== 'REMOVED') {
        try {
          await google.updateEvent(token, calendarId, eventId, built.body);
          outcome = 'updated';
        } catch (err) {
          // Deleted in Google by the person: add it again under the same id
          if (err instanceof google.GoogleApiError && (err.status === 404 || err.status === 410)) {
            await this.insertOrUpdate(token, calendarId, eventId, built.body);
            outcome = 'created';
          } else throw err;
        }
      } else {
        outcome = await this.insertOrUpdate(token, calendarId, eventId, built.body);
      }
      await this.core.countUsage(c, 'EVENT_SYNCED');
    } catch (err) {
      await this.upsertLink(c, task!, calendarId, link?.externalId || null, null, 'FAILED', err);
      if (err instanceof google.GoogleApiError && err.needsReauth) {
        await this.markNeedsReauth(c, 'Google access was revoked or expired. Reconnect Google Calendar.');
        throw new PermanentJobError('Google access was revoked or expired.');
      }
      throw err;
    }
    await this.upsertLink(c, task!, calendarId, eventId, built.hash, 'SYNCED', null);
    return outcome;
  }

  // ---- Google -> Intellix.Bot ----------------------------------------------------------------------------------

  private async runImportJob(job: IntegrationJob): Promise<Record<string, unknown>> {
    const c = await this.liveConnection(job.connectionId || '');
    if (!c) return { skipped: 'Connection is not active' };
    return { ...(await this.importEvents(c)) };
  }

  /**
   * Reads what changed on the Intellix.Bot calendar since the last look (Google's incremental sync token) and
   * applies it: new events become tasks assigned to the person, edits to an event change its task's title and
   * time. Deleting an event in Google never deletes a task. Repeating events are left alone.
   */
  async importEvents(c: IntegrationConnection): Promise<ImportResult> {
    const counts: ImportResult = { created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 };
    const settings = normalizeSettings(parseJson(c.configJson, {}));
    if (!settings.importFromGoogle || !settings.calendarId || !c.userId) return { ...counts, note: 'Import is off' };
    if (this.importing.has(c.id)) return { ...counts, note: 'Already running' };
    this.importing.add(c.id);
    try {
      const calendarId = settings.calendarId;
      const token = await this.accessToken(c);
      const cursor = parseJson<{ calendarId?: string; syncToken?: string }>(c.syncCursor || '', {});
      let syncToken = cursor.calendarId === calendarId ? cursor.syncToken : undefined;
      const events: any[] = [];
      let pageToken: string | undefined;
      let nextSyncToken: string | undefined;
      for (let pages = 0; ; ) {
        let page: google.GoogleEventPage;
        try {
          page = await google.listEvents(token, calendarId, { syncToken, pageToken });
        } catch (err) {
          if (err instanceof google.GoogleApiError && err.status === 410 && syncToken) {
            // Token expired: list everything again; already-linked events are matched, not duplicated
            syncToken = undefined;
            pageToken = undefined;
            events.length = 0;
            pages = 0;
            continue;
          }
          if (err instanceof google.GoogleApiError && err.needsReauth) {
            await this.markNeedsReauth(c, 'Google access was revoked or expired. Reconnect Google Calendar.');
            throw new PermanentJobError('Google access was revoked or expired.');
          }
          // Deleted in Google: the next full sync creates it again, then there is something to read
          if (err instanceof google.GoogleApiError && err.status === 404) return { ...counts, note: 'The Intellix.Bot calendar is missing in Google.' };
          throw err;
        }
        await this.core.countUsage(c, 'API_CALL');
        events.push(...page.items);
        pages++;
        if (page.nextPageToken && pages < MAX_IMPORT_PAGES) {
          pageToken = page.nextPageToken;
          continue;
        }
        nextSyncToken = page.nextPageToken ? undefined : page.nextSyncToken;
        break;
      }
      if (!events.length) {
        if (nextSyncToken && nextSyncToken !== syncToken) await this.saveCursor(c.id, calendarId, nextSyncToken);
        return counts;
      }

      const allowed = await this.allowedWorkspaces(c.userId);
      const user = await this.prisma.user.findUnique({ where: { id: c.userId }, select: { timezone: true } });
      const userTimeZone = user?.timezone || 'UTC';
      const fallbackTz = validTimeZone(settings.timezone) || validTimeZone(userTimeZone) || 'UTC';
      const target = await this.importWorkspace(c.userId, settings, allowed);
      let lastError: string | null = null;
      let retryLater = false;
      for (const ev of events) {
        const read = readEvent(ev, fallbackTz);
        try {
          const outcome = await this.importOne(c, token, read, { settings, userTimeZone, allowed, target });
          counts[outcome]++;
        } catch (err: any) {
          counts.failed++;
          lastError = sanitizeIntegrationError(err);
          // Refused by the task rules (permission, validation): retrying the same event will not help
          const status = typeof err?.getStatus === 'function' ? err.getStatus() : 0;
          if (!(status >= 400 && status < 500)) retryLater = true;
        }
      }
      if (!target && counts.skipped && events.some((e) => !e?.extendedProperties?.private?.intellixTaskId && e?.status !== 'cancelled')) {
        counts.note = 'Events from Google could not be added: choose a workspace for them in the calendar settings.';
      }
      // A passing failure keeps the old token so the same changes are read again next time
      if (nextSyncToken && !retryLater) await this.saveCursor(c.id, calendarId, nextSyncToken);
      if (counts.created || counts.updated || counts.failed || counts.note) {
        await this.core.log({
          connection: c,
          action: 'SYNC',
          status: counts.failed ? 'FAILED' : 'SUCCESS',
          summary: `From Google: ${counts.created} added, ${counts.updated} updated${counts.failed ? `, ${counts.failed} failed` : ''}${counts.note ? `. ${counts.note}` : ''}`,
          detail: { direction: 'INBOUND', ...counts, lastError },
        });
      }
      if (counts.failed) await this.core.markHealth(c.id, false, lastError);
      return counts;
    } finally {
      this.importing.delete(c.id);
    }
  }

  private async saveCursor(connectionId: string, calendarId: string, syncToken: string) {
    await this.prisma.integrationConnection.update({ where: { id: connectionId }, data: { syncCursor: JSON.stringify({ calendarId, syncToken }) } });
  }

  /**
   * Where new tasks from Google go: the chosen workspace; else the only workspace in the sync filter; else the
   * workspace the person used most recently.
   */
  private async importWorkspace(userId: string, settings: CalendarSyncSettings, allowed: Set<string>): Promise<string | null> {
    if (settings.importWorkspaceId) return allowed.has(settings.importWorkspaceId) ? settings.importWorkspaceId : null;
    const inFilter = settings.workspaceIds.filter((w) => allowed.has(w));
    if (inFilter.length === 1) return inFilter[0];
    const pool = inFilter.length ? inFilter : [...allowed];
    if (pool.length <= 1) return pool[0] || null;
    const recent = await this.prisma.workspaceMembership.findFirst({
      where: { userId, status: 'ACTIVE', workspaceId: { in: pool } },
      orderBy: [{ lastActiveAt: { sort: 'desc', nulls: 'last' } }, { joinedAt: 'asc' }],
      select: { workspaceId: true },
    });
    return recent?.workspaceId || null;
  }

  private async importOne(
    c: IntegrationConnection,
    token: string,
    read: ReadEvent,
    ctx: { settings: CalendarSyncSettings; userTimeZone: string; allowed: Set<string>; target: string | null },
  ): Promise<ImportOutcome> {
    if (read.kind === 'skip') return 'skipped';
    const userId = c.userId!;
    const link = await this.prisma.calendarEventLink.findFirst({ where: { connectionId: c.id, externalId: read.id }, orderBy: { updatedAt: 'desc' } });
    // Deleting an event in Google never deletes work in Intellix.Bot
    if (read.kind === 'cancelled') return 'skipped';
    const taskId = link?.taskId || read.managedTaskId;

    if (taskId) {
      const task = await this.loadTask(taskId);
      if (!task || task.deletedAt || task.isArchived || !task.assigneeIds.includes(userId) || !ctx.allowed.has(task.workspaceId)) return 'skipped';
      const patch = eventChanges(task, read, { settings: ctx.settings, userTimeZone: ctx.userTimeZone });
      if (!patch) return 'unchanged';
      // As the person, so the task rules (permissions, locked fields) apply; the change then flows back to Google
      await this.taskService<any>('../../tasks/services/tasks.service', 'TasksService').updateTask(userId, task.id, patch);
      return 'updated';
    }

    if (!ctx.target) return 'skipped';
    const created = await this.taskService<any>('../../tasks/services/task-unified.service', 'TaskUnifiedService').createUnifiedTasks(userId, ctx.target, {
      ...taskInputFromEvent(read),
      descriptionFormat: 'PLAIN_TEXT',
      assigneeIds: [userId],
      sourceModule: 'GOOGLE_CALENDAR',
      idempotencyKey: `gcal-${sha256(`${c.id}:${read.id}`).slice(0, 40)}`,
    });
    const task = created?.primaryTask || created?.tasks?.[0] || created;
    const newTaskId: string | undefined = task?.id;
    if (!newTaskId) throw new Error('The task was not created.');
    const calendarId = ctx.settings.calendarId!;
    const existing = await this.prisma.calendarEventLink.findUnique({ where: { connectionId_taskId: { connectionId: c.id, taskId: newTaskId } } });
    if (existing?.externalId && existing.externalId !== read.id) {
      // The new task reached Google first as an event of its own: keep the person's event, drop the copy
      await google.deleteEvent(token, existing.calendarId, existing.externalId).catch(() => undefined);
    }
    await this.prisma.calendarEventLink.upsert({
      where: { connectionId_taskId: { connectionId: c.id, taskId: newTaskId } },
      create: {
        connectionId: c.id,
        taskId: newTaskId,
        workspaceId: ctx.target,
        calendarId,
        externalId: read.id,
        status: 'SYNCED',
        origin: 'GOOGLE',
        lastSyncedAt: new Date(),
      },
      update: { calendarId, externalId: read.id, contentHash: null, status: 'SYNCED', origin: 'GOOGLE', lastError: null, failureCount: 0 },
    });
    // Rewrites the event as a task event (link back, reminders, color) without changing its title or time
    await this.enqueueTask(c.id, newTaskId, ctx.target, 0);
    return created?.deduplicated ? 'unchanged' : 'created';
  }

  /** Task services, resolved lazily so this module adds no import cycle with the tasks module. */
  private taskService<T>(path: string, name: string): T {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const cls = require(path)[name];
    return this.moduleRef.get(cls, { strict: false }) as T;
  }

  /** Inserts with a deterministic id; when Google already has that id (a retried insert) the event is updated. */
  private async insertOrUpdate(token: string, calendarId: string, eventId: string, body: Record<string, unknown>): Promise<'created' | 'updated'> {
    try {
      await google.insertEvent(token, calendarId, { ...body, id: eventId });
      return 'created';
    } catch (err) {
      if (err instanceof google.GoogleApiError && err.status === 409) {
        await google.updateEvent(token, calendarId, eventId, { ...body, status: 'confirmed' });
        return 'updated';
      }
      throw err;
    }
  }

  private async upsertLink(c: IntegrationConnection, task: SyncTask, calendarId: string, externalId: string | null, hash: string | null, status: 'SYNCED' | 'FAILED', err: unknown) {
    const error = err ? sanitizeIntegrationError(err) : null;
    await this.prisma.calendarEventLink.upsert({
      where: { connectionId_taskId: { connectionId: c.id, taskId: task.id } },
      create: {
        connectionId: c.id,
        taskId: task.id,
        workspaceId: task.workspaceId,
        calendarId,
        externalId,
        contentHash: hash,
        status,
        lastSyncedAt: status === 'SYNCED' ? new Date() : null,
        lastError: error,
        failureCount: status === 'FAILED' ? 1 : 0,
      },
      update: {
        calendarId,
        externalId: externalId ?? undefined,
        contentHash: hash,
        status,
        lastSyncedAt: status === 'SYNCED' ? new Date() : undefined,
        lastError: error,
        failureCount: status === 'FAILED' ? { increment: 1 } : 0,
      },
    });
  }

  private async recordLinkFailure(linkId: string, err: unknown) {
    await this.prisma.calendarEventLink
      .update({ where: { id: linkId }, data: { status: 'FAILED', lastError: sanitizeIntegrationError(err), failureCount: { increment: 1 } } })
      .catch(() => undefined);
  }

  async history(actorId: string, connectionId: string) {
    const c = await this.connections.load(actorId, connectionId, 'read');
    const [jobs, failedLinks] = await Promise.all([
      this.connections.jobsFor(actorId, connectionId, 25),
      this.prisma.calendarEventLink.findMany({
        where: { connectionId: c.id, status: 'FAILED' },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: { taskId: true, lastError: true, failureCount: true, updatedAt: true },
      }),
    ]);
    return { jobs, failedLinks };
  }
}

function safeReturnPath(p?: string): string {
  const v = String(p || '').trim();
  return /^\/[a-zA-Z0-9/_?=&.-]*$/.test(v) && !v.startsWith('//') ? v.slice(0, 200) : '/integrations/connected';
}

function describeRule(rule: { recurrenceType: string; frequency: number; daysOfWeek: string | null; dayOfMonth: number | null }) {
  const every = rule.frequency > 1 ? `every ${rule.frequency} ` : 'every ';
  switch ((rule.recurrenceType || '').toUpperCase()) {
    case 'DAILY':
      return rule.frequency > 1 ? `${every}days` : 'daily';
    case 'WEEKDAYS':
      return 'every weekday';
    case 'WEEKLY':
      return `${rule.frequency > 1 ? every + 'weeks' : 'weekly'}${rule.daysOfWeek ? ` on ${rule.daysOfWeek.split(',').join(', ')}` : ''}`;
    case 'MONTHLY':
      return `${rule.frequency > 1 ? every + 'months' : 'monthly'}${rule.dayOfMonth ? ` on day ${rule.dayOfMonth}` : ''}`;
    case 'YEARLY':
      return rule.frequency > 1 ? `${every}years` : 'yearly';
    default:
      return 'on a custom schedule';
  }
}
