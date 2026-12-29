import { describe, expect, it, vi } from 'vitest';
import { createTreeList, InvalidOperationError, type TreeList } from '../../src/index.js';

interface Item { id: string; label?: string; disabled?: boolean; children?: readonly Item[] }
const items: readonly Item[] = [
  { id: 'a', children: [
    { id: 'b', label: 'before', children: [{ id: 'c', children: [] }] },
    { id: 'd', children: [] },
  ] },
  { id: 'keep', children: [] },
  { id: 'safe', children: [] },
];

describe('Cascade reentrant mutation', () => {
  it.each(['controlled', 'uncontrolled'] as const)('rejects invalidated traversal in %s mode', mode => {
    for (const mutation of ['root', 'descendant', 'sibling', 'update', 'insert', 'expansion'] as const) {
      let action: (() => void) | undefined;
      const onChange = vi.fn();
      let tree!: TreeList<Item>;
      tree = createTreeList<Item>({
        items, getItemId: item => item.id, selection: { type: 'checkbox', mode: 'cascade' },
        ...(mode === 'controlled' ? { selectedIds: ['keep'] } : { defaultSelectedIds: ['keep'] }),
        onSelectedIdsChange: onChange,
        isItemDisabled: item => {
          if (item.id === 'b' && action) {
            const run = action;
            action = undefined;
            run();
          }
          return false;
        },
      });
      action = () => {
        switch (mutation) {
          case 'root': tree.removeItem('a'); break;
          case 'descendant': tree.removeItem('c'); break;
          case 'sibling': tree.removeItem('d'); break;
          case 'update': tree.updateItem('b', { label: 'after' }); break;
          case 'insert': tree.addItem({ id: 'new', children: [] }, 'a'); break;
          case 'expansion': tree.expandItem('b'); break;
        }
      };
      expect(() => tree.selectItem('a')).toThrow(InvalidOperationError);
      expect(tree.getState().selectedIds).toEqual(['keep']);
      expect(onChange).not.toHaveBeenCalled();
      const ids = tree.getAllItems().map(item => item.id);
      if (mutation === 'root') expect(ids).toEqual(['keep', 'safe']);
      if (mutation === 'descendant') expect(ids).toEqual(['a', 'b', 'd', 'keep', 'safe']);
      if (mutation === 'sibling') expect(ids).toEqual(['a', 'b', 'c', 'keep', 'safe']);
      if (mutation === 'update') expect(tree.getItem('b').label).toBe('after');
      if (mutation === 'insert') expect(ids).toContain('new');
      if (mutation === 'expansion') expect(tree.getState().expandedIds).toContain('b');

      tree.selectItem('safe');
      expect(onChange).toHaveBeenCalledOnce();
      expect(tree.getState().selectedIds).toEqual(mode === 'controlled' ? ['keep'] : ['keep', 'safe']);
    }
  });

  it('checks revision even when the predicate returns Disabled', () => {
    let armed = false;
    let tree!: TreeList<Item>;
    const onChange = vi.fn();
    tree = createTreeList<Item>({
      items, getItemId: item => item.id, selection: { type: 'checkbox', mode: 'cascade' },
      onSelectedIdsChange: onChange,
      isItemDisabled: item => {
        if (armed && item.id === 'b') { armed = false; tree.removeItem('b'); return true; }
        return false;
      },
    });
    armed = true;
    expect(() => tree.selectItem('a')).toThrow(InvalidOperationError);
    expect(tree.getChildren('a')?.map(item => item.id)).toEqual(['d']);
    expect(tree.getState().selectedIds).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('allows no-op nested operations and preserves Disabled barriers', () => {
    let tree!: TreeList<Item>;
    tree = createTreeList<Item>({
      items: [{ id: 'a', children: [
        { id: 'b', label: 'before', children: [{ id: 'c', disabled: true, children: [{ id: 'hidden' }] }] },
      ] }],
      getItemId: item => item.id, selection: { type: 'checkbox', mode: 'cascade' },
      isItemDisabled: item => {
        if (item.id === 'b') {
          tree.updateItem('b', { label: 'before' });
          tree.collapseItem('b');
        }
        return !!item.disabled;
      },
    });
    tree.selectItem('a');
    expect(tree.getState().selectedIds).toEqual(['a', 'b']);
  });
});
