import { describe, expect, it, vi } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { LazyLoading } from '../../src/core/lazy-loading.js';
import { Subscriptions } from '../../src/core/subscriptions.js';
import { buildTreeModel } from '../../src/core/tree-model.js';

interface Item {
  id: string;
  children?: readonly Item[];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const getItemId = (item: Item) => item.id;

describe('lazy asynchronous error handling', () => {
  it('reports rejected subscriber promises once without rejecting or delaying the load', async () => {
    const data = { items: [{ id: 'root' }], getItemId, getChildren: () => undefined };
    const model = buildTreeModel<Item>(data);
    const failure = new Error('subscriber');
    const pendingSubscriber = deferred<void>();
    const reported = deferred<void>();
    const report = vi.fn(async (_error: AggregateError) => {
      reported.resolve();
      throw new Error('reporter');
    });
    const subscriptions = new Subscriptions(report);
    subscriptions.subscribe(async () => { throw failure; });
    subscriptions.subscribe(() => Promise.reject(failure));
    subscriptions.subscribe(() => pendingSubscriber.promise);
    const lazy = new LazyLoading(model, data, {
      hasChildren: () => true,
      loadChildren: async () => [{ id: 'child', children: [] }],
    }, () => subscriptions.notifyAsync());

    await expect(lazy.start('root')).resolves.toBeUndefined();
    await reported.promise;
    expect(report).toHaveBeenCalledTimes(1);
    expect((report.mock.calls[0]![0] as AggregateError).errors).toEqual([failure]);
    expect(lazy.snapshot().get('root')).toEqual({ status: 'loaded' });
    expect(model.nodes.get('root')?.childIds).toEqual(['child']);
    pendingSubscriber.resolve();
    await Promise.resolve();
  });

  it('observes rejected thenables and contains a throwing reporter', async () => {
    const failure = new Error('thenable');
    const reported = deferred<void>();
    const report = vi.fn((_error: AggregateError) => {
      reported.resolve();
      throw new Error('reporter');
    });
    const subscriptions = new Subscriptions(report);
    subscriptions.subscribe(() => ({ then: (_resolve: unknown, reject: (error: unknown) => void) => reject(failure) }));
    expect(() => subscriptions.notifyAsync()).not.toThrow();
    await reported.promise;
    expect((report.mock.calls[0]![0] as AggregateError).errors).toEqual([failure]);
  });

  it('reports a cascade callback failure after committing the tree and selection', async () => {
    const failure = new Error('selection callback');
    const reported = deferred<AggregateError>();
    const report = vi.fn((error: AggregateError) => { reported.resolve(error); });
    const loaded = deferred<void>();
    const change = vi.fn(() => { throw failure; });
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }, { id: 'other', children: [] }], getItemId,
      selection: { type: 'checkbox', mode: 'cascade' },
      defaultSelectedIds: ['root', 'other'], onSelectedIdsChange: change,
      onAsyncSubscriberError: report, hasChildren: (item) => item.id === 'root',
      loadChildren: async () => [{ id: 'child', children: [{ id: 'grandchild' }] }],
      onChildrenLoadSuccess: () => { loaded.resolve(); },
    });
    tree.expandItem('root');
    const error = await reported.promise;
    await loaded.promise;
    expect(error.errors).toEqual([failure]);
    expect(report).toHaveBeenCalledTimes(1);
    expect(tree.getState().selectedIds).toEqual(['root', 'child', 'grandchild', 'other']);
    expect(tree.getParentId('grandchild')).toBe('child');
    expect(tree.getState().childrenLoadStateById.get('root')).toEqual({ status: 'loaded' });
    expect(change).toHaveBeenCalledWith({
      selectedIds: ['root', 'child', 'grandchild', 'other'],
      addedIds: ['child', 'grandchild'], removedIds: [],
      itemId: 'root', item: tree.getItem('root'),
    });
  });

  it('preserves ordinary synchronous selection callback errors', () => {
    const failure = new Error('selection callback');
    const report = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId,
      onSelectedIdsChange: () => { throw failure; }, onAsyncSubscriberError: report,
    });
    let caught: unknown;
    try { tree.selectItem('a'); } catch (error) { caught = error; }
    expect(caught).toBe(failure);
    expect(tree.getState().selectedIds).toEqual(['a']);
    expect(report).not.toHaveBeenCalled();
  });

  it('preserves unrelated selection and reports uncontrolled cascade deltas', async () => {
    const loaded = deferred<void>();
    const change = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }, { id: 'other', children: [] }], getItemId,
      selection: { type: 'checkbox', mode: 'cascade' },
      defaultSelectedIds: ['root', 'other'], onSelectedIdsChange: change,
      hasChildren: (item) => item.id === 'root',
      isItemDisabled: (item) => item.id === 'blocked',
      loadChildren: async () => [
        { id: 'a', children: [{ id: 'aa' }] },
        { id: 'blocked', children: [{ id: 'under' }] },
      ],
      onChildrenLoadSuccess: () => { loaded.resolve(); },
    });
    tree.expandItem('root');
    await loaded.promise;
    expect(tree.getState().selectedIds).toEqual(['root', 'a', 'aa', 'other']);
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith({
      selectedIds: ['root', 'a', 'aa', 'other'], addedIds: ['a', 'aa'], removedIds: [],
      itemId: 'root', item: tree.getItem('root'),
    });
  });

  it('does not alter a replacement node when an obsolete request fails', async () => {
    const data = { items: [{ id: 'root' }], getItemId, getChildren: () => undefined };
    const model = buildTreeModel<Item>(data);
    const result = deferred<readonly Item[]>();
    const failure = new Error('obsolete loader');
    const onError = vi.fn();
    const notify = vi.fn();
    const lazy = new LazyLoading(model, data, {
      hasChildren: () => true, loadChildren: () => result.promise, onChildrenLoadError: onError,
    }, notify);
    const operation = lazy.start('root')!;
    const replacement = buildTreeModel<Item>(data).nodes.get('root')!;
    model.nodes.set('root', replacement);
    result.reject(failure);
    await expect(operation).rejects.toBe(failure);
    expect(lazy.snapshot().get('root')).toEqual({ status: 'unloaded' });
    expect(model.nodes.get('root')).toBe(replacement);
    expect(onError).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
