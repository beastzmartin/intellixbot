import { describe, it } from 'node:test';
import assert from 'node:assert';

type ActivityCategory =
  | 'ALL'
  | 'CREATED'
  | 'STATUS'
  | 'COMMENTS'
  | 'COMPLETED'
  | 'ASSIGNED'
  | 'PRIORITY'
  | 'AUTOMATIONS'
  | 'PROJECTS'
  | 'DEPARTMENTS'
  | 'CHECKLISTS'
  | 'APPROVALS'
  | 'PROOF'
  | 'ATTACHMENTS'
  | 'REMINDERS'
  | 'DUE_DATE'
  | 'TIME_TRACKING'
  | 'CLIENTS'
  | 'ARCHIVED'
  | 'SETTINGS';

describe('Activity Feed & Real-Time Tracking Logic', () => {
  it('correctly maps activity types to categories', () => {
    const mapCategory = (activityType: string): ActivityCategory => {
      const type = activityType.toLowerCase();
      if (type.includes('comment')) return 'COMMENTS';
      if (type.includes('proof')) return 'PROOF';
      if (type.includes('checklist')) return 'CHECKLISTS';
      if (type.includes('approval')) return 'APPROVALS';
      if (type.includes('attachment') || type.includes('file')) return 'ATTACHMENTS';
      if (type.includes('reminder')) return 'REMINDERS';
      if (type.includes('due_date') || type.includes('deadline')) return 'DUE_DATE';
      if (type.includes('time') || type.includes('timer')) return 'TIME_TRACKING';
      if (type.includes('automation')) return 'AUTOMATIONS';
      if (type.includes('client')) return 'CLIENTS';
      if (type.includes('department')) return 'DEPARTMENTS';
      if (type.includes('setting')) return 'SETTINGS';
      if (type.includes('archived') || type.includes('deleted') || type.includes('trash')) return 'ARCHIVED';
      if (type.includes('assignee') || type.includes('assigned')) return 'ASSIGNED';
      if (type.includes('completed') || type.includes('closed') || type.includes('reopened')) return 'COMPLETED';
      if (type.startsWith('project.') || type.includes('project')) return 'PROJECTS';
      if (type.includes('priority')) return 'PRIORITY';
      if (type.includes('status')) return 'STATUS';
      if (type.includes('created') || type.includes('duplicated')) return 'CREATED';
      return 'CREATED';
    };

    assert.strictEqual(mapCategory('task.created'), 'CREATED');
    assert.strictEqual(mapCategory('task.status.changed'), 'STATUS');
    assert.strictEqual(mapCategory('task.comment.created'), 'COMMENTS');
    assert.strictEqual(mapCategory('task.completed'), 'COMPLETED');
    assert.strictEqual(mapCategory('task.assignees.updated'), 'ASSIGNED');
    assert.strictEqual(mapCategory('task.priority.changed'), 'PRIORITY');
    assert.strictEqual(mapCategory('automation.executed'), 'AUTOMATIONS');
    assert.strictEqual(mapCategory('task.checklist.proof.submitted'), 'PROOF');
    assert.strictEqual(mapCategory('task.attachment.uploaded'), 'ATTACHMENTS');
    assert.strictEqual(mapCategory('approval.approved'), 'APPROVALS');
    assert.strictEqual(mapCategory('reminder.sent'), 'REMINDERS');
    assert.strictEqual(mapCategory('time_tracking.stopped'), 'TIME_TRACKING');
    assert.strictEqual(mapCategory('client.feedback.submitted'), 'CLIENTS');
    assert.strictEqual(mapCategory('task_settings.updated'), 'SETTINGS');
    assert.strictEqual(mapCategory('project.created'), 'PROJECTS');
  });

  it('filters activities by date ranges accurately', () => {
    const matchDateRange = (
      itemDate: Date,
      preset: string,
      now: Date = new Date('2026-11-27T10:00:00Z')
    ): boolean => {
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);
      const sevenDaysAgo = new Date(startOfToday.getTime() - 7 * 24 * 60 * 60 * 1000);
      const thirtyDaysAgo = new Date(startOfToday.getTime() - 30 * 24 * 60 * 60 * 1000);

      if (preset === 'today') return itemDate >= startOfToday;
      if (preset === 'yesterday') return itemDate >= startOfYesterday && itemDate < startOfToday;
      if (preset === 'last7days') return itemDate >= sevenDaysAgo;
      if (preset === 'last30days') return itemDate >= thirtyDaysAgo;
      return true;
    };

    const refNow = new Date('2026-11-27T10:00:00Z');
    const todayEvent = new Date('2026-11-27T08:30:00Z');
    const yesterdayEvent = new Date('2026-11-26T15:00:00Z');
    const fiveDaysAgoEvent = new Date('2026-11-22T10:00:00Z');
    const fortyDaysAgoEvent = new Date('2026-10-15T10:00:00Z');

    assert.strictEqual(matchDateRange(todayEvent, 'today', refNow), true);
    assert.strictEqual(matchDateRange(yesterdayEvent, 'today', refNow), false);
    assert.strictEqual(matchDateRange(yesterdayEvent, 'yesterday', refNow), true);
    assert.strictEqual(matchDateRange(fiveDaysAgoEvent, 'last7days', refNow), true);
    assert.strictEqual(matchDateRange(fortyDaysAgoEvent, 'last7days', refNow), false);
    assert.strictEqual(matchDateRange(fortyDaysAgoEvent, 'last30days', refNow), false);
  });

  it('sanitizes sensitive tokens, secrets and passwords from activity metadata', () => {
    const sanitizeMetadata = (metadata: Record<string, any>) => {
      const sanitized = { ...metadata };
      const forbidden = ['password', 'token', 'secret', 'apikey', 'authorization', 'hash'];
      for (const key of Object.keys(sanitized)) {
        if (forbidden.some((f) => key.toLowerCase().includes(f))) {
          delete sanitized[key];
        }
      }
      return sanitized;
    };

    const dirtyMetadata = {
      ruleName: 'Auto-assign Reviewer',
      executionTimeMs: 142,
      secretKey: 'super_secret_123',
      apiToken: 'jwt_bearer_token',
      userPasswordHash: '$2b$10$abcdefgh',
      safeParam: 'public_value',
    };

    const cleaned = sanitizeMetadata(dirtyMetadata);

    assert.strictEqual(cleaned.ruleName, 'Auto-assign Reviewer');
    assert.strictEqual(cleaned.executionTimeMs, 142);
    assert.strictEqual(cleaned.safeParam, 'public_value');
    assert.strictEqual((cleaned as any).secretKey, undefined);
    assert.strictEqual((cleaned as any).apiToken, undefined);
    assert.strictEqual((cleaned as any).userPasswordHash, undefined);
  });

  it('groups activities chronologically into Today, Yesterday, and Earlier', () => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);

    const groupItems = (items: Array<{ createdAt: string }>) => {
      const groups: { Today: any[]; Yesterday: any[]; Earlier: any[] } = {
        Today: [],
        Yesterday: [],
        Earlier: [],
      };
      items.forEach((item) => {
        const d = new Date(item.createdAt);
        if (d >= startOfToday) groups.Today.push(item);
        else if (d >= startOfYesterday) groups.Yesterday.push(item);
        else groups.Earlier.push(item);
      });
      return groups;
    };

    const testItems = [
      { id: '1', createdAt: new Date(now.getTime() - 10 * 60 * 1000).toISOString() },
      { id: '2', createdAt: new Date(startOfToday.getTime() - 2 * 60 * 60 * 1000).toISOString() },
      { id: '3', createdAt: new Date(startOfYesterday.getTime() - 48 * 60 * 60 * 1000).toISOString() },
    ];

    const result = groupItems(testItems);
    assert.strictEqual(result.Today.length, 1);
    assert.strictEqual(result.Yesterday.length, 1);
    assert.strictEqual(result.Earlier.length, 1);
  });
});
