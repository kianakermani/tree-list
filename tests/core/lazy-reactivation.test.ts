import { describe, expect, it, vi } from 'vitest';
import { createTreeList } from '../../src/index.js';

interface Item {
  id: string;
  lazy?: boolean;
  parent?: string | null;
  children?: readonly Item[];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const getItemId = (item: Item) => item.id;

describe('lazy loading reactivated controlled expansion', () => {
  it.each(['initial', 'reload'] as const)('starts a reintroduced expanded node after %s ingestion', async mode => {
    const parent = deferred<readonly Item[]>();
    const child = deferred<readonly Item[]>();
    const loadChildren = vi.fn((item: Item) => item.id === 'parent' ? parent.promise : child.promise);
    const tree = createTreeList<Item>({
      items: [{ id: 'parent', lazy: true, ...(mode === 'reload' ? { children: [] } : {}) },
        { id: 'child', children: [] }],
      getItemId, expandedIds: ['child'], hasChildren: item => !!item.lazy, loadChildren,
    });
    tree.removeItem('child');
    let parentLoad: Promise<void>;
    if (mode === 'initial') {
      tree.setControlledState({ expandedIds: ['child', 'parent'] });
      parentLoad = tree.reloadChildren('parent'); // Shares the initial request.
    } else {
      parentLoad = tree.reloadChildren('parent');
    }
    parent.resolve([{ id: 'child', lazy: true }]);
    await parentLoad;
    expect(loadChildren.mock.calls.map(([item]) => item.id)).toEqual(['parent', 'child']);
    expect(tree.getState().childrenLoadStateById.get('child')).toEqual({ status: 'loading' });
    expect(tree.getState().expandedIds).toContain('child');
    const childLoad = tree.reloadChildren('child');
    expect(tree.reloadChildren('child')).toBe(childLoad);
    child.resolve([{ id: 'grandchild', children: [] }]);
    await childLoad;
    expect(tree.getState().childrenLoadStateById.get('child')).toEqual({ status: 'loaded' });
    expect(tree.getParentId('grandchild')).toBe('child');
    expect(loadChildren).toHaveBeenCalledTimes(2);
  });

  it('exposes failure and retries the reactivated node', async () => {
    const failure = Error('child failed');
    const child = deferred<readonly Item[]>();
    const onError = vi.fn();
    let attempts = 0;
    const loadChildren = vi.fn((item: Item): Promise<readonly Item[]> => item.id === 'parent'
      ? Promise.resolve([{ id: 'child', lazy: true }])
      : ++attempts === 1 ? Promise.reject(failure) : child.promise);
    const tree = createTreeList<Item>({
      items: [{ id: 'parent', lazy: true }, { id: 'child', children: [] }],
      getItemId, expandedIds: ['child'], hasChildren: item => !!item.lazy, loadChildren,
      onChildrenLoadError: onError,
    });
    tree.removeItem('child');
    await tree.reloadChildren('parent');
    await Promise.resolve();
    expect(tree.getState().childrenLoadStateById.get('child')).toEqual({ status: 'error', error: failure });
    expect(onError).toHaveBeenCalledOnce();
    const retry = tree.reloadChildren('child');
    child.resolve([]);
    await retry;
    expect(tree.getState().childrenLoadStateById.get('child')).toEqual({ status: 'loaded' });
    expect(loadChildren).toHaveBeenCalledTimes(3);
  });

  it('reactivates flat results without applying an obsolete request to the replacement', async () => {
    const obsolete = deferred<readonly Item[]>();
    const replacement = deferred<readonly Item[]>();
    let attempts = 0;
    const loadChildren = vi.fn((item: Item): Promise<readonly Item[]> => {
      if (item.id === 'parent') return Promise.resolve([{ id: 'child', lazy: true, parent: 'ignored' }]);
      return ++attempts === 1 ? obsolete.promise : replacement.promise;
    });
    const tree = createTreeList<Item>({
      items: [{ id: 'parent', lazy: true }, { id: 'child', lazy: true }],
      getItemId, getParentId: item => item.parent, expandedIds: ['child'],
      hasChildren: item => !!item.lazy, loadChildren,
    });
    const oldRequest = tree.reloadChildren('child');
    tree.removeItem('child');
    await tree.reloadChildren('parent');
    const newRequest = tree.reloadChildren('child');
    expect(newRequest).not.toBe(oldRequest);
    expect(loadChildren.mock.calls.map(([item]) => item.id)).toEqual(['child', 'parent', 'child']);
    obsolete.resolve([{ id: 'obsolete' }]);
    await oldRequest;
    expect(tree.getChildren('child')).toEqual([]);
    expect(tree.getState().childrenLoadStateById.get('child')).toEqual({ status: 'loading' });
    replacement.resolve([{ id: 'fresh' }]);
    await newRequest;
    expect(tree.getParentId('child')).toBe('parent');
    expect(tree.getParentId('fresh')).toBe('child');
    expect(tree.getChildren('obsolete')).toBeUndefined();
  });

  it('starts an expanded lazy node introduced by addItem only once', async () => {
    const child = deferred<readonly Item[]>();
    const loadChildren = vi.fn(() => child.promise);
    const tree = createTreeList<Item>({
      items: [{ id: 'child', children: [] }], getItemId, expandedIds: ['child'],
      hasChildren: item => !!item.lazy, loadChildren,
    });
    tree.removeItem('child');
    tree.addItem({ id: 'child', lazy: true });
    const request = tree.reloadChildren('child');
    expect(loadChildren).toHaveBeenCalledOnce();
    child.resolve([]);
    await request;
    expect(tree.getState().childrenLoadStateById.get('child')).toEqual({ status: 'loaded' });
  });
});
