import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import ts from 'typescript';

import {
  MAX_FOLDER_DEPTH,
  buildFolderTree,
  canCreateChildFolder,
  collectSubtreeFolderIds,
  getFolderBreadcrumbs,
  validateFolderMove,
  type FolderLike,
} from '../../src/lib/projects/folder-tree.ts';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';
import {
  filterAuthorizedCommandDescriptors,
} from '../../src/lib/navigation/command-palette.ts';
import {
  isWorkspaceModuleVisible,
  type WorkspaceModuleKey,
} from '../../src/lib/workspace/module-visibility.ts';
import { evaluateRouteAccess, getRoutePermission } from '../../src/lib/workspace/route-access.ts';
import {
  REVERSIBLE_TRANSACTION_TYPES,
  filterValidTransferLocations,
  validatePositiveDecimalInput,
} from '../../src/components/inventory/stock/stock-constants.ts';

const WEB_ROOT = path.resolve(import.meta.dirname, '../..');
const SRC_ROOT = path.join(WEB_ROOT, 'src');
const REPO_ROOT = path.resolve(WEB_ROOT, '..');
const req = createRequire(import.meta.url);

interface RecordedFetch {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function loadTsModule(
  relativeFromSrc: string,
  options: {
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
    windowExtras?: Record<string, unknown>;
    navigatorExtras?: Record<string, unknown>;
    NotificationMock?: unknown;
  } = {},
) {
  const cache = new Map<string, any>();
  const storage = new Map<string, string>();
  const sessionStorageMap = new Map<string, string>();

  const windowObj: Record<string, unknown> = {
    location: {
      origin: 'https://dash.intellix.test',
      pathname: '/dashboard',
      hostname: 'dash.intellix.test',
      protocol: 'https:',
    },
    isSecureContext: true,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
    sessionStorage: {
      getItem: (k: string) => sessionStorageMap.get(k) ?? null,
      setItem: (k: string, v: string) => void sessionStorageMap.set(k, v),
      removeItem: (k: string) => void sessionStorageMap.delete(k),
    },
    DispatchEvent: undefined,
    dispatchEvent: () => true,
    CustomEvent: class CustomEventMock {
      type: string;
      detail: unknown;
      constructor(type: string, init?: { detail?: unknown }) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    PushManager: function PushManagerMock() {},
    ...(options.NotificationMock !== undefined ? { Notification: options.NotificationMock } : {}),
    navigator: options.navigatorExtras || {},
    ...(options.windowExtras || {}),
  };

  const resolveTsPath = (absBase: string): string => {
    if (fs.existsSync(absBase) && fs.statSync(absBase).isFile()) return absBase;
    if (fs.existsSync(`${absBase}.ts`)) return `${absBase}.ts`;
    if (fs.existsSync(`${absBase}.tsx`)) return `${absBase}.tsx`;
    if (fs.existsSync(path.join(absBase, 'index.ts'))) return path.join(absBase, 'index.ts');
    throw new Error(`Cannot resolve TS module: ${absBase}`);
  };

  const loadAbs = (absPath: string): any => {
    const resolved = resolveTsPath(absPath);
    if (cache.has(resolved)) return cache.get(resolved);
    const source = fs.readFileSync(resolved, 'utf8');
    const js = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
    }).outputText;
    const mod = { exports: {} as any };
    cache.set(resolved, mod.exports);

    const localRequire = (specifier: string) => {
      if (specifier.startsWith('@/')) {
        return loadAbs(path.join(SRC_ROOT, specifier.slice(2)));
      }
      if (specifier.startsWith('.')) {
        return loadAbs(path.resolve(path.dirname(resolved), specifier));
      }
      return req(specifier);
    };

    const globals: Record<string, unknown> = {
      module: mod,
      exports: mod.exports,
      require: localRequire,
      __filename: resolved,
      __dirname: path.dirname(resolved),
      console,
      process,
      Buffer,
      setTimeout,
      clearTimeout,
      URL,
      URLSearchParams,
      FormData,
      Blob,
      File,
      Response,
      Headers,
      AbortController,
      crypto: globalThis.crypto,
      atob: globalThis.atob,
      btoa: globalThis.btoa,
      fetch: options.fetchImpl || globalThis.fetch,
      window: windowObj,
      document: { cookie: '' },
      navigator: options.navigatorExtras || {},
      ...(options.NotificationMock !== undefined ? { Notification: options.NotificationMock } : {}),
    };

    windowObj.navigator = globals.navigator;

    const keys = Object.keys(globals);
    const fn = vm.runInNewContext(`(function(${keys.join(',')}){${js}\n})`, {
      filename: resolved,
    });
    fn(...keys.map((k) => globals[k]));
    return mod.exports;
  };

