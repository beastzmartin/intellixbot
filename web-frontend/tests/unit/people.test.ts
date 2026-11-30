import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMapping, autoMap, buildMatrix, cellValue, CSV_TEMPLATE, deliveryText, parseCsv, roleValue, setCell, splitPermission, toCsv,
} from '../../src/lib/people/helpers.ts';

test('csv: quotes, escapes, embedded separators, BOM and CRLF', () => {
  assert.deepEqual(parseCsv('﻿Name,Email\r\n"Doe, ""J""",a@b.co\r\n\r\n"x\ny",z\n'), [
    ['Name', 'Email'], ['Doe, "J"', 'a@b.co'], ['x\ny', 'z'],
  ]);
  assert.deepEqual(parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
});

test('csv: columns map automatically and the template round-trips', () => {
  assert.deepEqual(autoMap(['Employee ID', 'Full Name*', 'Mobile Number', 'E-mail', 'Dept', 'Notes']), {
    employeeCode: 0, fullName: 1, phoneNumber: 2, email: 3, department: 4,
  });
  const [head, ...rows] = parseCsv(CSV_TEMPLATE);
  const map = autoMap(head);
  assert.equal(Object.keys(map).length, 8);
  assert.equal(applyMapping(rows, map)[0].email, 'asha@example.com');
});

test('csv: exported cells cannot run as formulas; phone numbers survive', () => {
  assert.equal(toCsv([['=1+1', '+14155550100', '-2', 'a"b']]), `'=1+1,+14155550100,'-2,"a""b"`);
});

test('matrix: permissions land in the right column', () => {
  assert.deepEqual(splitPermission('workspace.members.read'), { module: 'workspace.members', action: 'View' });
  assert.equal(splitPermission('task.assign').action, 'Assign');
  assert.equal(splitPermission('leave.reject').action, 'Approve');
  assert.equal(splitPermission('project.archive').action, 'Delete');
  assert.equal(splitPermission('task.complete').action, 'Edit');
  assert.ok(!buildMatrix(['organization.read', 'task.read']).some((r) => r.module === 'organization'));
});

test('matrix: overrides set, mix, and clear', () => {
  let o = setCell(['task.read'], 'OWN', []);
  assert.equal(cellValue(['task.read'], o), 'OWN');
  o = setCell(['task.update', 'task.move'], 'NO_ACCESS', o);
  assert.equal(o.length, 3);
  assert.equal(cellValue(['task.read', 'task.update'], o), 'MIXED');
  assert.equal(setCell(['task.read', 'task.update', 'task.move'], '', o).length, 0);
  assert.equal(roleValue(['a', 'b'], [{ key: 'a', scope: 'ALL' }]), 'Partial');
});

test('delivery is never overstated', () => {
  assert.match(deliveryText('SENT'), /Accepted by the provider/);
  assert.match(deliveryText('FAILED', 'Template rejected'), /Template rejected/);
  assert.match(deliveryText('PENDING'), /Not sent/);
});
