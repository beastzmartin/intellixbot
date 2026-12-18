import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_ACTIVE_WORKSPACE_MODULES,
  OPT_IN_WORKSPACE_MODULES,
  getRequiredModuleForRoute,
  isWorkspaceModuleVisible,
} from '../../src/lib/workspace/module-visibility.ts';
import { evaluateRouteAccess } from '../../src/lib/workspace/route-access.ts';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';

describe('Universal Records & Inventory web navigation and opt-in module gates', () => {
  it('keeps records and inventory opt-in and excluded from default active modules', () => {
    assert.equal(OPT_IN_WORKSPACE_MODULES.has('records'), true);
    assert.equal(OPT_IN_WORKSPACE_MODULES.has('inventory'), true);
    assert.equal(DEFAULT_ACTIVE_WORKSPACE_MODULES.includes('records'), false);
    assert.equal(DEFAULT_ACTIVE_WORKSPACE_MODULES.includes('inventory'), false);
    assert.equal(DEFAULT_ACTIVE_WORKSPACE_MODULES.includes('tasks'), true);
  });

  it('keeps records and inventory invisible when enabledModules is null/unset or omitted', () => {
    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'records',
        workspaceType: 'BUSINESS',
        enabledModules: null,
        isOwner: true,
      }),
      false,
    );
    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'inventory',
        workspaceType: 'BUSINESS',
        enabledModules: ['tasks', 'projects'],
        isOwner: true,
      }),
      false,
    );
    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'inventory',
        workspaceType: 'BUSINESS',
        enabledModules: ['tasks', 'inventory'],
        isOwner: true,
      }),
      false,
      'Inventory requires records prerequisite module to also be active',
    );
  });

  it('shows records when explicitly enabled, and inventory only in non-personal workspaces with records', () => {
    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'records',
        workspaceType: 'PERSONAL',
        enabledModules: ['tasks', 'records'],
        isOwner: true,
      }),
      true,
    );
    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'inventory',
        workspaceType: 'PERSONAL',
        enabledModules: ['tasks', 'records', 'inventory'],
        isOwner: true,
      }),
      false,
    );
    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'inventory',
        workspaceType: 'BUSINESS',
        enabledModules: ['tasks', 'records', 'inventory'],
        isOwner: true,
      }),
      true,
    );
  });

  it('maps /records and /inventory prefixes and keeps /settings/resources accessible before activation', () => {
    assert.equal(getRequiredModuleForRoute('/records'), 'records');
    assert.equal(getRequiredModuleForRoute('/records/import'), 'records');
    assert.equal(getRequiredModuleForRoute('/inventory'), 'inventory');
    assert.equal(getRequiredModuleForRoute('/inventory/locations'), 'inventory');
    assert.equal(getRequiredModuleForRoute('/settings/resources'), null);
  });

  it('hides records and inventory navigation items when modules are not enabled, and shows them when enabled and permitted', () => {
    const offGroups = filterFallbackNavigationGroups(
      {
        workspaceType: 'BUSINESS',
        isOwner: false,
        isExternalClientOnly: false,
        enabledModules: ['tasks', 'projects'],
        hasPermission: (k) => k === 'records.read' || k === 'inventory.read' || k === 'inventory.locations.read',
      },
      (m) => isWorkspaceModuleVisible({ ...m, moduleKey: m.moduleKey as any }),
    );
    const offHrefs = offGroups.flatMap((g) => g.items.map((i) => i.href));
    assert.equal(offHrefs.includes('/records'), false);
    assert.equal(offHrefs.includes('/inventory'), false);
    assert.equal(offHrefs.includes('/inventory/locations'), false);

    const onGroups = filterFallbackNavigationGroups(
      {
        workspaceType: 'BUSINESS',
        isOwner: false,
        isExternalClientOnly: false,
        enabledModules: ['tasks', 'records', 'inventory'],
        hasPermission: (k) => k === 'records.read' || k === 'inventory.read' || k === 'inventory.locations.read',
      },
      (m) => isWorkspaceModuleVisible({ ...m, moduleKey: m.moduleKey as any }),
    );
    const onHrefs = onGroups.flatMap((g) => g.items.map((i) => i.href));
    assert.equal(onHrefs.includes('/records'), true);
    assert.equal(onHrefs.includes('/inventory'), true);
    assert.equal(onHrefs.includes('/inventory/locations'), true);
  });

  it('blocks /records and /inventory route access when module is disabled or permission is missing', () => {
    const disabledRes = evaluateRouteAccess({
      href: '/records/import',
      workspaceType: 'BUSINESS',
      enabledModules: ['tasks'],
      hasPermission: () => true,
    });
    assert.equal(disabledRes.allowed, false);
    assert.equal(disabledRes.reason, 'module_disabled');

    const deniedPermRes = evaluateRouteAccess({
      href: '/inventory/locations',
      workspaceType: 'BUSINESS',
      enabledModules: ['tasks', 'records', 'inventory'],
      hasPermission: (k) => k === 'inventory.read',
      isModuleVisible: (m) =>
        isWorkspaceModuleVisible({
          moduleKey: m as any,
          workspaceType: 'BUSINESS',
          enabledModules: ['tasks', 'records', 'inventory'],
        }),
    });
    assert.equal(deniedPermRes.allowed, false);
    assert.equal(deniedPermRes.reason, 'permission_denied');

    const allowedSettingsRes = evaluateRouteAccess({
      href: '/settings/resources',
      workspaceType: 'BUSINESS',
      enabledModules: ['tasks'],
      hasPermission: (k) => k === 'resources.settings.read',
    });
    assert.equal(allowedSettingsRes.allowed, true);
  });

  it('uses apiDownloadBlob for template and export downloads rather than raw fetch', () => {
    const apiPath = path.join(process.cwd(), 'src', 'lib', 'api', 'resources.api.ts');
    const src = fs.readFileSync(apiPath, 'utf8');
    assert.match(src, /apiDownloadBlob\(/);
    assert.doesNotMatch(src, /window\.open\(/);
    assert.doesNotMatch(src, /\bfetch\(/);
  });
});
