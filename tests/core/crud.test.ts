import { describe, expect, it, vi } from 'vitest';
import {
  createTreeList, ConfigurationError, DuplicateIdError, InvalidOperationError,
  InvalidParentError, ItemNotFoundError,
} from '../../src/index.js';
import { TreeListCore } from '../../src/core/tree-list-core.js';
import { buildTreeModel, hasNodeIdentity } from '../../src/core/tree-model.js';

interface Item {
  id: string;
  name?: string;
  parent?: string | null;
  children?: readonly Item[];
  disabled?: boolean;
}

const getItemId = (item: Item) => item.id;
const ids = (items: readonly { readonly id: string }[]) => items.map(getItemId);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('CRUD', () => {
  it('inserts nested subtrees and roots at the requested positions without mutating payloads', () => {
    const root: Item = Object.freeze({ id: 'root', children: Object.freeze([{ id: 'a', children: [] }]) });
    const data = { items: [root], getItemId };
    const model = buildTreeModel<Item>(data);
    const tree = new TreeListCore(model, {}, data);
    const identity = model.nodes.get('root')!.identity;
    const child: Item = Object.freeze({ id: 'b', children: Object.freeze([{ id: 'b1', children: [] }]) });
    expect(tree.addItem(child, 'root', 0)).toBe(child);
    tree.addItem({ id: 'first', children: [] }, null, 0);
    expect(ids(tree.getAllItems())).toEqual(['first', 'root', 'b', 'b1', 'a']);
    expect(tree.getParentId('b1')).toBe('b');
    expect(hasNodeIdentity(model, 'root', identity)).toBe(true);
    expect(root.children?.map(getItemId)).toEqual(['a']);
    expect(tree.removeItem('b').map(getItemId)).toEqual(['b', 'b1']);
    expect(ids(tree.getAllItems())).toEqual(['first', 'root', 'a']);
  });

  it('uses explicit placement in Flat mode and leaves payload parent fields alone', () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'root', parent: null }], getItemId, getParentId: (item) => item.parent,
      rootId: 'ROOT',
    });
    const child: Item = Object.freeze({ id: 'child', parent: 'ignored', children: [{ id: 'ignored' }] });
    tree.addItem(child, 'root');
    tree.addItem({ id: 'second', parent: 'ignored' }, 'ROOT');
    expect(ids(tree.getAllItems())).toEqual(['root', 'child', 'second']);
    expect(tree.getParentId('child')).toBe('root');
    expect(tree.getParentId('second')).toBeNull();
    expect(tree.getChildren('child')).toEqual([]);
    tree.updateItem('child', { parent: 'another', name: 'updated' });
    expect(tree.getParentId('child')).toBe('root');
    expect(child.parent).toBe('ignored');
    expect(ids(tree.removeItem('root'))).toEqual(['root', 'child']);
    expect(ids(tree.getAllItems())).toEqual(['second']);
  });

  it('rejects duplicate IDs, missing parents and invalid positions atomically', () => {
    const tree = createTreeList<Item>({ items: [{ id: 'root', children: [] }], getItemId });
    const listener = vi.fn();
    tree.subscribe(listener);
    expect(() => tree.addItem({ id: 'new', children: [{ id: 'root' }] }, 'root')).toThrow(DuplicateIdError);
    expect(() => tree.addItem({ id: 'new' }, 'missing')).toThrow(InvalidParentError);
    for (const index of [-1, 1, 0.5, NaN]) {
      expect(() => tree.addItem({ id: 'new' }, 'root', index)).toThrow(InvalidOperationError);
    }
    expect(ids(tree.getAllItems())).toEqual(['root']);
    expect(listener).not.toHaveBeenCalled();
    const flat = createTreeList<Item>({ items: [], getItemId, getParentId: (item) => item.parent });
    expect(() => flat.addItem({ id: -1 as unknown as string })).toThrow(ConfigurationError);
  });

  it('rejects insertion into unloaded or loading lazy parents', async () => {
    const result = deferred<readonly Item[]>();
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, hasChildren: () => true, loadChildren: () => result.promise,
    });
    expect(() => tree.addItem({ id: 'manual' }, 'root')).toThrow(InvalidOperationError);
    tree.expandItem('root');
    expect(() => tree.addItem({ id: 'manual' }, 'root')).toThrow(InvalidOperationError);
    const operation = tree.reloadChildren('root');
    result.resolve([]);
    await operation;
    tree.addItem({ id: 'manual', children: [] }, 'root');
    expect(ids(tree.getChildren('root')!)).toEqual(['manual']);
  });

  it('shallow merges payloads without changing identity or internal relationships', () => {
    const original: Item = Object.freeze({ id: 'root', name: 'before', children: Object.freeze([{ id: 'a' }]) });
    const data = { items: [original], getItemId };
    const model = buildTreeModel<Item>(data);
    const tree = new TreeListCore(model, { defaultSelectedIds: ['a'], defaultExpandedIds: ['root'] }, data);
    const identity = model.nodes.get('root')!.identity;
    tree.addItem({ id: 'b', children: [] }, 'root');
    const updated = tree.updateItem('root', { name: 'after' });
    expect(updated).not.toBe(original);
    expect(updated.name).toBe('after');
    expect(original.name).toBe('before');
    expect(ids(tree.getChildren('root')!)).toEqual(['a', 'b']);
    expect(hasNodeIdentity(model, 'root', identity)).toBe(true);
    expect(tree.getState().selectedIds).toEqual(['a']);
    expect(tree.getState().expandedIds).toEqual(['root']);
    tree.updateItem('root', { children: [{ id: 'a' }, { id: 'b' }] });
    expect(ids(tree.getChildren('root')!)).toEqual(['a', 'b']);
    expect(tree.getItem('a')).toBe(original.children?.[0]);
  });

  it('rejects invalid updates without changing data or notifying', () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [{ id: 'a', children: [] }] }, { id: 'other', children: [] }], getItemId,
    });
    const listener = vi.fn();
    tree.subscribe(listener);
    expect(() => tree.updateItem('missing', { name: 'x' })).toThrow(ItemNotFoundError);
    expect(() => tree.updateItem('root', { id: 'other' })).toThrow(InvalidOperationError);
    expect(() => tree.updateItem('root', { children: [{ id: 'other' }] })).toThrow(InvalidOperationError);
    expect(() => tree.updateItem('root', { children: [{ id: 'root' }] })).toThrow(InvalidOperationError);
    const root = tree.getItem('root');
    expect(tree.updateItem('root', {})).toBe(root);
    expect(ids(tree.getAllItems())).toEqual(['root', 'a', 'other']);
    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps a pending load attached to the updated node identity', async () => {
    const result = deferred<readonly Item[]>();
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, hasChildren: () => true, loadChildren: () => result.promise,
    });
    tree.expandItem('root');
    const operation = tree.reloadChildren('root');
    tree.updateItem('root', { name: 'updated' });
    result.resolve([{ id: 'child', children: [] }]);
    await operation;
    expect(tree.getItem('root').name).toBe('updated');
    expect(tree.getParentId('child')).toBe('root');
  });

  it('deletes subtrees and prunes uncontrolled state with one notification and no state callbacks', () => {
    const selected = vi.fn();
    const expanded = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [{ id: 'a', children: [{ id: 'aa' }] }] }, { id: 'other' }],
      getItemId, defaultSelectedIds: ['a', 'aa', 'other'], defaultExpandedIds: ['root', 'a', 'other'],
      onSelectedIdsChange: selected, onExpandedIdsChange: expanded,
    });
    const observed: unknown[] = [];
    tree.subscribe(() => observed.push(tree.getState()));
    expect(ids(tree.removeItem('a'))).toEqual(['a', 'aa']);
    expect(tree.getState().selectedIds).toEqual(['other']);
    expect(tree.getState().expandedIds).toEqual(['root', 'other']);
    expect(observed).toHaveLength(1);
    expect(selected).not.toHaveBeenCalled();
    expect(expanded).not.toHaveBeenCalled();
    expect(() => tree.removeItem('a')).toThrow(ItemNotFoundError);
    expect(() => tree.getItem('aa')).toThrow(ItemNotFoundError);
  });

  it('retains controlled IDs and rejects conflicting stale Radio/Siblings reinsertions', () => {
    const selected = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'p1', children: [{ id: 'a' }] }, { id: 'p2', children: [{ id: 'b' }] }],
      getItemId, selection: { type: 'radio', scope: 'siblings' },
      selectedIds: ['a', 'b'], expandedIds: ['a'], onSelectedIdsChange: selected,
    });
    tree.removeItem('a');
    const listener = vi.fn();
    tree.subscribe(listener);
    expect(() => tree.addItem({ id: 'a' }, 'p2')).toThrow(ConfigurationError);
    expect(tree.getChildren('p2')?.map(getItemId)).toEqual(['b']);
    expect(listener).not.toHaveBeenCalled();
    tree.addItem({ id: 'a', children: [] }, 'p1');
    expect(tree.getState().selectedIds).toEqual(['a', 'b']);
    expect(tree.getState().expandedIds).toEqual(['a']);
    expect(selected).not.toHaveBeenCalled();
  });

  it('discards a deleted node load even if the same ID is reinserted', async () => {
    const result = deferred<readonly Item[]>();
    const tree = createTreeList<Item>({
      items: [{ id: 'root' }], getItemId, hasChildren: () => true, loadChildren: () => result.promise,
    });
    tree.expandItem('root');
    const operation = tree.reloadChildren('root');
    tree.removeItem('root');
    tree.addItem({ id: 'root', children: [] });
    result.resolve([{ id: 'obsolete' }]);
    await operation;
    expect(ids(tree.getAllItems())).toEqual(['root']);
    expect(tree.getState().childrenLoadStateById.has('root')).toBe(false);
  });

  it('inherits cascade selection through eligible inserted descendants and respects disabled barriers', () => {
    const calls: string[] = [];
    const change = vi.fn(() => { calls.push('change'); });
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [] }], getItemId,
      selection: { type: 'checkbox', mode: 'cascade' }, defaultSelectedIds: ['root'],
      isItemDisabled: (item) => item.disabled === true, onSelectedIdsChange: change,
    });
    tree.subscribe(() => { calls.push('subscriber'); expect(tree.getState().selectedIds).toEqual(['root', 'a', 'aa']); });
    tree.addItem({ id: 'a', children: [{ id: 'aa' }] }, 'root');
    expect(calls).toEqual(['change', 'subscriber']);
    expect(change).toHaveBeenCalledWith({
      selectedIds: ['root', 'a', 'aa'], addedIds: ['a', 'aa'], removedIds: [],
      itemId: 'root', item: tree.getItem('root'),
    });
    tree.addItem({ id: 'blocked', disabled: true, children: [{ id: 'under' }] }, 'root');
    expect(tree.getState().selectedIds).toEqual(['root', 'a', 'aa']);
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('requests controlled cascade selection without mutating it', () => {
    const change = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [] }], getItemId,
      selection: { type: 'checkbox', mode: 'cascade' }, selectedIds: ['root'], onSelectedIdsChange: change,
    });
    tree.addItem({ id: 'child', children: [] }, 'root');
    expect(tree.getState().selectedIds).toEqual(['root']);
    expect(change).toHaveBeenCalledWith({
      selectedIds: ['root', 'child'], addedIds: ['child'], removedIds: [],
      itemId: 'root', item: tree.getItem('root'),
    });
  });

  it('propagates synchronous subscriber and cascade callback errors after commit', () => {
    const callbackError = new Error('callback');
    const subscriberError = new Error('subscriber');
    const last = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'root', children: [] }], getItemId,
      selection: { type: 'checkbox', mode: 'cascade' }, defaultSelectedIds: ['root'],
      onSelectedIdsChange: () => { throw callbackError; },
    });
    tree.subscribe(() => { throw subscriberError; });
    tree.subscribe(last);
    let error: unknown;
    try { tree.addItem({ id: 'child', children: [] }, 'root'); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toEqual([callbackError, subscriberError]);
    expect(last).toHaveBeenCalledTimes(1);
    expect(tree.getState().selectedIds).toEqual(['root', 'child']);
    expect(tree.getParentId('child')).toBe('root');
  });
});