  return {
    exports: loadAbs(path.join(SRC_ROOT, relativeFromSrc)),
    loadAbs,
    storage,
    sessionStorageMap,
  };
}

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createRecordingFetch(responder: (req: RecordedFetch) => Response | Promise<Response>) {
  const calls: RecordedFetch[] = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    const rawHeaders = new Headers(init?.headers || {});
    const headers: Record<string, string> = {};
    rawHeaders.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    let body: unknown = init?.body ?? null;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        // leave string
      }
    }
    const rec: RecordedFetch = {
      url,
      method: (init?.method || 'GET').toUpperCase(),
      headers,
      body,
    };
    calls.push(rec);
    return responder(rec);
  };
  return { calls, fetchImpl };
}

describe('Part 10 — Inventory Stock Operations', () => {
  it('generates payload-scoped idempotency keys that prevent duplicate submissions and rotate on edit or reset', () => {
    const { fetchImpl, calls } = createRecordingFetch(() => makeJsonResponse({ transaction: { id: 'tx_1' } }));
    const { exports: inv } = loadTsModule('lib/api/inventory-ops.api.ts', { fetchImpl });

    const mgr = new inv.StockCommandKeyManager('receipt');
    const k1 = mgr.keyFor({ locId: 'loc_1', qty: '10' });
    const k2 = mgr.keyFor({ locId: 'loc_1', qty: '10' });
    assert.equal(k1, k2, 'Identical payload retry must reuse same idempotency key');

    // Transient 5xx preserves the key for safe retry
    mgr.onError({ status: 503 });
    assert.equal(mgr.keyFor({ locId: 'loc_1', qty: '10' }), k1);

    const k3 = mgr.keyFor({ locId: 'loc_1', qty: '12' });
    assert.notEqual(k3, k1, 'Modified payload must rotate idempotency key');

    mgr.onSuccess();
    const k4 = mgr.keyFor({ locId: 'loc_1', qty: '12' });
    assert.notEqual(k4, k3, 'onSuccess after submit must generate a fresh key');
    assert.equal(calls.length, 0);
  });

  it('calls backend-authoritative stock, transfer, reservation, valuation, history, reconciliation & reversal APIs with authenticated transport', async () => {
    const { fetchImpl, calls } = createRecordingFetch(() => makeJsonResponse({ ok: true, items: [] }));
    const { exports: inv, loadAbs } = loadTsModule('lib/api/inventory-ops.api.ts', { fetchImpl });
    const client = loadAbs(path.join(SRC_ROOT, 'lib/api/client.ts'));
    client.setAccessToken('jwt_test_token', 900);

    await inv.inventoryOpsApi.overview('ws_inv_99', 'loc_a');
    await inv.inventoryOpsApi.postReceipt('ws_inv_99', {
      idempotencyKey: 'idem_123',
      locationId: 'loc_a',
      reasonCode: 'MANUAL_RECEIPT',
      lines: [{ itemId: 'item_1', quantity: '5', unitCost: '25.50' }],
    });
    await inv.inventoryOpsApi.reverseTransaction('ws_inv_99', 'tx_old', {
      reason: 'Wrong bin posted',
      idempotencyKey: 'idem_rev',
    });
    await inv.inventoryOpsApi.createTransfer('ws_inv_99', {
      sourceLocationId: 'loc_a',
      destinationLocationId: 'loc_b',
      idempotencyKey: 'idem_trf',
      lines: [{ itemId: 'item_1', quantity: '3' }],
    });
    await inv.inventoryOpsApi.valuation('ws_inv_99');
    await inv.inventoryOpsApi.historical('ws_inv_99', { asOf: '2026-12-01T10:00:00Z', locationId: 'loc_a' });
    await inv.inventoryOpsApi.reconcile('ws_inv_99');

    assert.equal(calls.length, 7);
    for (const c of calls) {
      assert.equal(c.headers.authorization, 'Bearer jwt_test_token');
    }
    assert.ok(calls[0].url.includes('/workspaces/ws_inv_99/inventory/stock/overview?locationId=loc_a'));
    assert.ok(calls[1].url.endsWith('/workspaces/ws_inv_99/inventory/stock/receipts'));
    assert.ok(calls[2].url.endsWith('/workspaces/ws_inv_99/inventory/stock/transactions/tx_old/reverse'));
    assert.ok(calls[3].url.endsWith('/workspaces/ws_inv_99/inventory/transfers'));
    assert.ok(calls[4].url.endsWith('/workspaces/ws_inv_99/inventory/stock/valuation'));
    assert.ok(calls[5].url.includes('/workspaces/ws_inv_99/inventory/stock/history?asOf='));
    assert.ok(calls[6].url.endsWith('/workspaces/ws_inv_99/inventory/stock/reconciliation'));
  });

  it('validates UOM decimals, positive quantities, reversible types, and stock-holding transfer locations', () => {
    assert.equal(validatePositiveDecimalInput('0', { label: 'Quantity' }), 'Quantity must be greater than zero.');
    assert.equal(validatePositiveDecimalInput('0', { allowZero: true, label: 'Unit cost' }), null);
    assert.equal(validatePositiveDecimalInput('-5', { allowZero: true, label: 'Unit cost' }), 'Unit cost must be a valid decimal number without exponents or signs.');
    assert.equal(validatePositiveDecimalInput('1.255', { maxDecimals: 2, label: 'Quantity' }), 'Quantity allows at most 2 decimal place(s).');
    assert.equal(validatePositiveDecimalInput('3.5', { maxDecimals: 0, label: 'Quantity' }), 'Quantity for this unit must be a whole number.');
    assert.equal(validatePositiveDecimalInput('12.50', { maxDecimals: 2, label: 'Quantity' }), null);

    const locs = [
      { id: 'l1', isStockHolding: true, status: 'ACTIVE' },
      { id: 'l2', isStockHolding: false, status: 'ACTIVE' },
      { id: 'l3', isStockHolding: true, status: 'ARCHIVED' },
      { id: 'l4', isStockHolding: true, status: 'ACTIVE' },
    ];
    assert.deepEqual(
      filterValidTransferLocations(locs, 'l1').map((l) => l.id),
      ['l4'],
    );
    assert.ok(REVERSIBLE_TRANSACTION_TYPES.has('RECEIPT'));
    assert.ok(!REVERSIBLE_TRANSACTION_TYPES.has('REVERSAL'));

    const scanSrc = fs.readFileSync(path.join(SRC_ROOT, 'app/inventory/scan/page.tsx'), 'utf8');
    for (const action of ['ADD_TO_RECEIPT', 'ADD_TO_ISSUE', 'OPEN_TRANSFER', 'RECEIVE_TRANSFER', 'OPEN_TRANSACTION', 'OPEN_RESERVATION']) {
      assert.ok(scanSrc.includes(action), `Scan page must wire ${action} action to stock views`);
    }
  });
});

