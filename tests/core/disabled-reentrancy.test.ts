import { describe, expect, it } from 'vitest';
import { createTreeList, InvalidOperationError, type TreeList } from '../../src/index.js';

interface Item { id: string; disabled?: boolean; children?: readonly Item[] }
const items: readonly Item[] = [
  { id: 'a', children: [{ id: 'b' }, { id: 'blocked', disabled: true, children: [{ id: 'hidden' }] }] },
  { id: 'other' },
];

describe('Disabled predicate reentrancy', () => {
  it.each(['independent', 'cascade'] as const)('rejects recursive %s selection atomically', mode => {
    let armed = false;
    let tree!: TreeList<Item>;
    tree = createTreeList<Item>({
      items, getItemId: item => item.id, selection: { type: 'checkbox', mode },
      isItemDisabled: item => {
        if (armed && item.id === (mode === 'cascade' ? 'b' : 'a')) tree.selectItem(item.id);
        return !!item.disabled;
      },
    });
    armed = true;
    expect(() => tree.selectItem('a')).toThrow(InvalidOperationError);
    expect(tree.getState().selectedIds).toEqual([]);
    armed = false;
    tree.selectItem('a');
    expect(tree.getState().selectedIds).toEqual(mode === 'cascade' ? ['a', 'b'] : ['a']);
  });

  it('guards public Disabled queries and releases the guard after errors', () => {
    let action: (() => void) | undefined;
    let tree!: TreeList<Item>;
    tree = createTreeList<Item>({
      items, getItemId: item => item.id,
      isItemDisabled: item => { action?.(); return !!item.disabled; },
    });
    action = () => { tree.isItemDisabled('a'); };
    expect(() => tree.isItemDisabled('a')).toThrow(InvalidOperationError);
    const failure = Error('predicate');
    action = () => { throw failure; };
    expect(() => tree.isItemDisabled('a')).toThrow(failure);
    action = undefined;
    expect(tree.isItemDisabled('a')).toBe(false);
    expect(tree.isItemDisabled('blocked')).toBe(true);
    tree.selectItem('other');
    expect(tree.getState().selectedIds).toEqual(['other']);
  });

  it('bounds cycles involving different items', () => {
    let armed = false;
    let tree!: TreeList<Item>;
    tree = createTreeList<Item>({
      items, getItemId: item => item.id,
      isItemDisabled: item => {
        if (armed) tree.isItemDisabled(item.id === 'a' ? 'b' : 'a');
        return !!item.disabled;
      },
    });
    armed = true;
    expect(() => tree.isItemDisabled('a')).toThrow(InvalidOperationError);
    armed = false;
    expect(tree.isItemDisabled('a')).toBe(false);
  });

  it('allows independent nested Disabled queries', () => {
    let tree!: TreeList<Item>;
    tree = createTreeList<Item>({
      items, getItemId: item => item.id,
      isItemDisabled: item => item.id === 'a' ? tree.isItemDisabled('blocked') : !!item.disabled,
    });
    expect(tree.isItemDisabled('a')).toBe(true);
    expect(tree.isItemDisabled('other')).toBe(false);
  });

  it('keeps ordinary Cascade barriers and controlled proposals intact', () => {
    const proposals: unknown[] = [];
    const tree = createTreeList<Item>({
      items, getItemId: item => item.id, selection: { type: 'checkbox', mode: 'cascade' },
      selectedIds: ['other'], isItemDisabled: item => !!item.disabled,
      onSelectedIdsChange: event => { proposals.push(event); },
    });
    tree.selectItem('a');
    expect(tree.getState().selectedIds).toEqual(['other']);
    expect(proposals).toEqual([expect.objectContaining({
      selectedIds: ['a', 'b', 'other'], addedIds: ['a', 'b'], removedIds: [],
    })]);
  });
});
