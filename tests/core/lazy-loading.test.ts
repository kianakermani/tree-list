import { describe, expect, it, vi } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { ConfigurationError, DuplicateIdError } from '../../src/core/errors.js';
import { LazyLoading } from '../../src/core/lazy-loading.js';
import { Subscriptions } from '../../src/core/subscriptions.js';
import { buildTreeModel } from '../../src/core/tree-model.js';

interface Item {
  id: string;
  parent?: string | null;
  children?: readonly Item[] | undefined;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const getItemId = (item: Item) => item.id;

describe('lazy loading lifecycle', () => {
  it('distinguishes initialized empty children from unloaded nodes', () => {
    const loadChildren = vi.fn(async () => []);
    const tree = createTreeList<Item>({
      items: [{ id: 'empty', children: [] }, { id: 'lazy', children: undefined }, { id: 'leaf' }],
      getItemId,
      hasChildren: (item) => item.id !== 'leaf',
      loadChildren,
    });
    expect([...tree.getState().childrenLoadStateById]).toEqual([['lazy', { status: 'unloaded' }]]);
    tree.expandItem('empty');
    expect(loadChildren).not.toHaveBeenCalled();
    expect(tree.getChildren('empty')).toEqual([]);
    const snapshot = tree.getState().childrenLoadStateById;
    (snapshot as Map<string, unknown>).clear();
    expect(tree.getState().childrenLoadStateById.get('lazy')).toEqual({ status: 'unloaded' });
  });

  it('starts on expansion, loads nested descendants and orders lifecycle notifications', async () => {
    const result = deferred<readonly Item[]>();
    const completed = deferred<void>();
    const calls: string[] = [];
    let loadedIds: readonly string[] = [];
    const root: Item = Object.freeze({ id: 'root' });
    const tree = createTreeList<Item>({
      items: [root], getItemId, hasChildren: (item) => item.id === 'root',
      loadChildren: () => { calls.push('loader'); return result.promise; },
      onChildrenLoadStart: () => { calls.push('start'); },
      onChildrenLoadSuccess: ({ children }) => {
        calls.push('success');
        loadedIds = children.map((item) => item.id);
        completed.resolve();
      },
      onExpandedIdsChange: () => { calls.push('expanded'); },
    });
    tree.subscribe(() => { calls.push('subscriber'); });
    tree.expandItem('root');
    expect(calls).toEqual(['start', 'loader', 'expanded', 'subscriber']);
    expect(tree.getState().childrenLoadStateById.get('root')).toEqual({ status: 'loading' });
    const child: Item = Object.freeze({ id: 'a', children: Object.freeze([{ id: 'aa' }]) });
    result.resolve([child, { id: 'b' }]);
    await completed.promise;
    expect(loadedIds).toEqual(['a', 'b']);
    expect(calls).toEqual(['start', 'loader', 'expanded', 'subscriber', 'success', 'subscriber']);
    expect(tree.getState().childrenLoadStateById.get('root')).toEqual({ status: 'loaded' });
    expect(tree.getChildren('root')?.map((item) => item.id)).toEqual(['a', 'b']);
    expect(tree.getParentId('aa')).toBe('a');
    expect(tree.getItem('a')).toBe(child);
    expect(root.children).toBeUndefined();
    tree.collapseItem('root');
    tree.expandItem('root');
    expect(calls.filter((call) => call === 'loader')).toHaveLength(1);
  });

  it('attaches flat results to the requested parent without consulting payload parents', async () => {
    const result = deferred<readonly Item[]>();
    const completed = deferred<void>();
    const getParentId = vi.fn((item: Item) => item.parent);
    const tree = createTreeList<Item>({
      items: [{ id: 'root', parent: null }], getItemId, getParentId,
      hasChildren: (item) => item.id === 'root',
      loadChildren: () => result.promise,
      onChildrenLoadSuccess: () => completed.resolve(),
    });
    tree.expandItem('root');
    const child = Object.freeze({ id: 'child', parent: 'different', children: [{ id: 'ignored' }] });
    result.resolve([child]);
    await completed.promise;
    expect(tree.getParentId('child')).toBe('root');
    expect(tree.getChildren('root')).toEqual([child]);
    expect(tree.getChildren('child')).toEqual([]);
    expect(tree.getItem('child')).toBe(child);
    expect(child.parent).toBe('different');
    expect(getParentId).toHaveBeenCalledTimes(1);
    expect(tree.getItem.bind(tree, 'ignored')).toThrow();
  });

  it('waits for controlled expansion acceptance and does not cancel on collapse', async () => {
    const result = deferred<readonly Item[]>();
    const completed = deferred<void>();
    const loadChildren = vi.fn(() => result.promise);
    const onExpandedIdsChange = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, hasChildren: () => true, loadChildren,
      expandedIds: [], onExpandedIdsChange,
      onChildrenLoadSuccess: () => completed.resolve(),
    });
    tree.expandItem('root');
    expect(onExpandedIdsChange).toHaveBeenCalledTimes(1);
    expect(loadChildren).not.toHaveBeenCalled();
    tree.setControlledState({ expandedIds: ['root'] });
    expect(loadChildren).toHaveBeenCalledTimes(1);
    tree.setControlledState({ expandedIds: [] });
    result.resolve([{ id: 'child' }]);
    await completed.promise;
    expect(tree.getParentId('child')).toBe('root');
    expect(tree.getState().expandedIds).toEqual([]);
    expect(tree.getState().childrenLoadStateById.get('root')).toEqual({ status: 'loaded' });
  });