describe('Part 10 — Project Folder Management', () => {
  const sampleFolders: FolderLike[] = [
    { id: 'f1', projectId: 'proj_a', parentFolderId: null, name: 'Phase 1', status: 'ACTIVE', sortOrder: 1 },
    { id: 'f2', projectId: 'proj_a', parentFolderId: 'f1', name: 'Design', status: 'ACTIVE', sortOrder: 1 },
    { id: 'f3', projectId: 'proj_a', parentFolderId: 'f2', name: 'Wireframes', status: 'ACTIVE', sortOrder: 1 },
    { id: 'f4', projectId: 'proj_a', parentFolderId: 'f3', name: 'Mobile', status: 'ACTIVE', sortOrder: 1 },
    { id: 'f5', projectId: 'proj_a', parentFolderId: 'f4', name: 'Specs v5', status: 'ACTIVE', sortOrder: 1 },
    { id: 'f_arch', projectId: 'proj_a', parentFolderId: null, name: 'Archived Bin', status: 'ARCHIVED', sortOrder: 2 },
    { id: 'f_other_proj', projectId: 'proj_b', parentFolderId: null, name: 'External Project Folder', status: 'ACTIVE', sortOrder: 1 },
  ];

  it('builds nested trees, breadcrumbs, and enforces MAX_FOLDER_DEPTH = 5', () => {
    const { byId } = buildFolderTree(sampleFolders.filter((f) => f.projectId === 'proj_a'));
    assert.equal(MAX_FOLDER_DEPTH, 5);
    assert.equal(byId.get('f1')?.depth, 1);
    assert.equal(byId.get('f5')?.depth, 5);
    assert.equal(byId.get('f1')?.subtreeHeight, 5);

    assert.deepEqual(
      getFolderBreadcrumbs(byId, 'f4').map((n) => n.name),
      ['Phase 1', 'Design', 'Wireframes', 'Mobile'],
    );
    assert.deepEqual(
      Array.from(collectSubtreeFolderIds(byId, 'f3')).sort(),
      ['f3', 'f4', 'f5'],
    );

    assert.equal(canCreateChildFolder(byId, 'f4').allowed, true);
    assert.equal(canCreateChildFolder(byId, 'f5').allowed, false, 'Cannot exceed MAX_FOLDER_DEPTH');
    assert.equal(canCreateChildFolder(byId, 'f_arch').allowed, false, 'Cannot add child under archived folder');
  });

  it('prevents self-parenting, circular descendants, cross-project moves, depth overflow, and permanent deletion UI', () => {
    const foldersProjA = sampleFolders.filter((f) => f.projectId === 'proj_a');
    const { byId } = buildFolderTree(foldersProjA);
    assert.equal(
      validateFolderMove({ byId, folderId: 'f2', targetParentFolderId: 'f2', sourceProjectId: 'proj_a', targetProjectId: 'proj_a' }).valid,
      false,
    );
    assert.equal(
      validateFolderMove({ byId, folderId: 'f2', targetParentFolderId: 'f4', sourceProjectId: 'proj_a', targetProjectId: 'proj_a' }).valid,
      false,
    );
    assert.equal(
      validateFolderMove({ byId, folderId: 'f1', targetParentFolderId: 'f_arch', sourceProjectId: 'proj_a', targetProjectId: 'proj_a' }).valid,
      false,
    );
    assert.equal(
      validateFolderMove({
        byId,
        folderId: 'f3',
        targetParentFolderId: 'f_other_proj',
        sourceProjectId: 'proj_a',
        targetProjectId: 'proj_a',
      }).valid,
      false,
    );

    const siblingLeaf: FolderLike = { id: 'f_side', projectId: 'proj_a', parentFolderId: 'f1', name: 'Side', status: 'ACTIVE' };
    const leafUnderSide: FolderLike = { id: 'f_side_child', projectId: 'proj_a', parentFolderId: 'f_side', name: 'SideChild', status: 'ACTIVE' };
    const { byId: byIdWithSubtree } = buildFolderTree([...foldersProjA, siblingLeaf, leafUnderSide]);
    const depthOverflow = validateFolderMove({
      byId: byIdWithSubtree,
      folderId: 'f_side',
      targetParentFolderId: 'f4',
      sourceProjectId: 'proj_a',
      targetProjectId: 'proj_a',
    });
    assert.equal(depthOverflow.valid, false);
    assert.match(depthOverflow.reason || '', /maximum 5-level/i);

    const panelSrc = fs.readFileSync(path.join(SRC_ROOT, 'components/projects/ProjectFoldersPanel.tsx'), 'utf8');
    assert.ok(!panelSrc.includes('DELETE /folders'), 'No permanent folder deletion route exposed');
    assert.ok(panelSrc.includes('archiveFolder') || panelSrc.includes("status === 'ARCHIVED'"));
  });

  it('routes folder requests via authenticated apiClient and tracks workspace-switch abort boundary for /folders and /teams', async () => {
    const { fetchImpl, calls } = createRecordingFetch(() => makeJsonResponse([]));
    const { exports: foldersMod, loadAbs } = loadTsModule('lib/api/folders.api.ts', { fetchImpl });
    const client = loadAbs(path.join(SRC_ROOT, 'lib/api/client.ts'));
    client.setAccessToken('jwt_folder_tok', 900);

    await foldersMod.foldersApi.listByProject('proj_1');
    await foldersMod.foldersApi.moveFolder('f_1', { parentFolderId: null, projectId: 'proj_2' });
    await foldersMod.foldersApi.moveTaskList('tl_1', { folderId: 'f_1', projectId: 'proj_1' });

    assert.equal(calls.length, 3);
    assert.ok(calls.every((c) => c.headers.authorization === 'Bearer jwt_folder_tok'));
    assert.ok(calls[0].url.endsWith('/projects/proj_1/folders'));
    assert.ok(calls[1].url.endsWith('/folders/f_1/move'));
    assert.ok(calls[2].url.endsWith('/task-lists/tl_1/move'));

    const clientSrc = fs.readFileSync(path.join(SRC_ROOT, 'lib/api/client.ts'), 'utf8');
    assert.ok(clientSrc.includes("path.startsWith('/folders')"));
    assert.ok(clientSrc.includes("path.startsWith('/teams')"));
  });
});

