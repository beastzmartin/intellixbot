import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { AttendanceLiveState, AttendanceRecord } from '../../src/lib/api/hr.api.ts';

function resolveWebOpenRecord(records: AttendanceRecord[], userId: string) {
  return records.find((r) => {
    if (r.userId !== userId) return false;
    if (r.liveState === 'WORKING' || r.liveState === 'ON_BREAK' || r.liveState === 'PENDING_VERIFICATION') {
      return true;
    }
    const openWork = (r.sessions || []).some((s) => s.sessionType !== 'BREAK' && !s.endedAt);
    const openBreak = (r.sessions || []).some((s) => s.sessionType === 'BREAK' && !s.endedAt);
    return openWork || openBreak || (Boolean(r.checkInAt) && !r.checkOutAt);
  });
}

function findNestedHookCallsInHookCallbacks(filePath: string): string[] {
  const sourceText = fs.readFileSync(filePath, 'utf8');
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const isHookName = (name: string) => /^use[A-Z0-9_]/.test(name);
  const getCalleeName = (expr: ts.LeftHandSideExpression): string | null => {
    if (ts.isIdentifier(expr)) return expr.text;
    if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
    return null;
  };

  function walk(node: ts.Node, insideHookCallback: boolean) {
    if (ts.isCallExpression(node)) {
      const callee = getCalleeName(node.expression);
      if (callee && isHookName(callee)) {
        if (insideHookCallback) {
          violations.push(callee);
        }
        if (callee === 'useEffect' || callee === 'useLayoutEffect' || callee === 'useCallback' || callee === 'useMemo') {
          node.arguments.forEach((arg) => walk(arg, true));
          return;
        }
      }
    }
    ts.forEachChild(node, (child) => walk(child, insideHookCallback));
  }

  walk(sourceFile, false);
  return violations;
}

describe('Attendance 3.0 Web Frontend State & Hook Invariants', () => {
  it('contains zero React hook calls inside effect/memo/callback hooks in attendance pages', () => {
    const webRoot = path.resolve(import.meta.dirname, '../../src/app/attendance');
    for (const rel of ['employees/page.tsx', 'page.tsx']) {
      const full = path.join(webRoot, rel);
      const nested = findNestedHookCallsInHookCallbacks(full);
      assert.deepEqual(nested, [], `Unexpected nested hook(s) in ${rel}: ${nested.join(', ')}`);
    }
  });

  it('resolves open multi-session and break records accurately for active Web clock controls', () => {
    const sample: AttendanceRecord[] = [
      {
        id: 'att-closed',
        workspaceId: 'ws-1',
        userId: 'u-1',
        date: '2026-12-05T00:00:00.000Z',
        status: 'PRESENT',
        workMode: 'ON_SITE',
        checkInAt: '2026-12-05T04:00:00.000Z',
        checkOutAt: '2026-12-05T12:00:00.000Z',
        workMinutes: 480,
        overtimeMinutes: 0,
        breakMinutes: 30,
        liveState: 'CHECKED_OUT',
        sessions: [
          { id: 's1', sessionType: 'WORK', startedAt: '2026-12-05T04:00:00.000Z', endedAt: '2026-12-05T12:00:00.000Z' },
        ],
      },
      {
        id: 'att-session2',
        workspaceId: 'ws-1',
        userId: 'u-1',
        date: '2026-12-06T00:00:00.000Z',
        status: 'PRESENT',
        workMode: 'REMOTE',
        checkInAt: '2026-12-06T04:00:00.000Z',
        checkOutAt: null,
        workMinutes: 240,
        overtimeMinutes: 0,
        breakMinutes: 15,
        liveState: 'ON_BREAK' as AttendanceLiveState,
        activeWorkSessionId: 's2-w',
        activeBreakSessionId: 's2-b',
        sessions: [
          { id: 's1-w', sessionType: 'WORK', startedAt: '2026-12-06T04:00:00.000Z', endedAt: '2026-12-06T08:00:00.000Z' },
          { id: 's2-w', sessionType: 'WORK', startedAt: '2026-12-06T09:00:00.000Z', endedAt: null },
          { id: 's2-b', sessionType: 'BREAK', startedAt: '2026-12-06T09:30:00.000Z', endedAt: null },
        ],
      },
    ];
    const open = resolveWebOpenRecord(sample, 'u-1');
    assert.equal(open?.id, 'att-session2');
    assert.equal(open?.liveState, 'ON_BREAK');
    assert.equal(open?.activeBreakSessionId, 's2-b');
  });
});