  it('starts initially expanded nodes and applies cascade to eligible loaded descendants', async () => {
    const result = deferred<readonly Item[]>();
    const completed = deferred<void>();
    const loadChildren = vi.fn(() => result.promise);
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, defaultExpandedIds: ['root'],
      selection: { type: 'checkbox', mode: 'cascade' }, defaultSelectedIds: ['root'],
      isItemDisabled: (item) => item.id === 'blocked',
      hasChildren: (item) => item.id === 'root', loadChildren,
      onChildrenLoadSuccess: () => completed.resolve(),
    });
    expect(loadChildren).toHaveBeenCalledTimes(1);
    result.resolve([{ id: 'a', children: [{ id: 'aa' }] }, { id: 'blocked', children: [{ id: 'under' }] }]);
    await completed.promise;
    expect(tree.getState().selectedIds).toEqual(['root', 'a', 'aa']);
  });

  it('requests cascade inheritance from the controlled owner', async () => {
    const result = deferred<readonly Item[]>();
    const completed = deferred<void>();
    const onSelectedIdsChange = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId,
      selection: { type: 'checkbox', mode: 'cascade' }, selectedIds: ['root'],
      onSelectedIdsChange, hasChildren: (item) => item.id === 'root',
      loadChildren: () => result.promise,
      onChildrenLoadSuccess: () => completed.resolve(),
    });
    tree.expandItem('root');
    result.resolve([{ id: 'child', children: [] }]);
    await completed.promise;
    expect(tree.getState().selectedIds).toEqual(['root']);
    expect(onSelectedIdsChange).toHaveBeenCalledWith({
      selectedIds: ['root', 'child'], addedIds: ['child'], removedIds: [],
      itemId: 'root', item: tree.getItem('root'),
    });
    tree.setControlledState({ selectedIds: ['root', 'child'] });
    expect(tree.getState().selectedIds).toEqual(['root', 'child']);
  });

  it('deduplicates the same node and loads different nodes independently', async () => {
    const first = deferred<readonly Item[]>();
    const second = deferred<readonly Item[]>();
    const data = { items: [{ id: 'a' }, { id: 'b' }], getItemId, getChildren: () => undefined };
    const model = buildTreeModel<Item>(data);
    const loadChildren = vi.fn((item: Item) => item.id === 'a' ? first.promise : second.promise);
    const lazy = new LazyLoading(model, data, { hasChildren: () => true, loadChildren }, () => {});
    const a = lazy.start('a')!;
    expect(lazy.start('a')).toBe(a);
    const b = lazy.start('b')!;
    expect(b).not.toBe(a);
    expect(loadChildren).toHaveBeenCalledTimes(2);
    second.resolve([{ id: 'b1' }]);
    await b;
    expect(lazy.snapshot().get('a')).toEqual({ status: 'loading' });
    first.resolve([{ id: 'a1' }]);
    await a;
    expect(model.nodes.get('a')?.childIds).toEqual(['a1']);
    expect(model.nodes.get('b')?.childIds).toEqual(['b1']);
  });

  it('preserves loader and validation errors without partially applying children', async () => {
    for (const invalid of [false, true]) {
      const data = { items: [{ id: 'root' }, { id: 'existing' }], getItemId, getChildren: () => undefined };
      const model = buildTreeModel<Item>(data);
      const failure = new Error('loader');
      const onError = vi.fn(() => { throw new Error('callback'); });
      const notify = vi.fn();
      const lazy = new LazyLoading(model, data, {
        hasChildren: (item) => item.id === 'root',
        loadChildren: async () => {
          if (!invalid) throw failure;
          return [{ id: 'new' }, { id: 'existing' }];
        },
        onChildrenLoadError: onError,
      }, notify);
      const operation = lazy.start('root')!;
      let caught: unknown;
      try { await operation; } catch (error) { caught = error; }
      if (invalid) expect(caught).toBeInstanceOf(DuplicateIdError);
      else expect(caught).toBe(failure);
      expect(lazy.snapshot().get('root')).toEqual({ status: 'error', error: caught });
      expect(model.nodes.has('new')).toBe(false);
      expect(model.nodes.get('root')?.childIds).toEqual([]);
      expect(onError).toHaveBeenCalledWith({ parentId: 'root', item: data.items[0], error: caught });
      expect(notify).toHaveBeenCalledTimes(1);
    }
  });

  it('contains async subscriber and reporter errors without changing a successful result', async () => {
    const result = deferred<readonly Item[]>();
    const completed = deferred<void>();
    const report = vi.fn(() => { throw new Error('reporter'); });
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, hasChildren: () => true,
      loadChildren: () => result.promise, onAsyncSubscriberError: report,
      onChildrenLoadSuccess: () => completed.resolve(),
    });
    tree.expandItem('root');
    const failure = new Error('subscriber');
    tree.subscribe(() => { throw failure; });
    result.resolve([{ id: 'child', children: [] }]);
    await completed.promise;
    expect((report.mock.calls as unknown[][])[0]?.[0]).toBeInstanceOf(AggregateError);
    expect(((report.mock.calls as unknown[][])[0]?.[0] as AggregateError).errors).toEqual([failure]);
    expect(tree.getState().childrenLoadStateById.get('root')).toEqual({ status: 'loaded' });
    expect(tree.getParentId('child')).toBe('root');
  });

  it('resolves the shared operation even when subscribers and the reporter throw', async () => {
    const data = { items: [{ id: 'root' }], getItemId, getChildren: () => undefined };
    const model = buildTreeModel<Item>(data);
    const report = vi.fn(() => { throw new Error('reporter'); });
    const subscriptions = new Subscriptions(report);
    const failure = new Error('subscriber');
    subscriptions.subscribe(() => { throw failure; });
    const lazy = new LazyLoading(model, data, {
      hasChildren: () => true,
      loadChildren: async () => [{ id: 'child', children: [] }],
    }, () => subscriptions.notifyAsync());
    await expect(lazy.start('root')).resolves.toBeUndefined();
    expect(lazy.snapshot().get('root')).toEqual({ status: 'loaded' });
    expect(model.nodes.get('root')?.childIds).toEqual(['child']);
    expect(report).toHaveBeenCalledTimes(1);
    expect((report.mock.calls as unknown[][])[0]?.[0]).toBeInstanceOf(AggregateError);
  });

  it('records synchronous loader errors and isolates lifecycle callback errors', async () => {
    const data = { items: [{ id: 'root' }], getItemId, getChildren: () => undefined };
    const model = buildTreeModel<Item>(data);
    const failure = new Error('loader');
    const notify = vi.fn();
    const lazy = new LazyLoading(model, data, {
      hasChildren: () => true,
      loadChildren: () => { throw failure; },
      onChildrenLoadStart: () => { throw new Error('start callback'); },
      onChildrenLoadError: () => { throw new Error('error callback'); },
    }, notify);
    await expect(lazy.start('root')).rejects.toBe(failure);
    expect(lazy.snapshot().get('root')).toEqual({ status: 'error', error: failure });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('keeps state entries independent in snapshots', () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, hasChildren: () => true,
      loadChildren: async () => [],
    });
    const entry = tree.getState().childrenLoadStateById.get('root')!;
    (entry as { status: string }).status = 'loaded';
    expect(tree.getState().childrenLoadStateById.get('root')).toEqual({ status: 'unloaded' });
  });

  it('ignores a late result for a replaced node with the same public ID', async () => {
    const result = deferred<readonly Item[]>();
    const data = { items: [{ id: 'root' }], getItemId, getChildren: () => undefined };
    const model = buildTreeModel<Item>(data);
    const notify = vi.fn();
    const success = vi.fn();
    const lazy = new LazyLoading(model, data, {
      hasChildren: () => true, loadChildren: () => result.promise, onChildrenLoadSuccess: success,
    }, notify);
    const operation = lazy.start('root')!;
    const replacement = buildTreeModel<Item>(data).nodes.get('root')!;
    model.nodes.set('root', replacement);
    result.resolve([{ id: 'late' }]);
    await operation;
    expect(model.nodes.has('late')).toBe(false);
    expect(model.nodes.get('root')?.childIds).toEqual([]);
    expect(lazy.snapshot().get('root')).toEqual({ status: 'unloaded' });
    expect(success).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('rejects incomplete lazy configuration', () => {
    expect(() => createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, hasChildren: () => true,
    } as never)).toThrow(ConfigurationError);
  });
});
