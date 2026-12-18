import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const WEB_ROOT = path.resolve(import.meta.dirname, '../..');

function readWebFile(relPath: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, relPath), 'utf8');
}

describe('PHX-024 Payroll & Payslip Web UI Guarantees (Part 6.1)', () => {
  it('payslips page keys rows by immutable payslip id and displays run identity and reversed badges', () => {
    const src = readWebFile('src/app/hrms/payroll/payslips/page.tsx');
    assert.match(src, /items\.map\(\(p\)\s*=>\s*\(\s*<tr key=\{p\.id\}/);
    assert.match(src, /p\.runNumber/);
    assert.match(src, /p\.runType/);
    assert.match(src, /p\.isReversed\s*\|\|\s*p\.runStatus\s*===\s*'REVERSED'/);
    assert.doesNotMatch(src, /key=\{p\.periodKey\}/);
  });

  it('My Workplace payslips panel keys by immutable payslip id and distinguishes multiple same-month runs', () => {
    const src = readWebFile('src/components/workplace/MyWorkplacePayBenefitsPanel.tsx');
    assert.match(src, /payslips\.map\(\(p\)\s*=>\s*\(\s*<div key=\{p\.id\}/);
    assert.match(src, /p\.runType/);
    assert.match(src, /p\.runNumber/);
    assert.match(src, /p\.isReversed\s*\|\|\s*p\.runStatus\s*===\s*'REVERSED'/);
    assert.doesNotMatch(src, /key=\{p\.periodKey\}/);
  });

  it('HRMS self-service portal keys payslips by id and surfaces run metadata', () => {
    const src = readWebFile('src/app/hrms/me/page.tsx');
    assert.match(src, /\(portal\.payslips \|\| \[\]\)\.map\(\(ps: any\) => \(\s*<tr key=\{ps\.id\}>/);
    assert.match(src, /ps\.runNumber \|\| ps\.payrollRun\?\.runNumber/);
    assert.match(src, /ps\.runType \|\| ps\.payrollRun\?\.runType/);
  });

  it('payroll runs page guards rapid repeat actions with a synchronous ref lock and distinguishes published vs paid status', () => {
    const src = readWebFile('src/app/hrms/payroll/runs/page.tsx');
    assert.match(src, /actionInFlightRef\s*=\s*useRef\(false\)/);
    assert.match(src, /if \(actionInFlightRef\.current\) return;/);
    assert.match(src, /Payslips published:/);
    assert.match(src, /Paid reconciled:/);
  });

  it('hrmsPayrollApi sanitizes download filenames, defers revokeObjectURL, and supports payrollRunId filter', () => {
    const src = readWebFile('src/lib/api/hrms-payroll.api.ts');
    assert.match(src, /replace\(\/\[\^A-Za-z0-9\._-\]\/g,\s*'_'\)/);
    // The deferred revoke lives in the shared download helper (client.ts) that this API uses.
    assert.match(src, /triggerBrowserBlobDownload\(blob,\s*filename\)/);
    assert.match(readWebFile('src/lib/api/client.ts'), /setTimeout\(\(\)\s*=>\s*\{?\s*URL\.revokeObjectURL\(url\);?\s*\}?,\s*1000\)/);
    assert.match(src, /payrollRunId\?:\s*string/);
  });
});
