/**
 * Rules for single-key page shortcuts (N, P, /, J, K). Framework-free so they can be unit tested;
 * `useShortcuts` in components/workspace-ui wires them to the window.
 */

export interface KeyLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
}

export interface TargetLike {
  closest?: (selector: string) => unknown;
  isContentEditable?: boolean;
}

/**
 * A plain key press on the page itself: not while typing, not with modifier keys, not while a dialog is open
 * (dialogs own the keyboard), and not when something else already handled it.
 */
export function shouldHandleShortcut(e: KeyLike, target: TargetLike | null, dialogOpen: boolean): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return false;
  if (dialogOpen) return false;
  if (target?.isContentEditable) return false;
  if (target?.closest?.('input, textarea, select, [contenteditable="true"], [role="textbox"], [role="combobox"]')) return false;
  return true;
}

/** Normalised key name for the map: letters lower-case, everything else as is. */
export function shortcutKey(e: KeyLike): string {
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

/** Index of the row to focus for J (next) / K (previous); -1 → first row. Clamped to the list. */
export function nextRowIndex(current: number, count: number, direction: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0) return direction === 1 ? 0 : count - 1;
  return Math.max(0, Math.min(count - 1, current + direction));
}
