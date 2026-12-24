import { describe, expect, it, vi } from 'vitest';
import {
  ConfigurationError,
  InvalidOperationError,
  ItemNotFoundError,
  createTreeList,
} from '../../src/index.js';
import type { TreeListStateOptions } from '../../src/types/selection.js';
import { TreeListCore } from '../../src/core/tree-list-core.js';
import { buildTreeModel } from '../../src/core/tree-model.js';

interface Item {
  id: string;
  children?: readonly Item[];
}

function fixture() {
  return Object.freeze([
    Object.freeze({
      id: 'root',
      children: Object.freeze([
        Object.freeze({ id: 'a', children: Object.freeze([Object.freeze({ id: 'aa' })]) }),
        Object.freeze({ id: 'blocked', children: Object.freeze([Object.freeze({ id: 'under' })]) }),
        Object.freeze({ id: 'c' }),
      ]),
    }),
    Object.freeze({ id: 'other', children: Object.freeze([Object.freeze({ id: 'd' })]) }),
  ]);
}

function setup(options: TreeListStateOptions<Item> = {}) {
  const items = fixture();
  return { tree: createTreeList<Item>({ items, getItemId: (item) => item.id, ...options }), items };
}

const ids = (items: readonly { readonly id: string }[]) => items.map((item) => item.id);

function radioItems(): readonly Item[] {
  return [
    { id: 'p1', children: [{ id: 'a', children: [{ id: 'nested' }] }, { id: 'b' }] },
    { id: 'p2', children: [{ id: 'c' }, { id: 'd' }] },
  ];
}

function radioTree(options: TreeListStateOptions<Item> = {}) {
  return createTreeList<Item>({
    items: radioItems(),
    getItemId: (item) => item.id,
    selection: { type: 'radio', scope: 'siblings' },
    ...options,
  });
}

