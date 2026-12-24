import { describe, expect, it, vi } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { ConfigurationError, InvalidOperationError, ItemNotFoundError } from '../../src/core/errors.js';
import { TreeListExpansion } from '../../src/core/expansion.js';
import { buildTreeModel } from '../../src/core/tree-model.js';
import type { TreeListExpansionOptions } from '../../src/types/expansion.js';

interface Item {
  id: string;
  children?: readonly Item[];
}

function setup(options: TreeListExpansionOptions<Item> = {}) {
  const items: readonly Item[] = Object.freeze([
    Object.freeze({
      id: 'root',
      children: Object.freeze([
        Object.freeze({ id: 'branch', children: Object.freeze([Object.freeze({ id: 'leaf' })]) }),
        Object.freeze({ id: 'sibling' }),
      ]),
    }),
    Object.freeze({ id: 'other' }),
  ]);
  const model = buildTreeModel({ items, getItemId: (item) => item.id });
  return { tree: new TreeListExpansion(model, options), model, items };
}

describe('expansion state', () => {
  it('connects expansion and reads through the public factory', () => {
    const onChange = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [{ id: 'child' }] }],
      getItemId: (item) => item.id,
      onExpandedIdsChange: onChange,
    });
    const listener = vi.fn();
    tree.subscribe(listener);
    tree.expandItem('root');
    expect(tree.getState().expandedIds).toEqual(['root']);
    expect(tree.getChildren('root')?.map((item) => item.id)).toEqual(['child']);
    expect(onChange).toHaveBeenCalledWith({
      expandedIds: ['root'], itemId: 'root', item: tree.getItem('root'), expanded: true,
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('starts closed and initializes either kind of state in DFS order', () => {
    expect(setup().tree.getExpandedIds()).toEqual([]);
    const defaultIds = Object.freeze(['other', 'branch', 'root']);
    expect(setup({ defaultExpandedIds: defaultIds }).tree.getExpandedIds())
      .toEqual(['root', 'branch', 'other']);
    expect(setup({ expandedIds: defaultIds }).tree.getExpandedIds())
      .toEqual(['root', 'branch', 'other']);
    expect(defaultIds).toEqual(['other', 'branch', 'root']);
  });

  it('validates initial IDs and rejects conflicting state options', () => {
    for (const options of [
      { defaultExpandedIds: ['missing'] },
      { expandedIds: ['missing'] },
      { expandedIds: [], defaultExpandedIds: [] },
    ]) {
      expect(() => setup(options)).toThrow(ConfigurationError);
    }
  });

  it('commits uncontrolled changes before callbacks and notifies once per change', () => {
    const events: unknown[] = [];
    const { tree, model, items } = setup({
      onExpandedIdsChange: (event) => {
        events.push([event, tree.getExpandedIds()]);
      },
    });
    const listener = vi.fn();
    tree.subscribe(listener);
    tree.expandItem('branch');
    tree.expandItem('root');
    tree.expandItem('root');
    tree.collapseItem('branch');
    tree.collapseItem('branch');
    expect(events).toEqual([
      [{ expandedIds: ['branch'], itemId: 'branch', item: model.nodes.get('branch')?.item, expanded: true }, ['branch']],
      [{ expandedIds: ['root', 'branch'], itemId: 'root', item: items[0], expanded: true }, ['root', 'branch']],
      [{ expandedIds: ['root'], itemId: 'branch', item: model.nodes.get('branch')?.item, expanded: false }, ['root']],
    ]);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(tree.getChildren('root')?.map((item) => item.id)).toEqual(['branch', 'sibling']);
    expect(tree.getParentId('leaf')).toBe('branch');
    expect(items[0]?.children?.[0]?.id).toBe('branch');
  });

  it('reports controlled requests without changing state or notifying subscribers', () => {
    const onChange = vi.fn();
    const { tree } = setup({ expandedIds: ['root'], onExpandedIdsChange: onChange });
    const listener = vi.fn();
    tree.subscribe(listener);
    tree.expandItem('branch');
    tree.collapseItem('root');
    tree.expandItem('root');
    expect(tree.getExpandedIds()).toEqual(['root']);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[0]?.[0]).toMatchObject({
      expandedIds: ['root', 'branch'], itemId: 'branch', expanded: true,
    });
    expect(onChange.mock.calls[1]?.[0]).toMatchObject({
      expandedIds: [], itemId: 'root', expanded: false,
    });
    expect(listener).not.toHaveBeenCalled();
  });

  it('accepts controlled updates, including empty arrays, without change callbacks', () => {
    const onChange = vi.fn();
    const { tree } = setup({ expandedIds: ['root'], onExpandedIdsChange: onChange });
    const listener = vi.fn();
    tree.subscribe(listener);
    const next = Object.freeze(['branch', 'root']);
    tree.setControlledState({});
    tree.setControlledState({ expandedIds: next });
    tree.setControlledState({ expandedIds: ['root', 'branch'] });
    expect(tree.getExpandedIds()).toEqual(['root', 'branch']);
    tree.setControlledState({ expandedIds: [] });
    expect(tree.getExpandedIds()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(onChange).not.toHaveBeenCalled();
    expect(next).toEqual(['branch', 'root']);
  });

  it('keeps state mode fixed and rejects invalid updates atomically', () => {
    const uncontrolled = setup({ defaultExpandedIds: ['root'] }).tree;
    expect(() => uncontrolled.setControlledState({ expandedIds: [] })).toThrow(InvalidOperationError);
    expect(() => uncontrolled.setControlledState({ selectedIds: [] })).toThrow(InvalidOperationError);
    expect(uncontrolled.getExpandedIds()).toEqual(['root']);
    const controlled = setup({ expandedIds: ['root'] }).tree;
    const listener = vi.fn();
    controlled.subscribe(listener);
    expect(() => controlled.setControlledState({ expandedIds: ['branch', 'missing'] }))
      .toThrow(ConfigurationError);
    expect(() => controlled.setControlledState({ selectedIds: [], expandedIds: [] }))
      .toThrow(InvalidOperationError);
    expect(controlled.getExpandedIds()).toEqual(['root']);
    expect(listener).not.toHaveBeenCalled();
  });

  it('accepts stale initial IDs in controlled updates and rejects unknown IDs', () => {
    const { tree, model } = setup({ expandedIds: ['root', 'branch'] });
    model.nodes.get('root')!.childIds.splice(0, 1);
    model.nodes.delete('branch');
    model.nodes.delete('leaf');
    tree.setControlledState({ expandedIds: ['branch', 'root'] });
    expect(tree.getExpandedIds()).toEqual(['root', 'branch']);
    expect(() => tree.setControlledState({ expandedIds: ['unknown'] })).toThrow(ConfigurationError);
  });

  it('rejects missing items without callbacks or notifications', () => {
    const onChange = vi.fn();
    const listener = vi.fn();
    const { tree } = setup({ onExpandedIdsChange: onChange });
    tree.subscribe(listener);
    expect(() => tree.expandItem('missing')).toThrow(ItemNotFoundError);
    expect(() => tree.collapseItem('missing')).toThrow(ItemNotFoundError);
    expect(onChange).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it('allows the controlled callback to accept a request synchronously', () => {
    const { tree } = setup({
      expandedIds: [],
      onExpandedIdsChange: ({ expandedIds }) => tree.setControlledState({ expandedIds }),
    });
    const listener = vi.fn();
    tree.subscribe(listener);
    tree.expandItem('root');
    expect(tree.getExpandedIds()).toEqual(['root']);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('uses a listener snapshot and supports repeated unsubscribe', () => {
    const { tree } = setup();
    const calls: string[] = [];
    let unsubscribeSecond = () => {};
    tree.subscribe(() => {
      calls.push('first');
      unsubscribeSecond();
    });
    unsubscribeSecond = tree.subscribe(() => { calls.push('second'); });
    tree.expandItem('root');
    unsubscribeSecond();
    tree.collapseItem('root');
    expect(calls).toEqual(['first', 'second', 'first']);
  });

  it('propagates callback errors after notifying subscribers without rollback', () => {
    const failure = new Error('callback');
    const listener = vi.fn();
    const { tree } = setup({ onExpandedIdsChange: () => { throw failure; } });
    tree.subscribe(listener);
    expect(() => tree.expandItem('root')).toThrow(failure);
    expect(tree.getExpandedIds()).toEqual(['root']);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(() => tree.expandItem('root')).not.toThrow();
  });

  it('aggregates callback and subscriber errors after all subscribers run', () => {
    const callbackError = new Error('callback');
    const subscriberError = new Error('subscriber');
    const { tree } = setup({ onExpandedIdsChange: () => { throw callbackError; } });
    const last = vi.fn();
    tree.subscribe(() => { throw subscriberError; });
    tree.subscribe(last);
    let caught: unknown;
    try { tree.expandItem('root'); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toEqual([callbackError, subscriberError]);
    expect(last).toHaveBeenCalledTimes(1);
    expect(tree.getExpandedIds()).toEqual(['root']);
  });

  it('aggregates subscriber errors after committing controlled state', () => {
    const { tree } = setup({ expandedIds: [] });
    const failure = new Error('subscriber');
    const last = vi.fn();
    tree.subscribe(() => { throw failure; });
    tree.subscribe(last);
    let caught: unknown;
    try { tree.setControlledState({ expandedIds: ['root'] }); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toEqual([failure]);
    expect(last).toHaveBeenCalledTimes(1);
    expect(tree.getExpandedIds()).toEqual(['root']);
  });

  it('does not expose the internal state collection to callers', () => {
    const { tree } = setup({ defaultExpandedIds: ['root'] });
    (tree.getExpandedIds() as string[]).push('branch');
    expect(tree.getExpandedIds()).toEqual(['root']);
    const snapshot = tree.getState();
    (snapshot.rootIds as string[]).reverse();
    (snapshot.expandedIds as string[]).push('branch');
    (snapshot.childrenLoadStateById as Map<string, unknown>).set('root', {});
    expect(tree.getState().rootIds).toEqual(['root', 'other']);
    expect(tree.getState().expandedIds).toEqual(['root']);
    expect(tree.getState().childrenLoadStateById.size).toBe(0);
  });
});
