import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { encodeQrMatrix, buildQrSvgMarkup } from '../../src/lib/qr/renderQrSvg.ts';

function findNestedHookCalls(filePath: string): string[] {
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

describe('Attendance 3.0 Part 04 Web QR Encoder & Verification UI Invariants', () => {
  it('encodes short and realistic signed rotating kiosk tokens into valid ISO-18004 QR SVG matrices', () => {
    const shortQr = encodeQrMatrix('ATMP-KIOSK-01');
    assert.equal(shortQr.version, 1);
    assert.equal(shortQr.size, 21);

    // Simulate ~305-byte signed JWT/HMAC kiosk payload
    const sampleSignedToken = `${'A'.repeat(228)}.${'f'.repeat(64)}`;
    const qr = encodeQrMatrix(sampleSignedToken);
    assert.ok(qr.version >= 10 && qr.version <= 16, `Expected version 10..16, got ${qr.version}`);
    assert.equal(qr.size, 17 + 4 * qr.version);

    // Top-left, top-right, bottom-left 7x7 finder outer corners & centers must be dark
    assert.equal(qr.modules[0][0], true);
    assert.equal(qr.modules[3][3], true);
    assert.equal(qr.modules[1][1], false);
    assert.equal(qr.modules[0][qr.size - 1], true);
    assert.equal(qr.modules[qr.size - 1][0], true);

    const svg = buildQrSvgMarkup(sampleSignedToken, { sizePx: 220, quietZone: 4 });
    assert.match(svg, /^<svg[^>]*width="220"[^>]*height="220"/);
    assert.ok(svg.includes('<path d="M'));
  });

  it('maintains React Rules-of-Hooks hygiene across all Part 04 verification pages and components', () => {
    const webSrc = path.resolve(import.meta.dirname, '../../src');
    const filesToCheck = [
      'app/attendance/page.tsx',
      'app/attendance/devices/page.tsx',
      'app/attendance/corrections/page.tsx',
      'app/attendance/settings/page.tsx',
      'components/attendance/policies/PolicyRuleEditor.tsx',
      'components/attendance/policies/AttendancePoliciesHub.tsx',
      'components/attendance/verification/LiveSelfieCapturePanel.tsx',
      'components/attendance/verification/QrScannerDialog.tsx',
      'components/attendance/verification/QrSvgRenderer.tsx',
      'components/attendance/verification/TrustedDevicesManager.tsx',
      'components/attendance/verification/VerificationEvidenceDrawer.tsx',
      'components/attendance/verification/VerificationReviewQueue.tsx',
    ];
    for (const rel of filesToCheck) {
      const full = path.join(webSrc, rel);
      const nested = findNestedHookCalls(full);
      assert.deepEqual(nested, [], `Unexpected nested hook(s) in ${rel}: ${nested.join(', ')}`);
    }
  });

  it('exposes all Part 04 verification, trusted device, review, appeal, and retention methods in hrApi', () => {
    const hrApiPath = path.resolve(import.meta.dirname, '../../src/lib/api/hr.api.ts');
    const src = fs.readFileSync(hrApiPath, 'utf8');
    const requiredMethods = [
      'fetchSelfieObjectUrl',
      'issueCaptureChallenge',
      'listMyTrustedDevices',
      'registerMyTrustedDevice',
      'revokeMyTrustedDevice',
      'listWorkspaceTrustedDevices',
      'decideTrustedDevice',
      'listVerificationReviews',
      'decideVerificationReview',
      'appealVerificationReview',
      'getVerificationTimeline',
      'purgeExpiredSelfies',
      'uploadCorrectionProof',
    ];
    for (const fn of requiredMethods) {
      assert.ok(src.includes(`${fn}:`), `hrApi missing method: ${fn}`);
    }
  });
});
