import { describe, expect, it, vi } from 'vitest';
import { createTreeList, ConfigurationError } from '../../src/index.js';

interface Item { id: string; name?: string; children?: readonly Item[] }

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

const getItemId = (item: Item) => item.id;

describe('integration fixes', () => {
  it('rejects initial lazy ingestion that reactivates conflicting controlled radio siblings', async () => {
    const error = vi.fn();
    const success = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'lazy' }, { id: 'p1', children: [{ id: 'a' }] }, { id: 'p2', children: [{ id: 'b' }] }],
      getItemId, selection: { type: 'radio', scope: 'siblings' }, selectedIds: ['a', 'b'],
      hasChildren: (item) => item.id === 'lazy',
      loadChildren: async () => [{ id: 'parent', children: [{ id: 'a' }, { id: 'b' }] }],
      onChildrenLoadError: error, onChildrenLoadSuccess: success,
    });
    tree.removeItem('a');
    tree.removeItem('b');
    tree.expandItem('lazy');
    await expect(tree.reloadChildren('lazy')).rejects.toBeInstanceOf(ConfigurationError);
    expect(tree.getChildren('lazy')).toEqual([]);
    expect(tree.getChildren('parent')).toBeUndefined();
    expect(tree.getState().selectedIds).toEqual(['a', 'b']);
    expect(tree.getState().childrenLoadStateById.get('lazy')?.status).toBe('error');
    expect(error).toHaveBeenCalledTimes(1);
    expect(success).not.toHaveBeenCalled();
  });

  it('leaves insertion and notifications unchanged when a new item predicate throws', () => {
    const failure = new Error('predicate');
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [] }], getItemId, defaultExpandedIds: ['root'],
      hasChildren: (item) => { if (item.id === 'bad') throw failure; return false; },
      loadChildren: async () => [],
    });
    const subscriber = vi.fn();
    tree.subscribe(subscriber);
    let caught: unknown;
    try { tree.addItem({ id: 'bad' }); } catch (error) { caught = error; }
    expect(caught).toBe(failure);
    expect(tree.getAllItems().map(getItemId)).toEqual(['root']);
    expect(tree.getState().expandedIds).toEqual(['root']);
    expect(subscriber).not.toHaveBeenCalled();
  });

  it('leaves expansion unchanged when a predicate throws', () => {
    const failure = new Error('predicate');
    let fail = false;
    const change = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId,
      hasChildren: () => { if (fail) throw failure; return true; },
      loadChildren: async () => [], onExpandedIdsChange: change,
    });
    const subscriber = vi.fn();
    tree.subscribe(subscriber);
    fail = true;
    let caught: unknown;
    try { tree.expandItem('root'); } catch (error) { caught = error; }
    fail = false;
    expect(caught).toBe(failure);
    expect(tree.getState().expandedIds).toEqual([]);
    expect(tree.getState().childrenLoadStateById.get('root')).toEqual({ status: 'unloaded' });
    expect(change).not.toHaveBeenCalled();
    expect(subscriber).not.toHaveBeenCalled();
  });

  it('preflights controlled expansion and selection together', () => {
    const failure = new Error('predicate');
    let fail = false;
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }, { id: 'other', children: [] }], getItemId,
      expandedIds: [], selectedIds: [],
      hasChildren: () => { if (fail) throw failure; return true; }, loadChildren: async () => [],
    });
    const subscriber = vi.fn();
    tree.subscribe(subscriber);
    fail = true;
    let caught: unknown;
    try { tree.setControlledState({ expandedIds: ['root'], selectedIds: ['other'] }); }
    catch (error) { caught = error; }
    fail = false;
    expect(caught).toBe(failure);
    expect(tree.getState()).toMatchObject({ expandedIds: [], selectedIds: [] });
    expect(subscriber).not.toHaveBeenCalled();
  });

  it('validates updated payload eligibility before committing', () => {
    const failure = new Error('predicate');
    const tree = createTreeList<{ id: string; bad?: boolean }>({
      items: [{ id: 'a' }], getItemId: (item) => item.id, getChildren: () => undefined,
      hasChildren: (item) => { if (item.bad) throw failure; return false; }, loadChildren: async () => [],
    });
    const subscriber = vi.fn();
    tree.subscribe(subscriber);
    expect(() => tree.updateItem('a', { bad: true })).toThrow(failure);
    expect(tree.getItem('a')).toEqual({ id: 'a' });
    expect(subscriber).not.toHaveBeenCalled();
  });

  it.each(['select', 'expand', 'add', 'update', 'remove'] as const)(
    'reports a rejected subscriber Promise during synchronous %s', async (operation) => {
      const failure = new Error('subscriber');
      const reported = deferred<AggregateError>();
      const report = vi.fn(async (error: AggregateError) => { reported.resolve(error); throw new Error('reporter'); });
      const tree = createTreeList<Item>({
        items: [{ id: 'root', children: [] }], getItemId, onAsyncSubscriberError: report,
      });
      const order: string[] = [];
      tree.subscribe(async () => { order.push('first'); throw failure; });
      tree.subscribe(() => { order.push('second'); });
      if (operation === 'select') tree.selectItem('root');
      if (operation === 'expand') tree.expandItem('root');
      if (operation === 'add') tree.addItem({ id: 'child' }, 'root');
      if (operation === 'update') tree.updateItem('root', { name: 'updated' });
      if (operation === 'remove') tree.removeItem('root');
      expect(order).toEqual(['first', 'second']);
      expect((await reported.promise).errors).toEqual([failure]);
      expect(report).toHaveBeenCalledTimes(1);
    },
  );

  it('deduplicates rejected thenables and contains a throwing reporter', async () => {
    const failure = new Error('same');
    const reported = deferred<void>();
    const report = vi.fn(() => { reported.resolve(); throw new Error('reporter'); });
    const tree = createTreeList<Item>({ items: [{ id: 'a', children: [] }], getItemId, onAsyncSubscriberError: report });
    tree.subscribe(() => Promise.reject(failure));
    tree.subscribe(() => ({ then: (_resolve: unknown, reject: (error: unknown) => void) => reject(failure) }));
    expect(() => tree.selectItem('a')).not.toThrow();
    await reported.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(report).toHaveBeenCalledTimes(1);
    expect(tree.getState().selectedIds).toEqual(['a']);
  });
});
