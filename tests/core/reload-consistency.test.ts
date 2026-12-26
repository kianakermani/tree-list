import { describe, expect, it, vi } from 'vitest';
import { createTreeList, ConfigurationError, InvalidOperationError } from '../../src/index.js';
import { MutationJournal } from '../../src/core/mutation-journal.js';
import { buildTreeModel } from '../../src/core/tree-model.js';
import { LazyLoading } from '../../src/core/lazy-loading.js';

interface Item {
  id: string;
  children?: readonly Item[];
  parent?: string | null;
  label?: string;
  disabled?: boolean;
}

const getItemId = (item: Item) => item.id;
const ids = (items: readonly { readonly id: string }[] | undefined) => items?.map(getItemId);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('reload consistency', () => {
  it('keeps local deletions, additions, updates and sibling order while applying unrelated remote changes', async () => {
    const response = deferred<readonly Item[]>();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [
        { id: 'b', label: 'old', children: [] }, { id: 'c', children: [] }, { id: 'd', children: [] },
      ] }],
      getItemId, hasChildren: (item) => item.id === 'a', loadChildren: () => response.promise,
      defaultSelectedIds: ['b', 'c'], defaultExpandedIds: ['a', 'b', 'c'],
    });
    const load = tree.reloadChildren('a');
    tree.removeItem('c');
    tree.addItem({ id: 'local', children: [] }, 'd');
    tree.updateItem('b', { label: 'local' });
    response.resolve([
      { id: 'd', label: 'remote', children: [] }, { id: 'c', children: [] },
      { id: 'b', label: 'remote', children: [] }, { id: 'remote', children: [] },
    ]);
    await load;
    expect(ids(tree.getChildren('a'))).toEqual(['b', 'd', 'remote']);
    expect(ids(tree.getChildren('d'))).toEqual(['local']);
    expect(tree.getItem('b')?.label).toBe('local');
    expect(tree.getItem('d')?.label).toBe('remote');
    expect(tree.getChildren('c')).toBeUndefined();
    expect(tree.getState().selectedIds).toEqual(['b']);
    expect(tree.getState().expandedIds).toEqual(['a', 'b']);
  });

  it('preserves a reinserted instance and its placement even if the response contains the old ID', async () => {
    const response = deferred<readonly Item[]>();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [{ id: 'b', children: [{ id: 'old' }] }, { id: 'c', children: [] }, { id: 'holder', children: [] }] }],
      getItemId, hasChildren: (item) => item.id === 'a', loadChildren: () => response.promise,
      selectedIds: ['b'], expandedIds: ['b'],
    });
    const load = tree.reloadChildren('a');
    tree.removeItem('b');
    tree.addItem({ id: 'b', label: 'new', children: [{ id: 'new-child' }] }, 'holder');
    response.resolve([{ id: 'b', label: 'old', children: [{ id: 'old' }] }, { id: 'c', children: [] }, { id: 'holder', children: [] }]);
    await load;
    expect(ids(tree.getChildren('a'))).toEqual(['c', 'holder']);
    expect(ids(tree.getChildren('holder'))).toEqual(['b']);
    expect(tree.getItem('b')?.label).toBe('new');
    expect(ids(tree.getChildren('b'))).toEqual(['new-child']);
    expect(tree.getChildren('old')).toBeUndefined();
    expect(tree.getState().selectedIds).toEqual(['b']);
    expect(tree.getState().expandedIds).toEqual(['b']);
  });

  it('does not resurrect an item added and deleted while a request is pending', async () => {
    const response = deferred<readonly Item[]>();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId, hasChildren: () => true,
      loadChildren: () => response.promise,
    });
    const load = tree.reloadChildren('a');
    // Insertion directly into a loading parent is prohibited. Mutate a descendant instead.
    response.resolve([{ id: 'b', children: [] }]);
    await load;
    const second = deferred<readonly Item[]>();
    const nested = createTreeList<Item>({
      items: [{ id: 'a', children: [{ id: 'b', children: [] }] }], getItemId,
      hasChildren: (item) => item.id === 'a', loadChildren: () => second.promise,
    });
    const pending = nested.reloadChildren('a');
    nested.addItem({ id: 'temp', children: [] }, 'b');
    nested.removeItem('temp');
    second.resolve([{ id: 'b', children: [{ id: 'temp', children: [] }, { id: 'remote', children: [] }] }]);
    await pending;
    expect(ids(nested.getChildren('b'))).toEqual(['remote']);
  });

  it('retains cached descendants, identity and load state for omitted nested children', async () => {
    const parent = deferred<readonly Item[]>();
    const child = deferred<readonly Item[]>();
    const model = buildTreeModel<Item>({ items: [{ id: 'a', children: [{ id: 'b' }] }], getItemId });
    const loading = new LazyLoading(model, { items: [], getItemId }, {
      hasChildren: () => true, loadChildren: (item) => item.id === 'a' ? parent.promise : child.promise,
    }, () => {});
    const childLoad = loading.reload('b');
    child.resolve([{ id: 'cached', children: [] }]);
    await childLoad;
    const identity = model.nodes.get('b')!.identity;
    const cachedIdentity = model.nodes.get('cached')!.identity;
    const parentLoad = loading.reload('a');
    parent.resolve([{ id: 'b', label: 'remote' }]);
    await parentLoad;
    expect(model.nodes.get('b')!.identity).toBe(identity);
    expect(model.nodes.get('cached')!.identity).toBe(cachedIdentity);
    expect(model.nodes.get('b')!.childrenInitialized).toBe(true);
    expect(model.nodes.get('b')!.childIds).toEqual(['cached']);
    expect(loading.snapshot().get('b')).toEqual({ status: 'loaded' });
  });

  it('treats explicit empty and nonempty children as replacement data', async () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [
        { id: 'b', children: [{ id: 'old' }] }, { id: 'c', children: [{ id: 'gone' }] },
      ] }], getItemId, hasChildren: (item) => item.id === 'a',
      loadChildren: async () => [{ id: 'b', children: [] }, { id: 'c', children: [{ id: 'new' }] }],
    });
    await tree.reloadChildren('a');
    expect(ids(tree.getChildren('b'))).toEqual([]);
    expect(ids(tree.getChildren('c'))).toEqual(['new']);
    expect(tree.getChildren('old')).toBeUndefined();
    expect(tree.getChildren('gone')).toBeUndefined();
  });

  it('preserves flat cached subtrees and applies local changes', async () => {
    const response = deferred<readonly Item[]>();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', parent: null }, { id: 'b', parent: 'a' }, { id: 'old', parent: 'b' }],
      getItemId, getParentId: (item) => item.parent,
      hasChildren: (item) => item.id === 'a', loadChildren: () => response.promise,
      defaultSelectedIds: ['old'],
    });
    const load = tree.reloadChildren('a');
    tree.removeItem('old');
    tree.addItem({ id: 'local', parent: 'ignored' }, 'b');
    response.resolve([{ id: 'b', parent: 'ignored' }, { id: 'remote', parent: 'ignored' }]);
    await load;
    expect(ids(tree.getChildren('a'))).toEqual(['b', 'remote']);
    expect(ids(tree.getChildren('b'))).toEqual(['local']);
    expect(tree.getParentId('local')).toBe('b');
    expect(tree.getState().selectedIds).toEqual([]);
  });

  it('preserves a descendant load completed while an ancestor reload is pending', async () => {
    const parent = deferred<readonly Item[]>();
    const child = deferred<readonly Item[]>();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [{ id: 'b' }] }], getItemId,
      hasChildren: (item) => item.id === 'a' || item.id === 'b',
      loadChildren: (item) => item.id === 'a' ? parent.promise : child.promise,
      defaultSelectedIds: ['b'], defaultExpandedIds: ['b'],
      selection: { type: 'checkbox', mode: 'cascade' },
    });
    const ancestor = tree.reloadChildren('a');
    const descendant = tree.reloadChildren('b');
    child.resolve([{ id: 'loaded', children: [] }]);
    await descendant;
    parent.resolve([{ id: 'b', children: [] }, { id: 'other', children: [] }]);
    await ancestor;
    expect(ids(tree.getChildren('b'))).toEqual(['loaded']);
    expect(tree.getState().childrenLoadStateById.get('b')).toEqual({ status: 'loaded' });
    expect(tree.getState().selectedIds).toEqual(['b', 'loaded']);
    expect(tree.getState().expandedIds).toEqual(['b']);
  });

  it('keeps a completed initial descendant load and leaves unrelated requests active', async () => {
    const ancestor = deferred<readonly Item[]>();
    const child = deferred<readonly Item[]>();
    const other = deferred<readonly Item[]>();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [{ id: 'b' }] }, { id: 'other' }], getItemId,
      hasChildren: () => true,
      loadChildren: (item) => item.id === 'a' ? ancestor.promise : item.id === 'b' ? child.promise : other.promise,
    });
    const first = tree.reloadChildren('a');
    tree.expandItem('b');
    const second = tree.reloadChildren('b');
    const unrelated = tree.reloadChildren('other');
    child.resolve([{ id: 'cached', children: [] }]);
    await second;
    ancestor.resolve([{ id: 'b', children: [] }]);
    await first;
    expect(ids(tree.getChildren('b'))).toEqual(['cached']);
    expect(tree.getState().childrenLoadStateById.get('other')).toEqual({ status: 'loading' });
    expect(tree.reloadChildren('other')).toBe(unrelated);
    other.resolve([{ id: 'other-child', children: [] }]);
    await unrelated;
    expect(ids(tree.getChildren('other'))).toEqual(['other-child']);
  });

  it('inherits cascade from a selected retained descendant and respects disabled barriers', async () => {
    const change = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [{ id: 'b', children: [] }, { id: 'outside', children: [] }] }],
      getItemId, hasChildren: (item) => item.id === 'a',
      loadChildren: async () => [{ id: 'b', children: [
        { id: 'new', children: [{ id: 'deep', children: [] }] },
        { id: 'disabled', disabled: true, children: [{ id: 'blocked', children: [] }] },
      ] }, { id: 'outside', children: [] }],
      selection: { type: 'checkbox', mode: 'cascade' }, isItemDisabled: (item) => !!item.disabled,
      defaultSelectedIds: ['b', 'outside'], onSelectedIdsChange: change,
    });
    await tree.reloadChildren('a');
    expect(tree.getState().selectedIds).toEqual(['b', 'new', 'deep', 'outside']);
    expect(change).toHaveBeenCalledOnce();
    expect(change.mock.calls[0]![0]).toMatchObject({
      selectedIds: ['b', 'new', 'deep', 'outside'], addedIds: ['new', 'deep'], removedIds: [],
    });
  });

  it('requests cascade changes without mutating controlled selection', async () => {
    const change = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [{ id: 'b', children: [] }] }], getItemId,
      hasChildren: (item) => item.id === 'a',
      loadChildren: async () => [{ id: 'b', children: [{ id: 'new', children: [] }] }],
      selectedIds: ['b'], selection: { type: 'checkbox', mode: 'cascade' }, onSelectedIdsChange: change,
    });
    await tree.reloadChildren('a');
    expect(tree.getState().selectedIds).toEqual(['b']);
    expect(change.mock.calls[0]![0]).toMatchObject({ selectedIds: ['b', 'new'], addedIds: ['new'], removedIds: [] });
  });

  it('rejects conflicting stale radio IDs without changing the tree', async () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [{ id: 'b', children: [{ id: 'x' }] }] },
        { id: 'other', children: [{ id: 'y' }] }],
      getItemId, hasChildren: (item) => item.id === 'a',
      loadChildren: async () => [{ id: 'b', children: [{ id: 'x' }, { id: 'y' }] }],
      selection: { type: 'radio', scope: 'siblings' }, selectedIds: ['x', 'y'],
    });
    tree.removeItem('x');
    tree.removeItem('y');
    await expect(tree.reloadChildren('a')).rejects.toBeInstanceOf(ConfigurationError);
    expect(ids(tree.getChildren('b'))).toEqual([]);
    expect(tree.getState().selectedIds).toEqual(['x', 'y']);
  });

  it('rechecks revisions after a reentrant predicate and preserves its committed mutation', async () => {
    const response = deferred<readonly Item[]>();
    let mutate = false;
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a', children: [{ id: 'b', children: [] }] }], getItemId,
      hasChildren: (item) => {
        if (mutate && item.id === 'remote') {
          mutate = false;
          tree.addItem({ id: 'local', children: [] }, 'b');
        }
        return item.id === 'a';
      },
      loadChildren: () => response.promise,
    });
    const load = tree.reloadChildren('a');
    mutate = true;
    response.resolve([{ id: 'b', children: [] }, { id: 'remote' }]);
    await load;
    expect(ids(tree.getChildren('b'))).toEqual(['local']);
    expect(ids(tree.getChildren('a'))).toEqual(['b', 'remote']);
  });

  it('rejects a reentrant synchronous insertion without undoing the nested commit', () => {
    let mutate = false;
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId,
      hasChildren: (item) => {
        if (mutate && item.id === 'outer') {
          mutate = false;
          tree.addItem({ id: 'inner', children: [] });
        }
        return false;
      },
      loadChildren: async () => [],
    });
    mutate = true;
    expect(() => tree.addItem({ id: 'outer' })).toThrow(InvalidOperationError);
    expect(ids(tree.getAllItems())).toEqual(['a', 'inner']);
  });

  it('leaves local data intact when a predicate throws during reconciliation', async () => {
    const response = deferred<readonly Item[]>();
    const failure = new Error('predicate');
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [{ id: 'b', children: [] }] }], getItemId,
      hasChildren: (item) => { if (item.id === 'bad') throw failure; return item.id === 'a'; },
      loadChildren: () => response.promise, defaultSelectedIds: ['b'],
    });
    const load = tree.reloadChildren('a');
    tree.updateItem('b', { label: 'local' });
    const listener = vi.fn();
    tree.subscribe(listener);
    response.resolve([{ id: 'bad' }]);
    await expect(load).rejects.toBe(failure);
    expect(ids(tree.getChildren('a'))).toEqual(['b']);
    expect(tree.getItem('b')?.label).toBe('local');
    expect(tree.getState().selectedIds).toEqual(['b']);
    expect(listener).toHaveBeenCalledOnce(); // error state only
  });

  it('shares requests and cleans journal entries after success and failure', async () => {
    const journal = new MutationJournal();
    const first = deferred<readonly Item[]>();
    const second = deferred<readonly Item[]>();
    const model = buildTreeModel<Item>({ items: [{ id: 'a', children: [] }, { id: 'b', children: [] }], getItemId });
    const loading = new LazyLoading(model, { items: [], getItemId }, {
      hasChildren: () => true, loadChildren: (item) => item.id === 'a' ? first.promise : second.promise,
    }, () => {}, undefined, journal);
    const a = loading.reload('a');
    expect(loading.reload('a')).toBe(a);
    const b = loading.reload('b');
    journal.record({ updated: ['a'] });
    expect(journal.retainedEntries).toBe(1);
    first.resolve([]);
    await a;
    expect(journal.retainedEntries).toBeGreaterThan(0);
    second.reject(new Error('failed'));
    await expect(b).rejects.toThrow('failed');
    expect(journal.retainedEntries).toBe(0);
    journal.record({ added: ['later'] });
    expect(journal.retainedEntries).toBe(0);
  });

  it('rejects an unsafe duplicate placement without changing either subtree', async () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }, { id: 'outside', children: [{ id: 'x' }] }],
      getItemId, hasChildren: (item) => item.id === 'a',
      loadChildren: async () => [{ id: 'x', children: [] }],
    });
    await expect(tree.reloadChildren('a')).rejects.toThrow();
    expect(ids(tree.getChildren('a'))).toEqual([]);
    expect(ids(tree.getChildren('outside'))).toEqual(['x']);
  });
});

