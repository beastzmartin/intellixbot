import { describe, it } from 'node:test';
import assert from 'node:assert';

describe('Task Management Logic & Calculations', () => {
  it('should correctly format seconds into human-readable hours and minutes', () => {
    const formatDuration = (seconds: number) => {
      const hrs = Math.floor(seconds / 3600);
      const mins = Math.floor((seconds % 3600) / 60);
      return `${hrs}h ${mins}m`;
    };

    assert.strictEqual(formatDuration(3600), '1h 0m');
    assert.strictEqual(formatDuration(5400), '1h 30m');
    assert.strictEqual(formatDuration(180), '0h 3m');
    assert.strictEqual(formatDuration(0), '0h 0m');
  });

  it('should correctly format timer clock display into HH:MM:SS', () => {
    const formatTimer = (seconds: number) => {
      const hrs = Math.floor(seconds / 3600);
      const mins = Math.floor((seconds % 3600) / 60);
      const secs = seconds % 60;
      return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    };

    assert.strictEqual(formatTimer(0), '00:00:00');
    assert.strictEqual(formatTimer(65), '00:01:05');
    assert.strictEqual(formatTimer(3665), '01:01:05');
  });

  it('should calculate accurate subtask completion percentage', () => {
    const calcProgress = (subtasks: Array<{ status: { category: string } }>) => {
      if (subtasks.length === 0) return 0;
      const done = subtasks.filter((s) => s.status.category === 'DONE').length;
      return Math.round((done / subtasks.length) * 100);
    };

    assert.strictEqual(calcProgress([]), 0);
    assert.strictEqual(
      calcProgress([
        { status: { category: 'DONE' } },
        { status: { category: 'ACTIVE' } },
      ]),
      50
    );
    assert.strictEqual(
      calcProgress([
        { status: { category: 'DONE' } },
        { status: { category: 'DONE' } },
        { status: { category: 'DONE' } },
      ]),
      100
    );
  });

  it('should accurately detect overdue dates relative to midnight', () => {
    const isOverdue = (dateStr: string | null) => {
      if (!dateStr) return false;
      const target = new Date(dateStr);
      const todayStart = new Date(new Date().setHours(0, 0, 0, 0));
      return target < todayStart;
    };

    const pastDate = new Date();
    pastDate.setDate(pastDate.getDate() - 3);
    assert.strictEqual(isOverdue(pastDate.toISOString()), true);

    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 3);
    assert.strictEqual(isOverdue(futureDate.toISOString()), false);

    assert.strictEqual(isOverdue(null), false);
  });

  it('should filter tasks by search query matching either key or title', () => {
    const tasks = [
      { id: '1', taskKey: 'ENG-101', title: 'Implement Redis Sentinel Failover' },
      { id: '2', taskKey: 'QA-201', title: 'Token rotation automated suite' },
      { id: '3', taskKey: 'PRJ-301', title: 'Design system typography scale' },
    ];

    const search = (q: string) => {
      const lower = q.toLowerCase();
      return tasks.filter(
        (t) => t.taskKey.toLowerCase().includes(lower) || t.title.toLowerCase().includes(lower)
      );
    };

    assert.strictEqual(search('ENG').length, 1);
    assert.strictEqual(search('redis').length, 1);
    assert.strictEqual(search('system').length, 1);
    assert.strictEqual(search('nonexistent').length, 0);
  });
});
