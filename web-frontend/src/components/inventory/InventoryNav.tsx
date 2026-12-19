'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Boxes, ClipboardList, Layers, LayoutTemplate, Package, QrCode, ScanLine, Tags, TrendingDown, Warehouse } from 'lucide-react';
import { resourcesApi } from '@/lib/api/resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

/**
 * Master Prompt 05 — inventory section tabs. A tab shows only when its feature is switched on in the
 * workspace and the person holds the permission. Hiding is for clarity only: every page and API
 * still checks access on the server.
 */

export interface InventoryFeatures {
  loaded: boolean;
  enabled: Set<string>;
}

/** Inventory sub-features switched on in the active workspace. Refetched on workspace switch. */
export function useInventoryFeatures(): InventoryFeatures {
  const { activeWorkspaceId } = useWorkspace();
  const [state, setState] = useState<InventoryFeatures>({ loaded: false, enabled: new Set() });
  useEffect(() => {
    let alive = true;
    setState({ loaded: false, enabled: new Set() });
    if (!activeWorkspaceId) return;
    resourcesApi
      .getModulesOverview(activeWorkspaceId)
      .then((o) => {
        if (!alive) return;
        const inv = o.modules.find((m) => m.key === 'inventory');
        setState({ loaded: true, enabled: new Set(inv && inv.workspaceStatus === 'ACTIVE' ? inv.enabledFeatures : []) });
      })
      .catch(() => alive && setState({ loaded: true, enabled: new Set() }));
    return () => {
      alive = false;
    };
  }, [activeWorkspaceId]);
  return state;
}

interface Tab {
  href: string;
  label: string;
  icon: typeof Boxes;
  feature?: string;
  anyOf: string[];
}

const TABS: Tab[] = [
  { href: '/inventory', label: 'Items', icon: Package, anyOf: ['inventory.read'] },
  { href: '/inventory/stock', label: 'Stock', icon: Boxes, feature: 'inventory_stock_ledger', anyOf: ['inventory.stock.read'] },
  { href: '/inventory/requests', label: 'Requests', icon: ClipboardList, feature: 'inventory_task_materials', anyOf: ['inventory.materials.read', 'inventory.materials.request', 'inventory.materials.use'] },
  { href: '/inventory/kits', label: 'Service kits', icon: Layers, feature: 'inventory_task_requirements', anyOf: ['inventory.requirements.read', 'inventory.recipes.manage'] },
  { href: '/inventory/replenishment', label: 'Replenishment', icon: TrendingDown, feature: 'inventory_stock_ledger', anyOf: ['inventory.stock.read'] },
  { href: '/inventory/scan', label: 'Scan', icon: ScanLine, anyOf: ['inventory.read'] },
  { href: '/inventory/labels', label: 'Labels', icon: QrCode, anyOf: ['inventory.read'] },
  { href: '/inventory/locations', label: 'Locations', icon: Warehouse, anyOf: ['inventory.locations.read', 'inventory.locations.manage'] },
  { href: '/inventory/categories', label: 'Categories', icon: Tags, anyOf: ['inventory.read', 'inventory.categories.manage'] },
  { href: '/inventory/templates', label: 'Templates', icon: LayoutTemplate, anyOf: ['resources.templates.view'] },
];

export function InventoryNav() {
  const pathname = usePathname() || '';
  const { activeWorkspace, hasPermission } = useWorkspace();
  const { enabled, loaded } = useInventoryFeatures();
  const owner = Boolean(activeWorkspace?.isOwner);
  const tabs = TABS.filter((t) => (!t.feature || (loaded && enabled.has(t.feature))) && (owner || t.anyOf.some((p) => hasPermission(p))));
  const active = (href: string) => (href === '/inventory' ? pathname === '/inventory' : pathname === href || pathname.startsWith(`${href}/`));
  return (
    <nav aria-label="Inventory sections" className="-mx-1 overflow-x-auto pb-1">
      <ul className="flex min-w-max items-center gap-1 px-1">
        {tabs.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              aria-current={active(t.href) ? 'page' : undefined}
              className={cn(
                'inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                active(t.href) ? 'bg-primary/10 text-primary-ink' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <t.icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Shown in place of a page when its feature is switched off for the workspace. */
export function FeatureOffNotice({ feature, label }: { feature: string; label: string }) {
  const { activeWorkspace } = useWorkspace();
  return (
    <div role="status" className="rounded-2xl border border-border bg-card p-6 text-sm">
      <p className="font-medium text-foreground">{label} is switched off for {activeWorkspace?.name || 'this workspace'}.</p>
      <p className="mt-1 text-muted-foreground">
        An administrator can turn on <code className="rounded bg-muted px-1 py-0.5 text-xs">{feature}</code> in{' '}
        <Link href="/settings/resources" className="text-primary-ink underline-offset-2 hover:underline">
          Settings → Resources
        </Link>
        .
      </p>
    </div>
  );
}
