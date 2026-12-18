import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import ts from 'typescript';

const SRC = path.resolve(import.meta.dirname, '..', '..', 'src', 'lib');

function load(file: string, modules: Record<string, unknown>): Record<string, any> {
  const code = ts.transpileModule(fs.readFileSync(path.join(SRC, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const module = { exports: {} as Record<string, any> };
  vm.runInNewContext(code, { module, exports: module.exports, require: (id: string) => modules[id] });
  return module.exports;
}

const errors = load('api/errors.ts', {});
const gate = load('tasks/workload-confirmation.ts', { '../api/errors': errors });
const confirmErr = () => new errors.ApiError({ status: 400, code: 'WORKLOAD_CONFIRMATION_REQUIRED', detail: 'Asha is overloaded.' });

describe('Web workload confirmation (DEC-457)', () => {
  it('resends with the override only after the person agrees', async () => {
    const asked: string[] = [];
    gate.setWorkloadConfirm((m: string) => (asked.push(m), true));
    const calls: boolean[] = [];
    const out = await gate.withWorkloadConfirmation(async (override: boolean) => {
      calls.push(override);
      if (!override) throw confirmErr();
      return 'ok';
    });
    assert.equal(out, 'ok');
    assert.deepEqual(calls, [false, true]);
    assert.deepEqual(asked, ['Asha is overloaded.']);
  });

  it('keeps the error when the person cancels, and never asks for other errors', async () => {
    gate.setWorkloadConfirm(() => false);
    await assert.rejects(gate.withWorkloadConfirmation(async () => { throw confirmErr(); }), /overloaded/);
    let asked = false;
    gate.setWorkloadConfirm(() => (asked = true));
    const blocked = new errors.ApiError({ status: 400, code: 'WORKLOAD_OVERLOAD_BLOCKED', detail: 'Blocked.' });
    await assert.rejects(gate.withWorkloadConfirmation(async () => { throw blocked; }), /Blocked/);
    assert.equal(asked, false);
    gate.setWorkloadConfirm(null);
  });

  it('tasksApi routes assignee changes through the confirmation step', () => {
    const api = fs.readFileSync(path.join(SRC, 'api', 'tasks.api.ts'), 'utf8');
    assert.match(api, /assignUsers: async[\s\S]{0,400}withWorkloadConfirmation/);
    assert.match(api, /updateTask: async[\s\S]{0,800}overrideOverloadWarning: override/);
  });
});
