import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function collectObjectMethodNames(filePath: string, objectName: string): Set<string> {
  const sourceText = fs.readFileSync(filePath, 'utf8');
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const names = new Set<string>();
  function visit(node: ts.Node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === objectName &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const prop of node.initializer.properties) {
        if ((ts.isPropertyAssignment(prop) || ts.isMethodDeclaration(prop)) && ts.isIdentifier(prop.name)) {
          names.add(prop.name.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return names;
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
        if (insideHookCallback) violations.push(callee);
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

describe('Attendance 3.0 Part 03 Web Scheduling Workspace Invariants', () => {
  it('exposes complete Part 03 scheduling API surface cleanly', () => {
    const apiPath = path.resolve(import.meta.dirname, '../../src/lib/api/hrms.api.ts');
    const apiMethods = collectObjectMethodNames(apiPath, 'hrmsApi');
    const expectedFns = [
      'listShifts',
      'saveShift',
      'duplicateShift',
      'updateShiftStatus',
      'listShiftVersions',
      'getWeeklyRoster',
      'upsertRosterEntry',
      'bulkAssignRoster',
      'copyRosterPeriod',
      'saveDraftBatch',
      'getPublicationDiff',
      'publishRoster',
      'listPublications',
      'acknowledgeRoster',
      'getSchedulingConfig',
      'updateSchedulingConfig',
      'listRotationPatterns',
      'saveRotationPattern',
      'previewRotationSchedule',
      'applyRotationSchedule',
      'listStaffingRequirements',
      'saveStaffingRequirement',
      'deleteStaffingRequirement',
      'getStaffingCoverage',
      'suggestCandidates',
      'listOpenShifts',
      'createOpenShift',
      'claimOpenShift',
      'assignOpenShift',
      'cancelOpenShift',
      'getMyAvailability',
      'saveMyAvailability',
      'listTeamAvailability',
      'getSchedulingConflicts',
      'getSchedulingAnalytics',
      'peerRespondWorkforceRequest',
      'withdrawWorkforceRequest',
    ] as const;

    for (const fn of expectedFns) {
      assert.ok(apiMethods.has(fn), `Expected hrmsApi.${fn} to be defined in hrms.api.ts`);
    }
  });

  it('contains zero React hook calls inside hook callbacks across all scheduling UI files', () => {
    const shiftsPage = path.resolve(import.meta.dirname, '../../src/app/hrms/shifts/page.tsx');
    const schedulingDir = path.resolve(import.meta.dirname, '../../src/components/hrms/scheduling');
    const files = [
      shiftsPage,
      ...fs.readdirSync(schedulingDir).filter((f) => f.endsWith('.tsx')).map((f) => path.join(schedulingDir, f)),
    ];
    assert.ok(files.length >= 6);
    for (const file of files) {
      const violations = findNestedHookCallsInHookCallbacks(file);
      assert.deepEqual(violations, [], `Hook violation in ${path.basename(file)}: ${violations.join(', ')}`);
    }
  });
});
