import { describe, it } from 'node:test';
import assert from 'node:assert';
import { QueryCache, serializeKey } from '../../src/lib/data/query-cache.ts';
import {
  TONE_CLASSES,
  completionTone,
  dueTone,
  ideaReviewToken,
  priorityToken,
  projectHealthToken,
  projectStatusToken,
  taskCategoryToken,
} from '../../src/lib/ui/status-tokens.ts';

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('status tokens', () => {
  it('maps the server task categories', () => {
    assert.deepStrictEqual(taskCategoryToken('ACTIVE'), { label: 'In progress', tone: 'info' });
    assert.strictEqual(taskCategoryToken('DONE').tone, 'success');
    assert.strictEqual(taskCategoryToken(null).label, 'Not started');
  });

  it('humanizes unknown values instead of hiding them', () => {
    assert.deepStrictEqual(projectStatusToken('WAITING_ON_CLIENT'), { label: 'Waiting on client', tone: 'accent' });
    assert.strictEqual(priorityToken('weird').label, 'Weird');
  });

  it('is case-insensitive and has safe fallbacks', () => {
    assert.strictEqual(priorityToken('urgent').tone, 'danger');
    assert.strictEqual(priorityToken(undefined).label, 'No priority');
    assert.strictEqual(projectHealthToken(null), null);
    assert.deepStrictEqual(projectHealthToken('AT_RISK'), { label: 'At risk', tone: 'warning' });
    assert.strictEqual(ideaReviewToken('PENDING').label, 'Awaiting review');
  });

  it('colours due dates and completion by rule', () => {
    assert.strictEqual(dueTone('overdue'), 'danger');
    assert.strictEqual(dueTone('today'), 'warning');
    assert.strictEqual(dueTone('later'), 'neutral');
    assert.strictEqual(completionTone(80), 'success');
    assert.strictEqual(completionTone(50), 'info');
    assert.strictEqual(completionTone(10), 'warning');
    assert.strictEqual(completionTone(null), 'neutral');
  });

  it('uses theme tokens only, never colour literals', () => {
    for (const classes of Object.values(TONE_CLASSES)) {
      for (const value of Object.values(classes)) {
        assert.doesNotMatch(value, /#[0-9a-f]{3,8}\b|rgb\(|(indigo|blue|violet|emerald|amber|zinc|red|green)-\d/i);
      }
    }
  });
});

describe('QueryCache', () => {
  it('shares one request between parallel readers', async () => {
    const cache = new QueryCache();
    let calls = 0;
    const gate = deferred<string>();
    const fetcher = () => {
      calls++;
      return gate.promise;
    };
    const a = cache.fetch(['ws1', 'projects'], fetcher);
    const b = cache.fetch(['ws1', 'projects'], fetcher);
    gate.resolve('rows');
    assert.deepStrictEqual(await Promise.all([a, b]), ['rows', 'rows']);
    assert.strictEqual(calls, 1);
  });

  it('serves fresh data from cache and refetches once stale', async () => {
    let t = 0;
    const cache = new QueryCache(() => t);
    let calls = 0;
    const fetcher = async () => ++calls;
    assert.strictEqual(await cache.fetch(['ws1', 'k'], fetcher, { staleMs: 1000 }), 1);
    t = 500;
    assert.strictEqual(await cache.fetch(['ws1', 'k'], fetcher, { staleMs: 1000 }), 1);
    t = 1500;
    assert.strictEqual(cache.get<number>(['ws1', 'k'])?.data, 1, 'stale copy is still readable');
    assert.strictEqual(await cache.fetch(['ws1', 'k'], fetcher, { staleMs: 1000 }), 2);
  });

  it('keeps workspaces apart', async () => {
    const cache = new QueryCache();
    await cache.fetch(['wsA', 'tasks'], async () => 'A rows');
    assert.strictEqual(cache.get(['wsB', 'tasks']), undefined);
  });

  it('invalidates by prefix and notifies readers', async () => {
    const cache = new QueryCache();
    await cache.fetch(['ws1', 'projects', 'list', 'p1'], async () => 1);
    await cache.fetch(['ws1', 'projects', 'list', 'p2'], async () => 2);
    await cache.fetch(['ws1', 'projectsArchive'], async () => 3);
    let notified = 0;
    cache.subscribe(['ws1', 'projects', 'list', 'p1'], () => notified++);
    assert.strictEqual(cache.invalidate(['ws1', 'projects']), 2);
    assert.strictEqual(notified, 1);
    assert.strictEqual(cache.isFresh(['ws1', 'projects', 'list', 'p1']), false);
    assert.strictEqual(cache.isFresh(['ws1', 'projectsArchive']), true, 'a longer key part is not a prefix match');
  });

  it('drops answers that land after a clear (workspace switch / sign-out)', async () => {
    const cache = new QueryCache();
    const gate = deferred<string>();
    const pending = cache.fetch(['wsA', 'tasks'], () => gate.promise);
    cache.clear();
    gate.resolve('late A rows');
    await pending;
    assert.strictEqual(cache.get(['wsA', 'tasks']), undefined);
    assert.strictEqual(cache.size(), 0);
  });

  it('does not cache errors, and a sync throw becomes a rejection', async () => {
    const cache = new QueryCache();
    await assert.rejects(
      cache.fetch(['ws1', 'x'], () => {
        throw new Error('boom');
      }),
      /boom/,
    );
    assert.strictEqual(cache.get(['ws1', 'x']), undefined);
    assert.strictEqual(cache.isFetching(['ws1', 'x']), false);
    assert.strictEqual(await cache.fetch(['ws1', 'x'], async () => 'ok'), 'ok');
  });

  it('supports optimistic updates with rollback value', async () => {
    const cache = new QueryCache();
    await cache.fetch(['ws1', 'votes'], async () => 3);
    const prev = cache.update<number>(['ws1', 'votes'], (n) => (n ?? 0) + 1);
    assert.strictEqual(prev, 3);
    assert.strictEqual(cache.get<number>(['ws1', 'votes'])?.data, 4);
  });

  it('serializes undefined and null the same way', () => {
    assert.strictEqual(serializeKey(['ws', undefined]), serializeKey(['ws', null]));
  });
});
