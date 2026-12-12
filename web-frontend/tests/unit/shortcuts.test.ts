import { describe, it } from 'node:test';
import assert from 'node:assert';
import { nextRowIndex, shortcutKey, shouldHandleShortcut } from '../../src/lib/ui/shortcuts.ts';

const page = { closest: () => null };
const input = { closest: (sel: string) => (sel.includes('input') ? {} : null) };

describe('shouldHandleShortcut', () => {
  it('handles a plain key on the page', () => {
    assert.strictEqual(shouldHandleShortcut({ key: 'n' }, page, false), true);
  });

  it('never fires while typing, with modifiers, in a dialog or after another handler', () => {
    assert.strictEqual(shouldHandleShortcut({ key: 'n' }, input, false), false);
    assert.strictEqual(shouldHandleShortcut({ key: 'n' }, { isContentEditable: true }, false), false);
    assert.strictEqual(shouldHandleShortcut({ key: 'n', metaKey: true }, page, false), false);
    assert.strictEqual(shouldHandleShortcut({ key: 'k', ctrlKey: true }, page, false), false, 'Ctrl+K stays the command palette');
    assert.strictEqual(shouldHandleShortcut({ key: 'j', altKey: true }, page, false), false);
    assert.strictEqual(shouldHandleShortcut({ key: 'n' }, page, true), false);
    assert.strictEqual(shouldHandleShortcut({ key: 'n', defaultPrevented: true }, page, false), false);
  });
});

describe('shortcutKey', () => {
  it('ignores Shift/Caps Lock for letters and keeps other keys', () => {
    assert.strictEqual(shortcutKey({ key: 'N' }), 'n');
    assert.strictEqual(shortcutKey({ key: '/' }), '/');
    assert.strictEqual(shortcutKey({ key: 'Enter' }), 'Enter');
  });
});

describe('nextRowIndex', () => {
  it('starts at the first or last row and stays inside the list', () => {
    assert.strictEqual(nextRowIndex(-1, 5, 1), 0);
    assert.strictEqual(nextRowIndex(-1, 5, -1), 4);
    assert.strictEqual(nextRowIndex(2, 5, 1), 3);
    assert.strictEqual(nextRowIndex(4, 5, 1), 4);
    assert.strictEqual(nextRowIndex(0, 5, -1), 0);
    assert.strictEqual(nextRowIndex(0, 0, 1), -1);
  });
});