describe('radio sibling groups', () => {
  it.each(['selectedIds', 'defaultSelectedIds'] as const)(
    'validates %s per parent, including roots and different depths',
    (field) => {
      const selected = Object.freeze(['c', 'nested', 'a', 'p1']);
      const tree = radioTree({ [field]: selected });
      expect(tree.getState().selectedIds).toEqual(['p1', 'a', 'nested', 'c']);
      expect(selected).toEqual(['c', 'nested', 'a', 'p1']);
      expect(() => radioTree({ [field]: ['a', 'b'] })).toThrow(ConfigurationError);
      expect(() => radioTree({ [field]: ['p1', 'p2'] })).toThrow(ConfigurationError);
      expect(() => radioTree({ [field]: ['missing'] })).toThrow(ConfigurationError);
    },
  );

  it('replaces only the matching group and reports ordered membership deltas', () => {
    const onChange = vi.fn();
    const tree = radioTree({ defaultSelectedIds: ['c', 'a'], onSelectedIdsChange: onChange });
    tree.selectItem('b');
    expect(tree.getState().selectedIds).toEqual(['b', 'c']);
    expect(onChange).toHaveBeenLastCalledWith({
      selectedIds: ['b', 'c'], addedIds: ['b'], removedIds: ['a'],
      itemId: 'b', item: tree.getItem('b'),
    });
    tree.selectItem('nested');
    expect(tree.getState().selectedIds).toEqual(['nested', 'b', 'c']);
    expect(onChange).toHaveBeenLastCalledWith({
      selectedIds: ['nested', 'b', 'c'], addedIds: ['nested'], removedIds: [],
      itemId: 'nested', item: tree.getItem('nested'),
    });
    tree.deselectItem('b');
    expect(tree.getState().selectedIds).toEqual(['nested', 'c']);
    expect(onChange).toHaveBeenLastCalledWith({
      selectedIds: ['nested', 'c'], addedIds: [], removedIds: ['b'],
      itemId: 'b', item: tree.getItem('b'),
    });
  });

  it('accepts controlled groups independently and rejects conflicts atomically', () => {
    const onChange = vi.fn();
    const tree = radioTree({ selectedIds: ['a', 'c'], onSelectedIdsChange: onChange });
    const listener = vi.fn();
    tree.subscribe(listener);
    tree.selectItem('b');
    expect(tree.getState().selectedIds).toEqual(['a', 'c']);
    expect(onChange).toHaveBeenLastCalledWith({
      selectedIds: ['b', 'c'], addedIds: ['b'], removedIds: ['a'],
      itemId: 'b', item: tree.getItem('b'),
    });
    const next = Object.freeze(['d', 'nested', 'b', 'p2']);
    tree.setControlledState({ selectedIds: next });
    expect(tree.getState().selectedIds).toEqual(['nested', 'b', 'p2', 'd']);
    expect(next).toEqual(['d', 'nested', 'b', 'p2']);
    expect(() => tree.setControlledState({ selectedIds: ['a', 'b'] })).toThrow(ConfigurationError);
    expect(() => tree.setControlledState({ selectedIds: ['p1', 'p2'] })).toThrow(ConfigurationError);
    expect(tree.getState().selectedIds).toEqual(['nested', 'b', 'p2', 'd']);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('allows stale controlled IDs and orders them after present IDs', () => {
    const model = buildTreeModel<Item>({ items: radioItems(), getItemId: (item) => item.id });
    const onChange = vi.fn();
    const tree = new TreeListCore(model, {
      selection: { type: 'radio', scope: 'siblings' },
      selectedIds: ['a', 'c'],
      onSelectedIdsChange: onChange,
    });
    model.nodes.get('p1')!.childIds.splice(0, 1);
    model.nodes.get('p2')!.childIds.splice(0, 1);
    model.nodes.delete('a');
    model.nodes.delete('nested');
    model.nodes.delete('c');
    const supplied = Object.freeze(['c', 'b', 'a', 'd']);
    // b and d have different parents; the removed IDs retain input order.
    tree.setControlledState({ selectedIds: supplied });
    expect(tree.getState().selectedIds).toEqual(['b', 'd', 'c', 'a']);
    expect(supplied).toEqual(['c', 'b', 'a', 'd']);
    expect(onChange).not.toHaveBeenCalled();
    expect(() => tree.setControlledState({ selectedIds: ['missing'] })).toThrow(ConfigurationError);
  });

  it('deselects a disabled radio without affecting other groups', () => {
    const disabled = new Set<string>();
    const tree = radioTree({
      defaultSelectedIds: ['a', 'c'],
      isItemDisabled: (item) => disabled.has(item.id),
    });
    disabled.add('a');
    tree.deselectItem('a');
    expect(tree.getState().selectedIds).toEqual(['c']);
  });
});

describe('selection', () => {
  it('defaults to independent checkboxes and returns items in DFS order', () => {
    const { tree } = setup();
    expect(tree.getState().selectedIds).toEqual([]);
    tree.selectItem('c');
    tree.selectItem('root');
    tree.selectItem('a');
    expect(tree.getState().selectedIds).toEqual(['root', 'a', 'c']);
    expect(ids(tree.getSelectedItems())).toEqual(['root', 'a', 'c']);
    tree.deselectItem('a');
    expect(tree.getState().selectedIds).toEqual(['root', 'c']);
  });

  it('disables selection and rejects selection state options when disabled', () => {
    const onChange = vi.fn();
    const { tree } = setup({ selection: false, onSelectedIdsChange: onChange });
    const listener = vi.fn();
    tree.subscribe(listener);
    tree.selectItem('root');
    tree.deselectItem('root');
    expect(tree.getSelectedItems()).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    expect(() => setup({ selection: false, selectedIds: [] })).toThrow(ConfigurationError);
    expect(() => setup({ selection: false, defaultSelectedIds: [] })).toThrow(ConfigurationError);
    expect(() => tree.selectItem('missing')).toThrow(ItemNotFoundError);
  });

  it('validates selection options and initial IDs', () => {
    for (const options of [
      { selectedIds: ['missing'] },
      { defaultSelectedIds: ['missing'] },
      { selectedIds: [], defaultSelectedIds: [] },
      { selection: { type: 'radio' }, defaultSelectedIds: ['a', 'c'] },
      { selection: { type: 'radio', scope: 'siblings' }, selectedIds: ['a', 'c'] },
      { selection: { type: 'checkbox', mode: 'invalid' } },
      { selection: { type: 'radio', scope: 'invalid' } },
      { selection: 'invalid' },
    ]) {
      expect(() => setup(options as TreeListStateOptions<Item>)).toThrow(ConfigurationError);
    }
    for (const selection of [null, '']) {
      const { tree } = setup({ selection } as unknown as TreeListStateOptions<Item>);
      tree.selectItem('root');
      expect(tree.getSelectedItems()).toEqual([]);
    }
  });

  it('cascades downward, stopping at disabled nodes and their subtrees', () => {
    const { tree, items } = setup({
      selection: { type: 'checkbox', mode: 'cascade' },
      isItemDisabled: (item) => item.id === 'blocked',
    });
    tree.selectItem('root');
    expect(tree.getState().selectedIds).toEqual(['root', 'a', 'aa', 'c']);
    tree.deselectItem('root');
    expect(tree.getState().selectedIds).toEqual([]);
    tree.selectItem('aa');
    expect(tree.getState().selectedIds).toEqual(['aa']);
    tree.selectItem('blocked');
    expect(tree.getState().selectedIds).toEqual(['aa']);
    expect(items[0]?.children?.[1]?.id).toBe('blocked');
  });

  it('applies cascade rules to uncontrolled defaults and reports delta IDs', () => {
    const onChange = vi.fn();
    const { tree } = setup({
      selection: { type: 'checkbox', mode: 'cascade' },
      defaultSelectedIds: ['root'],
      isItemDisabled: (item) => item.id === 'blocked',
      onSelectedIdsChange: onChange,
    });
    expect(tree.getState().selectedIds).toEqual(['root', 'a', 'aa', 'c']);
    expect(onChange).not.toHaveBeenCalled();
    tree.deselectItem('a');
    expect(onChange).toHaveBeenLastCalledWith({
      selectedIds: ['root', 'c'], addedIds: [], removedIds: ['a', 'aa'],
      itemId: 'a', item: tree.getItem('a'),
    });
    tree.selectItem('a');
    expect(onChange).toHaveBeenLastCalledWith({
      selectedIds: ['root', 'a', 'aa', 'c'], addedIds: ['a', 'aa'], removedIds: [],
      itemId: 'a', item: tree.getItem('a'),
    });
    expect(setup({
      selection: { type: 'checkbox', mode: 'cascade' },
      defaultSelectedIds: ['blocked'],
      isItemDisabled: (item) => item.id === 'blocked',
    }).tree.getState().selectedIds).toEqual([]);
  });

  it('keeps existing disabled selections and resumes when enabled', () => {
    const disabled = new Set<string>();
    const onChange = vi.fn();
    const { tree } = setup({
      isItemDisabled: (item) => disabled.has(item.id),
      onSelectedIdsChange: onChange,
    });
    tree.selectItem('a');
    disabled.add('a');
    tree.deselectItem('a');
    tree.selectItem('a');
    expect(tree.getState().selectedIds).toEqual(['a']);
    expect(onChange).toHaveBeenCalledTimes(1);
    disabled.delete('a');
    tree.deselectItem('a');
    expect(tree.getState().selectedIds).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('preserves selected disabled subtrees during cascade changes', () => {
    const disabled = new Set<string>();
    const { tree } = setup({
      selection: { type: 'checkbox', mode: 'cascade' },
      isItemDisabled: (item) => disabled.has(item.id),
    });
    tree.selectItem('root');
    disabled.add('blocked');
    tree.deselectItem('root');
    expect(tree.getState().selectedIds).toEqual(['blocked', 'under']);
    disabled.delete('blocked');
    tree.deselectItem('blocked');
    expect(tree.getState().selectedIds).toEqual([]);
  });

  it('replaces radio selection in tree scope and allows explicit deselection', () => {
    const disabled = new Set<string>();
    const onChange = vi.fn();
    const { tree } = setup({
      selection: { type: 'radio' },
      isItemDisabled: (item) => disabled.has(item.id),
      onSelectedIdsChange: onChange,
    });
    tree.selectItem('a');
    disabled.add('a');
    tree.selectItem('a');
    expect(tree.getState().selectedIds).toEqual(['a']);
    tree.deselectItem('a');
    expect(tree.getState().selectedIds).toEqual([]);
    disabled.delete('a');
    tree.selectItem('a');
    disabled.add('a');
    tree.selectItem('d');
    expect(tree.getState().selectedIds).toEqual(['d']);
    expect(onChange).toHaveBeenLastCalledWith({
      selectedIds: ['d'], addedIds: ['d'], removedIds: ['a'],
      itemId: 'd', item: tree.getItem('d'),
    });
  });

  it('replaces only siblings in radio siblings scope', () => {
    const { tree } = setup({ selection: { type: 'radio', scope: 'siblings' } });
    tree.selectItem('a');
    tree.selectItem('d');
    tree.selectItem('c');
    tree.selectItem('root');
    tree.selectItem('other');
    expect(tree.getState().selectedIds).toEqual(['c', 'other', 'd']);
    tree.deselectItem('c');
    expect(ids(tree.getSelectedItems())).toEqual(['other', 'd']);
  });

  it('treats controlled selection as the owner value and emits requests only', () => {
    const onChange = vi.fn();
    const { tree } = setup({
      selection: { type: 'checkbox', mode: 'cascade' },
      selectedIds: Object.freeze(['a']),
      onSelectedIdsChange: onChange,
    });
    const listener = vi.fn();
    tree.subscribe(listener);
    tree.selectItem('root');
    expect(tree.getState().selectedIds).toEqual(['a']);
    expect(onChange).toHaveBeenLastCalledWith({
      selectedIds: ['root', 'a', 'aa', 'blocked', 'under', 'c'],
      addedIds: ['root', 'aa', 'blocked', 'under', 'c'], removedIds: [],
      itemId: 'root', item: tree.getItem('root'),
    });
    expect(listener).not.toHaveBeenCalled();
    tree.setControlledState({ selectedIds: ['c', 'a'] });
    expect(tree.getState().selectedIds).toEqual(['a', 'c']);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    tree.deselectItem('a');
    expect(onChange).toHaveBeenLastCalledWith({
      selectedIds: ['c'], addedIds: [], removedIds: ['a'],
      itemId: 'a', item: tree.getItem('a'),
    });
    expect(tree.getState().selectedIds).toEqual(['a', 'c']);
  });

  it('updates controlled selection and expansion atomically and partially', () => {
    const selected = vi.fn();
    const expanded = vi.fn();
    const { tree } = setup({
      selectedIds: ['a'], expandedIds: ['root'],
      onSelectedIdsChange: selected, onExpandedIdsChange: expanded,
    });
    const states: unknown[] = [];
    tree.subscribe(() => states.push(tree.getState()));
    tree.setControlledState({ selectedIds: ['c'] });
    expect(tree.getState()).toMatchObject({ selectedIds: ['c'], expandedIds: ['root'] });
    tree.setControlledState({ expandedIds: [] });
    expect(tree.getState()).toMatchObject({ selectedIds: ['c'], expandedIds: [] });
    expect(() => tree.setControlledState({ selectedIds: ['missing'], expandedIds: ['a'] }))
      .toThrow(ConfigurationError);
    expect(tree.getState()).toMatchObject({ selectedIds: ['c'], expandedIds: [] });
    tree.setControlledState({ selectedIds: [], expandedIds: ['a'] });
    expect(tree.getState()).toMatchObject({ selectedIds: [], expandedIds: ['a'] });
    tree.setControlledState({ selectedIds: [], expandedIds: ['a'] });
    expect(states).toHaveLength(3);
    expect(selected).not.toHaveBeenCalled();
    expect(expanded).not.toHaveBeenCalled();
  });

  it('rejects updates to uncontrolled fields before changing either field', () => {
    const { tree } = setup({ expandedIds: ['root'], defaultSelectedIds: ['a'] });
    expect(() => tree.setControlledState({ expandedIds: [], selectedIds: [] }))
      .toThrow(InvalidOperationError);
    expect(tree.getState()).toMatchObject({ expandedIds: ['root'], selectedIds: ['a'] });
    const other = setup({ selectedIds: ['a'] }).tree;
    expect(() => other.setControlledState({ selectedIds: [], expandedIds: [] }))
      .toThrow(InvalidOperationError);
    expect(other.getState().selectedIds).toEqual(['a']);
  });

  it('validates radio controlled updates and missing item operations', () => {
    const onChange = vi.fn();
    const { tree } = setup({ selection: { type: 'radio' }, selectedIds: ['a'], onSelectedIdsChange: onChange });
    const listener = vi.fn();
    tree.subscribe(listener);
    expect(() => tree.setControlledState({ selectedIds: ['a', 'c'] })).toThrow(ConfigurationError);
    expect(() => tree.setControlledState({ selectedIds: ['missing'] })).toThrow(ConfigurationError);
    expect(() => tree.selectItem('missing')).toThrow(ItemNotFoundError);
    expect(() => tree.deselectItem('missing')).toThrow(ItemNotFoundError);
    tree.selectItem('a');
    tree.deselectItem('c');
    expect(tree.getState().selectedIds).toEqual(['a']);
    expect(onChange).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it('supports synchronous controlled acceptance and notifies once', () => {
    const { tree } = setup({
      selectedIds: [],
      onSelectedIdsChange: ({ selectedIds }) => tree.setControlledState({ selectedIds }),
    });
    const listener = vi.fn();
    tree.subscribe(listener);
    tree.selectItem('a');
    expect(tree.getState().selectedIds).toEqual(['a']);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('dispatches subscribers after callback errors without rolling back', () => {
    const callbackError = new Error('callback');
    const subscriberError = new Error('subscriber');
    const { tree } = setup({ onSelectedIdsChange: () => { throw callbackError; } });
    const last = vi.fn();
    tree.subscribe(() => { throw subscriberError; });
    tree.subscribe(last);
    let caught: unknown;
    try { tree.selectItem('a'); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toEqual([callbackError, subscriberError]);
    expect(last).toHaveBeenCalledTimes(1);
    expect(tree.getState().selectedIds).toEqual(['a']);
    expect(() => tree.selectItem('a')).not.toThrow();
  });

  it('propagates callback errors directly when no subscriber fails', () => {
    const failure = new Error('callback');
    const { tree } = setup({ onSelectedIdsChange: () => { throw failure; } });
    const listener = vi.fn();
    tree.subscribe(listener);
    expect(() => tree.selectItem('a')).toThrow(failure);
    expect(tree.getState().selectedIds).toEqual(['a']);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps controlled state on callback failure and does not notify', () => {
    const failure = new Error('callback');
    const { tree } = setup({ selectedIds: [], onSelectedIdsChange: () => { throw failure; } });
    const listener = vi.fn();
    tree.subscribe(listener);
    expect(() => tree.selectItem('a')).toThrow(failure);
    expect(tree.getState().selectedIds).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it('returns independent snapshots and preserves expansion behavior', () => {
    const { tree } = setup({ defaultSelectedIds: ['a'], defaultExpandedIds: ['root'] });
    const listener = vi.fn();
    const unsubscribe = tree.subscribe(listener);
    const snapshot = tree.getState();
    (snapshot.selectedIds as string[]).push('c');
    (tree.getSelectedItems() as Item[]).pop();
    tree.expandItem('a');
    tree.selectItem('c');
    tree.collapseItem('root');
    unsubscribe();
    tree.deselectItem('a');
    expect(tree.getState()).toMatchObject({ selectedIds: ['c'], expandedIds: ['a'] });
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