describe('Part 10 — AI Ask, Proof Summary & Expense Extraction', () => {
  it('routes POST /workspaces/:id/ai/ask and formats billing/quota/Super-Admin error states', async () => {
    const { fetchImpl, calls } = createRecordingFetch(() =>
      makeJsonResponse({
        answer: 'You have 2 tasks due today.',
        advisory: true,
        lookups: [{ name: 'my_tasks', status: 'SUCCEEDED' }],
        meta: { requestId: 'req_1', model: 'openai/gpt-oss-20b', fallbackUsed: false, latencyMs: 112 },
      }),
    );
    const { exports: aiMod, loadAbs } = loadTsModule('lib/api/ai-workspace.api.ts', { fetchImpl });
    const client = loadAbs(path.join(SRC_ROOT, 'lib/api/client.ts'));
    client.setAccessToken('jwt_ai_1', 900);

    const res = await aiMod.aiWorkspaceApi.ask('ws_ai_1', 'What is due today?');
    assert.equal(res.advisory, true);
    assert.equal(res.lookups[0].status, 'SUCCEEDED');
    assert.ok(calls[0].url.endsWith('/workspaces/ws_ai_1/ai/ask'));
    assert.deepEqual(calls[0].body, { question: 'What is due today?' });
    assert.equal(calls[0].headers.authorization, 'Bearer jwt_ai_1');

    await aiMod.aiWorkspaceApi.extract('ws_ai_1', {
      text: 'Vendor: Acme Supply',
      schema: { type: 'object', properties: { vendor: { type: 'string' } } },
    });
    assert.ok(calls[1].url.endsWith('/workspaces/ws_ai_1/ai/extract'));

    assert.match(aiMod.formatWorkspaceAiError({ code: 'AI_CREDITS_EXHAUSTED' }), /credits|wallet/i);
    assert.match(aiMod.formatWorkspaceAiError({ code: 'AI_QUOTA_EXCEEDED' }), /limit/i);
    assert.match(aiMod.formatWorkspaceAiError({ code: 'AI_DISABLED' }), /disabled/i);
    assert.match(aiMod.formatWorkspaceAiError({ code: 'AI_FORBIDDEN' }), /permission|ai\.use/i);
    assert.match(aiMod.formatWorkspaceAiError({ status: 402, detail: 'Wallet empty' }), /Wallet empty/i);

    const cmdsWithoutAi = filterAuthorizedCommandDescriptors({
      hasResolvedContext: true,
      hasActiveWorkspace: true,
      workspaceType: 'ORGANIZATION',
      hasPermission: (p) => p !== 'ai.use',
      hasWorkplacePermission: () => false,
      isModuleEnabled: () => true,
      canOpenAiAssistant: true,
    });
    assert.ok(!cmdsWithoutAi.some((c) => c.id === 'ask-ai-workspace'));
  });

  it('keeps Proof AI Summary reviewer-gated and non-auto-approving', async () => {
    const { fetchImpl, calls } = createRecordingFetch(() =>
      makeJsonResponse({
        summary: 'Submitted image shows completed installation.',
        analysedFiles: [{ id: 'a1', name: 'done.jpg' }],
        notAnalysed: [],
        advisory: true,
      }),
    );
    const { exports: tasksMod } = loadTsModule('lib/api/tasks.api.ts', { fetchImpl });
    const out = await tasksMod.tasksApi.summarizeCompletionProof('ws_proof_1', 'task_9', 'proof_1');
    assert.equal(out.advisory, true);
    assert.ok(calls[0].url.endsWith('/workspaces/ws_proof_1/tasks/task_9/proofs/ai-summary'));
    assert.deepEqual(calls[0].body, { proofId: 'proof_1' });

    const sectionSrc = fs.readFileSync(path.join(SRC_ROOT, 'components/approvals/ProofAiSummarySection.tsx'), 'utf8');
    assert.ok(sectionSrc.includes('AI-generated advisory observation') || sectionSrc.includes('advisory'));
    assert.ok(!sectionSrc.includes('approveCompletion') && !sectionSrc.includes("decision: 'APPROVED'"));

    const modalSrc = fs.readFileSync(path.join(SRC_ROOT, 'components/tasks/TaskProofModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('ProofAiSummarySection'));
  });

  it('rejects PDFs & oversized images before AI expense extract and enforces confirmation before expense creation', async () => {
    const { fetchImpl, calls } = createRecordingFetch(() =>
      makeJsonResponse({
        title: 'Team lunch',
        amount: '48.50',
        currency: 'USD',
        checks: { consistent: true, issues: [], invalidAmounts: [], lineItemsSum: '48.50' },
        unreadableFields: [],
        advisory: true,
      }),
    );
    const { exports: payrollMod } = loadTsModule('lib/api/hrms-payroll.api.ts', { fetchImpl });

    const pdfErr = payrollMod.validateReceiptImageForAi({
      name: 'invoice.pdf',
      type: 'application/pdf',
      size: 1024,
    } as File);
    assert.match(pdfErr || '', /PDF|image/i);

    const bigErr = payrollMod.validateReceiptImageForAi({
      name: 'huge.png',
      type: 'image/png',
      size: 21 * 1024 * 1024,
    } as File);
    assert.match(bigErr || '', /20 MB/i);

    const okImg = new File(['abc'], 'receipt.jpg', { type: 'image/jpeg' });
    assert.equal(payrollMod.validateReceiptImageForAi(okImg), null);

    const extracted = await payrollMod.hrmsPayrollApi.extractExpenseReceipt('ws_hr_1', okImg);
    assert.equal(extracted.amount, '48.50');
    assert.ok(calls[0].url.endsWith('/workspaces/ws_hr_1/hrms/payroll/expenses/ai-extract'));

    const aiPanelSrc = fs.readFileSync(path.join(SRC_ROOT, 'components/hrms/ExpenseReceiptAiPanel.tsx'), 'utf8');
    assert.ok(aiPanelSrc.includes('onVerifiedChange'), 'Must enforce explicit user confirmation');
    for (const targetFile of [
      'app/hrms/payroll/expenses/page.tsx',
      'app/hrms/me/page.tsx',
      'components/workplace/MyWorkplacePayBenefitsPanel.tsx',
    ]) {
      const src = fs.readFileSync(path.join(SRC_ROOT, targetFile), 'utf8');
      assert.ok(src.includes('ExpenseReceiptAiPanel'), `Missing ExpenseReceiptAiPanel in ${targetFile}`);
      assert.ok(
        src.includes('verifiedChecked='),
        `Missing explicit AI verification checkbox binding in ${targetFile}`,
      );
    }
  });
});

describe('Part 10 — Organizations, Teams, Nav Sync & Route Guards', () => {
  it('hides /organizations from ordinary workspace members while exposing it to authorized org admins', () => {
    const { exports: orgMod } = loadTsModule('lib/api/organizations.api.ts');

    assert.equal(
      orgMod.canUserAdministerAnyOrganization({
        organizations: [{ id: 'org_1', isOwner: false, role: 'MEMBER' }],
        isExternalClientOnly: false,
        hasPermission: (p: string) => ['workspace.read', 'organization.read', 'task.read'].includes(p),
      }),
      false,
      'Ordinary org/workspace MEMBER with organization.read only must not administer organizations',
    );

    assert.equal(
      orgMod.canUserAdministerAnyOrganization({
        organizations: [{ id: 'org_1', isOwner: true, role: 'OWNER' }],
        isExternalClientOnly: false,
        hasPermission: () => false,
      }),
      true,
    );

    const capsMember = orgMod.resolveOrganizationCapabilities(
      {
        id: 'org_1',
        name: 'Acme',
        slug: 'acme',
        status: 'ACTIVE',
        ownerId: 'u_owner',
        members: [{ id: 'm1', organizationId: 'org_1', userId: 'u_member', status: 'ACTIVE', user: { id: 'u_member' }, role: { id: 'r1', key: 'MEMBER', name: 'Member' } }],
      },
      'u_member',
    );
    assert.equal(capsMember.canAdminister, false);
    assert.equal(capsMember.canTransferOwnership, false);
    assert.equal(capsMember.canLeave, true);

    const capsOwner = orgMod.resolveOrganizationCapabilities(
      { id: 'org_1', name: 'Acme', slug: 'acme', status: 'ACTIVE', ownerId: 'u_owner', members: [] },
      'u_owner',
    );
    assert.equal(capsOwner.canAdminister, true);
    assert.equal(capsOwner.canTransferOwnership, true);

    const memberNav = filterFallbackNavigationGroups(
      {
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        isExternalClientOnly: false,
        enabledModules: ['tasks', 'projects', 'departments'],
        hasPermission: (p) => ['workspace.read', 'organization.read', 'team.read', 'task.read'].includes(p),
      },
      (m) => isWorkspaceModuleVisible({ ...m, moduleKey: m.moduleKey as WorkspaceModuleKey }),
    );
    const memberHrefs = memberNav.flatMap((g) => g.items.map((i) => i.href));
    assert.ok(!memberHrefs.includes('/organizations'), 'Ordinary member must not see /organizations');
    assert.ok(memberHrefs.includes('/teams'), 'Member with team.read should see /teams independently of departments module');

    const adminNav = filterFallbackNavigationGroups(
      {
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        isExternalClientOnly: false,
        enabledModules: ['tasks'],
        hasPermission: (p) => ['organization.update', 'team.read'].includes(p),
      },
      (m) => isWorkspaceModuleVisible({ ...m, moduleKey: m.moduleKey as WorkspaceModuleKey }),
    );
    const adminHrefs = adminNav.flatMap((g) => g.items.map((i) => i.href));
    assert.ok(adminHrefs.includes('/organizations'));
    assert.ok(adminHrefs.includes('/teams'));

    // Route access checks
    const orgDenied = evaluateRouteAccess({
      href: '/organizations',
      workspaceType: 'ORGANIZATION',
      hasPermission: (p) => p === 'organization.read',
      isModuleVisible: () => true,
    });
    assert.equal(orgDenied.allowed, false);

    const teamWithoutDeptsAllowed = evaluateRouteAccess({
      href: '/teams',
      workspaceType: 'ORGANIZATION',
      hasPermission: (p) => p === 'team.read',
      isModuleVisible: (m) => m === 'tasks',
    });
    assert.equal(teamWithoutDeptsAllowed.allowed, true);
  });

  it('keeps backend navigation registry aligned on /teams and /organizations', () => {
    const backendNav = fs.readFileSync(
      path.join(REPO_ROOT, 'backend/src/modules/user-context/constants/navigation-registry.constant.ts'),
      'utf8',
    );
    assert.ok(backendNav.includes("href: '/teams'"));
    assert.ok(backendNav.includes("href: '/organizations'"));
    assert.ok(backendNav.includes("'organization.update'"));
    assert.ok(backendNav.includes("'team.read'"));
  });

  it('aligns organization reconciliation and team migration API contracts with backend services', async () => {
    const { fetchImpl, calls } = createRecordingFetch((req) => {
      if (req.url.endsWith('/lifecycle/reconcile-preview')) {
        return makeJsonResponse({
          organizationId: 'org_1',
          organizationStatus: 'ACTIVE',
          staleWorkspaceAccess: [{ membershipId: 'wm_1', workspaceId: 'ws_1', userId: 'u_2', issue: 'ORG_MEMBER_SUSPENDED' }],
          ownerConflicts: [],
          orphanedApprovalSeats: [{ id: 'seat_1', workspaceId: 'ws_1', userId: 'u_2' }],
          adminOwnedWorkspaces: [{ workspaceId: 'ws_2', name: 'Ops', ownerId: 'u_3' }],
          summary: { staleCount: 1, ownerConflictCount: 0, orphanedSeatCount: 1, adminOwnedWorkspaceCount: 1 },
        });
      }
      if (req.url.endsWith('/teams/migration-preview')) {
        return makeJsonResponse({
          organizationId: 'org_1',
          summary: { totalTeams: 3, alreadyWorkspaceLinked: 1, autoMappableCount: 1, exceptionCount: 1 },
          autoMappable: [{ teamId: 't_1', name: 'Platform', targetWorkspaceId: 'ws_1', targetWorkspaceName: 'Core', inferredDepartmentId: null, memberCount: 4 }],
          exceptions: [{ teamId: 't_2', name: 'Shared', reason: 'AMBIGUOUS_MULTIPLE_WORKSPACES', candidateWorkspaceIds: ['ws_1', 'ws_2'], memberCount: 2 }],
          alreadyMapped: [{ teamId: 't_3', name: 'Ops', workspaceId: 'ws_2', migrationBatchId: null }],
        });
      }
      return makeJsonResponse({ ok: true });
    });

    const { exports: orgMod } = loadTsModule('lib/api/organizations.api.ts', { fetchImpl });
    const { exports: teamsMod } = loadTsModule('lib/api/teams.api.ts', { fetchImpl });

    const orgPrev = await orgMod.organizationsApi.previewReconciliation('org_1');
    assert.equal(orgPrev.summary.staleCount, 1);
    assert.equal(orgPrev.summary.orphanedSeatCount, 1);
    assert.equal(orgPrev.staleWorkspaceAccess[0].issue, 'ORG_MEMBER_SUSPENDED');
    assert.ok(orgMod.ORG_STALE_ISSUE_LABEL[orgPrev.staleWorkspaceAccess[0].issue]);

    const teamPrev = await teamsMod.teamsApi.previewLegacyMigration('org_1');
    assert.equal(teamPrev.summary.alreadyWorkspaceLinked, 1);
    assert.equal(teamPrev.autoMappable[0].name, 'Platform');
    assert.equal(teamPrev.autoMappable[0].targetWorkspaceName, 'Core');
    assert.equal(teamPrev.exceptions[0].reason, 'AMBIGUOUS_MULTIPLE_WORKSPACES');
    assert.ok(teamsMod.TEAM_MIGRATION_REASON_LABEL[teamPrev.exceptions[0].reason]);
    assert.equal(calls.length, 2);
  });

  it('removes redundant inner RouteAccessGate wrappers while AppShell enforces central route gating', () => {
    const appShell = fs.readFileSync(path.join(SRC_ROOT, 'components/layout/AppShell.tsx'), 'utf8');
    assert.ok(appShell.includes('<RouteAccessGate>{children}</RouteAccessGate>'));

    for (const rel of [
      'app/inventory/page.tsx',
      'app/inventory/stock/page.tsx',
      'app/inventory/scan/page.tsx',
      'app/inventory/categories/page.tsx',
      'app/inventory/labels/page.tsx',
      'app/inventory/locations/page.tsx',
      'app/inventory/replenishment/page.tsx',
      'app/inventory/requests/page.tsx',
      'app/inventory/templates/page.tsx',
      'app/inventory/units/page.tsx',
      'app/records/page.tsx',
      'app/records/[id]/page.tsx',
      'app/records/import/page.tsx',
      'app/records/types/page.tsx',
      'app/settings/resources/page.tsx',
    ]) {
      const content = fs.readFileSync(path.join(SRC_ROOT, rel), 'utf8');
      assert.ok(!content.includes('RouteAccessGate'), `Redundant RouteAccessGate still present in ${rel}`);
    }
  });
});

describe('Part 10 — Web Push Lifecycle & Data Retention Scope', () => {
  it('registers via /push/subscriptions, reconciles expired subs, and never re-prompts after denial', async () => {
    let requestPermissionCount = 0;
    const { fetchImpl, calls } = createRecordingFetch((req) => {
      if (req.url.endsWith('/notifications/push-status')) {
        return makeJsonResponse({ webPushEnabled: true, vapidPublicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8', mobilePushEnabled: true });
      }
      if (req.url.endsWith('/push/subscriptions') && req.method === 'POST') {
        return makeJsonResponse({ id: 'sub_srv_1', userId: 'u1', endpoint: 'https://fcm.googleapis.com/fcm/send/abc', platform: 'WEB' }, 201);
      }
      if (req.url.endsWith('/push/subscriptions') && req.method === 'GET') {
        return makeJsonResponse([{ id: 'sub_srv_1', userId: 'u1', endpoint: 'https://fcm.googleapis.com/fcm/send/abc', platform: 'WEB' }]);
      }
      if (req.url.includes('/push/subscriptions/sub_srv_1') && req.method === 'DELETE') {
        return makeJsonResponse({ success: true });
      }
      return makeJsonResponse({});
    });

    let activeBrowserSub: any = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        keys: { p256dh: 'p256dh_key', auth: 'auth_secret' },
      }),
      unsubscribe: async () => {
        activeBrowserSub = null;
        return true;
      },
    };

    const NotificationDenied: any = {
      permission: 'denied',
      requestPermission: async () => {
        requestPermissionCount += 1;
        return 'denied';
      },
    };

    const { exports: pushDenied } = loadTsModule('lib/notifications/webPush.ts', {
      fetchImpl,
      NotificationMock: NotificationDenied,
      navigatorExtras: {
        serviceWorker: {
          getRegistration: async () => ({ pushManager: { getSubscription: async () => activeBrowserSub } }),
        },
      },
    });

    const deniedState = await pushDenied.enableWebPush();
    assert.equal(deniedState.kind, 'denied');
    assert.equal(requestPermissionCount, 0, 'Must NEVER call requestPermission after permission denied');

    const NotificationGranted: any = {
      permission: 'granted',
      requestPermission: async () => {
        requestPermissionCount += 1;
        return 'granted';
      },
    };
    const fakeReg = {
      pushManager: {
        getSubscription: async () => activeBrowserSub,
        subscribe: async () => activeBrowserSub,
      },
    };
    const { exports: pushGranted, storage } = loadTsModule('lib/notifications/webPush.ts', {
      fetchImpl,
      NotificationMock: NotificationGranted,
      navigatorExtras: {
        serviceWorker: {
          register: async () => fakeReg,
          ready: Promise.resolve(fakeReg),
          getRegistration: async () => fakeReg,
        },
      },
    });

    const onState = await pushGranted.enableWebPush();
    assert.equal(onState.kind, 'on');
    assert.equal(onState.subscriptionId, 'sub_srv_1');
    assert.equal(storage.get('atmp.webPushSubscriptionId'), 'sub_srv_1');
    assert.ok(calls.some((c) => c.method === 'POST' && c.url.endsWith('/push/subscriptions')));

    const offState = await pushGranted.disableWebPush();
    assert.equal(offState.kind, 'off');
    assert.ok(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/push/subscriptions/sub_srv_1')));
  });

  it('matches /settings/data-retention route access accurately and discloses non-DR CSV export scope', () => {
    const rule = getRoutePermission('/settings/data-retention');
    assert.equal(rule?.prefix, '/settings/data-retention');
    assert.equal(rule?.section, 'Data & Retention');

    const retentionSrc = fs.readFileSync(path.join(SRC_ROOT, 'app/settings/data-retention/page.tsx'), 'utf8');
    assert.ok(retentionSrc.includes('ATTENDANCE_AND_TASK_CORE_CSVS'));
    assert.ok(retentionSrc.includes('not full database disaster-recovery backups'));
    assert.ok(retentionSrc.includes('setPeriods'));
    assert.ok(retentionSrc.includes('manifest.json'));
  });
});
