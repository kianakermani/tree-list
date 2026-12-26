import { describe, expect, it, vi } from 'vitest';
import { createTreeList, ConfigurationError, DuplicateIdError, InvalidOperationError, ItemNotFoundError } from '../../src/index.js';

interface Item {
  id: string;
  parent?: string | null;
  children?: readonly Item[];
}

const getItemId = (item: Item) => item.id;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('reload and retry', () => {
  it('replaces cached nested children atomically and preserves retained and unrelated state', async () => {
    const response = deferred<readonly Item[]>();
    const change = vi.fn();
    const tree = createTreeList<Item>({
      items: [
        { id: 'root', children: [{ id: 'keep', children: [] }, { id: 'gone', children: [] }] },
        { id: 'other', children: [] },
      ],
      getItemId, hasChildren: (item) => item.id === 'root',
      loadChildren: () => response.promise,
      defaultSelectedIds: ['keep', 'gone', 'other'], defaultExpandedIds: ['root', 'keep', 'gone'],
      onSelectedIdsChange: change,
    });
    const states: string[] = [];
    tree.subscribe(() => states.push(tree.getState().childrenLoadStateById.get('root')?.status ?? 'absent'));
    const operation = tree.reloadChildren('root');
    expect(tree.getChildren('root')?.map(getItemId)).toEqual(['keep', 'gone']);
    expect(tree.getState().childrenLoadStateById.get('root')).toEqual({ status: 'loading' });
    response.resolve([{ id: 'keep', children: [{ id: 'new', children: [] }] }]);
    await operation;
    expect(tree.getAllItems().map(getItemId)).toEqual(['root', 'keep', 'new', 'other']);
    expect(tree.getParentId('new')).toBe('keep');
    expect(tree.getState().selectedIds).toEqual(['keep', 'other']);
    expect(tree.getState().expandedIds).toEqual(['root', 'keep']);
    expect(states).toEqual(['loading', 'loaded']);
    expect(change).not.toHaveBeenCalled();
  });

  it('retries a failed initial load and shares active requests', async () => {
    const failure = new Error('first');
    const retry = deferred<readonly Item[]>();
    const loadChildren = vi.fn().mockRejectedValueOnce(failure).mockReturnValueOnce(retry.promise);
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, hasChildren: () => true, loadChildren,
    });
    tree.expandItem('root');
    await expect(tree.reloadChildren('root')).rejects.toBe(failure);
    expect(tree.getState().childrenLoadStateById.get('root')).toEqual({ status: 'error', error: failure });
    const first = tree.reloadChildren('root');
    expect(tree.reloadChildren('root')).toBe(first);
    tree.collapseItem('root');
    tree.expandItem('root');
    expect(loadChildren).toHaveBeenCalledTimes(2);
    retry.resolve([{ id: 'child', children: [] }]);
    await first;
    expect(tree.getChildren('root')?.map(getItemId)).toEqual(['child']);
    expect(tree.getState().childrenLoadStateById.get('root')).toEqual({ status: 'loaded' });
  });

  it('runs different node reloads concurrently', async () => {
    const a = deferred<readonly Item[]>();
    const b = deferred<readonly Item[]>();
    const loadChildren = vi.fn((item: Item) => item.id === 'a' ? a.promise : b.promise);
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }, { id: 'b', children: [] }], getItemId,
      hasChildren: () => true, loadChildren,
    });
    const first = tree.reloadChildren('a');
    const second = tree.reloadChildren('b');
    expect(tree.reloadChildren('a')).toBe(first);
    expect(loadChildren).toHaveBeenCalledTimes(2);
    b.resolve([{ id: 'b1', children: [] }]);
    await second;
    expect(tree.getState().childrenLoadStateById.get('a')).toEqual({ status: 'loading' });
    a.resolve([{ id: 'a1', children: [] }]);
    await first;
    expect(tree.getAllItems().map(getItemId)).toEqual(['a', 'a1', 'b', 'b1']);
  });

  it('preserves the previous subtree and selection on loader and validation failures', async () => {
    const failure = new Error('loader');
    const onError = vi.fn();
    const loadChildren = vi.fn().mockRejectedValueOnce(failure)
      .mockResolvedValueOnce([{ id: 'new' }, { id: 'outside' }]);
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [{ id: 'old', children: [] }] }, { id: 'outside', children: [] }],
      getItemId, hasChildren: (item) => item.id === 'root', loadChildren,
      defaultSelectedIds: ['old'], defaultExpandedIds: ['root', 'old'], onChildrenLoadError: onError,
    });
    await expect(tree.reloadChildren('root')).rejects.toBe(failure);
    await expect(tree.reloadChildren('root')).rejects.toBeInstanceOf(DuplicateIdError);
    expect(tree.getAllItems().map(getItemId)).toEqual(['root', 'old', 'outside']);
    expect(tree.getState().selectedIds).toEqual(['old']);
    expect(tree.getState().expandedIds).toEqual(['root', 'old']);
    expect(tree.getState().childrenLoadStateById.get('root')?.status).toBe('error');
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('ignores obsolete results after an ancestor replaces a node with the same ID', async () => {
    const old = deferred<readonly Item[]>();
    const fresh = deferred<readonly Item[]>();
    const parent = deferred<readonly Item[]>();
    let childCalls = 0;
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [{ id: 'child', children: [] }] }], getItemId,
      hasChildren: (item) => item.id === 'root' || item.id === 'child',
      loadChildren: (item) => item.id === 'root' ? parent.promise : (++childCalls === 1 ? old.promise : fresh.promise),
    });
    const obsolete = tree.reloadChildren('child');
    const replacement = tree.reloadChildren('root');
    parent.resolve([{ id: 'child', children: [] }]);
    await replacement;
    const current = tree.reloadChildren('child');
    expect(current).not.toBe(obsolete);
    fresh.resolve([{ id: 'fresh', children: [] }]);
    await current;
    old.resolve([{ id: 'obsolete', children: [] }]);
    await obsolete;
    expect(tree.getChildren('child')?.map(getItemId)).toEqual(['fresh']);
    expect(tree.getChildren('obsolete')).toBeUndefined();
    expect(tree.getState().childrenLoadStateById.get('child')).toEqual({ status: 'loaded' });
  });

  it('ignores obsolete failures without changing the replacement state', async () => {
    const old = deferred<readonly Item[]>();
    const error = new Error('obsolete');
    const onError = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [{ id: 'child', children: [] }] }], getItemId,
      hasChildren: () => true,
      loadChildren: (item) => item.id === 'root' ? Promise.resolve([{ id: 'child', children: [] }]) : old.promise,
      onChildrenLoadError: onError,
    });
    const obsolete = tree.reloadChildren('child');
    await tree.reloadChildren('root');
    old.reject(error);
    await expect(obsolete).rejects.toBe(error);
    expect(tree.getState().childrenLoadStateById.has('child')).toBe(false);
    expect(onError).not.toHaveBeenCalled();
  });

  it('attaches flat results to the requested parent and ignores payload parent fields', async () => {
    const getParentId = vi.fn((item: Item) => item.parent);
    const child = Object.freeze({ id: 'child', parent: 'elsewhere' });
    const tree = createTreeList<Item>({
      items: [{ id: 'root', parent: null }, { id: 'old', parent: 'root' }],
      getItemId, getParentId, hasChildren: (item) => item.id === 'root',
      loadChildren: async () => [child],
    });
    await tree.reloadChildren('root');
    expect(tree.getChildren('root')).toEqual([child]);
    expect(tree.getParentId('child')).toBe('root');
    expect(tree.getChildren('old')).toBeUndefined();
    expect(getParentId).toHaveBeenCalledTimes(2);
    expect(child.parent).toBe('elsewhere');
  });

  it('inherits cascade selection for new eligible nodes and preserves controlled state until accepted', async () => {
    const changes = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [{ id: 'old', children: [] }] }, { id: 'other', children: [] }],
      getItemId, selection: { type: 'checkbox', mode: 'cascade' },
      selectedIds: ['root', 'old', 'other'], expandedIds: ['root', 'old'],
      isItemDisabled: (item) => item.id === 'blocked', onSelectedIdsChange: changes,
      hasChildren: (item) => item.id === 'root',
      loadChildren: async () => [
        { id: 'new', children: [{ id: 'grand', children: [] }] },
        { id: 'blocked', children: [{ id: 'hidden', children: [] }] },
      ],
    });
    await tree.reloadChildren('root');
    expect(tree.getState().selectedIds).toEqual(['root', 'other', 'old']);
    expect(tree.getState().expandedIds).toEqual(['root', 'old']);
    expect(changes).toHaveBeenCalledWith({
      selectedIds: ['root', 'new', 'grand', 'other', 'old'],
      addedIds: ['new', 'grand'], removedIds: [], itemId: 'root', item: tree.getItem('root'),
    });
    tree.setControlledState({ selectedIds: ['root', 'new', 'grand', 'other', 'old'], expandedIds: ['root', 'old'] });
    expect(tree.getState().selectedIds).toEqual(['root', 'new', 'grand', 'other', 'old']);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it('reports async callback and subscriber errors without changing the result', async () => {
    const callbackError = new Error('selection');
    const subscriberError = new Error('subscriber');
    const report = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, selection: { type: 'checkbox', mode: 'cascade' },
      defaultSelectedIds: ['root'], hasChildren: () => true,
      loadChildren: async () => [{ id: 'child', children: [] }],
      onSelectedIdsChange: () => { throw callbackError; },
      onAsyncSubscriberError: report,
    });
    const operation = tree.reloadChildren('root');
    const unsubscribe = tree.subscribe(() => { throw subscriberError; });
    await expect(operation).resolves.toBeUndefined();
    expect(tree.getState().selectedIds).toEqual(['root', 'child']);
    expect(report.mock.calls.map(([error]) => (error as AggregateError).errors)).toEqual([[callbackError], [subscriberError]]);
    unsubscribe();
  });

  it('rejects invalid reloads without changing state', async () => {
    const plain = createTreeList<Item>({ items: [{ id: 'root' }], getItemId });
    await expect(plain.reloadChildren('missing')).rejects.toBeInstanceOf(ItemNotFoundError);
    await expect(plain.reloadChildren('root')).rejects.toBeInstanceOf(InvalidOperationError);
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, hasChildren: () => false, loadChildren: async () => [],
    });
    await expect(tree.reloadChildren('root')).rejects.toBeInstanceOf(InvalidOperationError);
    expect(tree.getState().childrenLoadStateById.size).toBe(0);
  });
  it('reconciles uncontrolled cascade selection on replacement', async () => {
    const change = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [{ id: 'old', children: [] }] }, { id: 'other', children: [] }],
      getItemId, selection: { type: 'checkbox', mode: 'cascade' },
      defaultSelectedIds: ['root', 'other'], onSelectedIdsChange: change,
      hasChildren: (item) => item.id === 'root',
      loadChildren: async () => [{ id: 'new', children: [{ id: 'grand', children: [] }] }],
    });
    await tree.reloadChildren('root');
    expect(tree.getState().selectedIds).toEqual(['root', 'new', 'grand', 'other']);
    expect(change).toHaveBeenCalledWith({
      selectedIds: ['root', 'new', 'grand', 'other'], addedIds: ['new', 'grand'], removedIds: ['old'],
      itemId: 'root', item: tree.getItem('root'),
    });
  });

  it('rejects a reload that would violate the Radio/Siblings invariant', async () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [
        { id: 'p1', children: [{ id: 'a', children: [] }] },
        { id: 'p2', children: [{ id: 'b', children: [] }] },
      ] }],
      getItemId, selection: { type: 'radio', scope: 'siblings' }, defaultSelectedIds: ['a', 'b'],
      hasChildren: (item) => item.id === 'root',
      loadChildren: async () => [{ id: 'a', children: [] }, { id: 'b', children: [] }],
    });
    await expect(tree.reloadChildren('root')).rejects.toBeInstanceOf(ConfigurationError);
    expect(tree.getParentId('a')).toBe('p1');
    expect(tree.getParentId('b')).toBe('p2');
    expect(tree.getState().selectedIds).toEqual(['a', 'b']);
  });
});
