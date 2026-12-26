import { describe, expect, it } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { LazyLoading } from '../../src/core/lazy-loading.js';
import { MutationJournal } from '../../src/core/mutation-journal.js';
import { buildTreeModel } from '../../src/core/tree-model.js';

interface Item { id: string; label?: string; children?: readonly Item[] }
const getItemId = (item: Item) => item.id;
const ids = (items: readonly { readonly id: string }[] | undefined) => items?.map(getItemId);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

describe('overlapping reloads', () => {
  it.each(['ancestor-first', 'descendant-first'] as const)(
    'preserves committed CRUD and pending identity in %s order', async (order) => {
      const ancestor = deferred<readonly Item[]>(), descendant = deferred<readonly Item[]>();
      const tree = createTreeList<Item>({
        items: [{ id: 'a', children: [{ id: 'b', children: [{ id: 'c', children: [{ id: 'd', children: [] }] }] }] }],
        getItemId, hasChildren: (item) => item.id === 'a' || item.id === 'b',
        loadChildren: (item) => item.id === 'a' ? ancestor.promise : descendant.promise,
        defaultSelectedIds: ['c', 'd'], defaultExpandedIds: ['a', 'b', 'd'],
      });
      const a = tree.reloadChildren('a'), b = tree.reloadChildren('b');
      tree.updateItem('c', { label: 'local' });
      tree.removeItem('d');
      tree.addItem({ id: 'local', children: [] }, 'c');
      const finishA = async () => { ancestor.resolve([{ id: 'b' }, { id: 'remote-a', children: [] }]); await a; };
      const finishB = async () => {
        descendant.resolve([{ id: 'c', label: 'remote', children: [{ id: 'd', children: [] }] }, { id: 'remote-b', children: [] }]);
        await b;
      };
      if (order === 'ancestor-first') {
        await finishA();
        expect(tree.getState().childrenLoadStateById.get('b')).toEqual({ status: 'loading' });
        expect(tree.reloadChildren('b')).toBe(b);
        await finishB();
      } else { await finishB(); await finishA(); }
      expect(ids(tree.getChildren('a'))).toEqual(['b', 'remote-a']);
      expect(ids(tree.getChildren('b'))).toEqual(['c', 'remote-b']);
      expect(ids(tree.getChildren('c'))).toEqual(['local']);
      expect(tree.getItem('c').label).toBe('local');
      expect(tree.getChildren('d')).toBeUndefined();
      expect(tree.getState().selectedIds).toEqual(['c']);
      expect(tree.getState().expandedIds).toEqual(['a', 'b']);
    },
  );

  it('invalidates an active descendant when explicit children replace its node', async () => {
    const ancestor = deferred<readonly Item[]>(), descendant = deferred<readonly Item[]>();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [{ id: 'b', children: [{ id: 'old', children: [] }] }] }],
      getItemId, hasChildren: () => true,
      loadChildren: (item) => item.id === 'a' ? ancestor.promise : descendant.promise,
    });
    const a = tree.reloadChildren('a'), b = tree.reloadChildren('b');
    ancestor.resolve([{ id: 'b', children: [] }]);
    await a;
    descendant.resolve([{ id: 'obsolete', children: [] }]);
    await b;
    expect(ids(tree.getChildren('b'))).toEqual([]);
    expect(tree.getChildren('obsolete')).toBeUndefined();
    expect(tree.getChildren('old')).toBeUndefined();
  });

  it('releases journal history as overlapping requests finish', async () => {
    const ancestor = deferred<readonly Item[]>(), descendant = deferred<readonly Item[]>();
    const model = buildTreeModel<Item>({ items: [{ id: 'a', children: [{ id: 'b', children: [] }] }], getItemId });
    const journal = new MutationJournal();
    const lazy = new LazyLoading(model, { items: [], getItemId, getChildren: (item: Item) => item.children }, {
      hasChildren: () => true, loadChildren: (item) => item.id === 'a' ? ancestor.promise : descendant.promise,
    }, () => {}, undefined, journal);
    const a = lazy.reload('a'), b = lazy.reload('b');
    descendant.resolve([{ id: 'child', children: [] }]); await b;
    expect(journal.retainedEntries).toBeGreaterThan(0);
    ancestor.resolve([{ id: 'b' }]); await a;
    expect(model.nodes.get('b')?.childIds).toEqual(['child']);
    expect(journal.retainedEntries).toBe(0);
  });

  it('merges large locally edited sibling groups with remote-only anchors', async () => {
    const response = deferred<readonly Item[]>();
    const count = 1500;
    const local = Array.from({ length: count }, (_, i) => ({ id: 'b' + i, children: [] }));
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: local }], getItemId,
      hasChildren: (item) => item.id === 'a', loadChildren: () => response.promise,
    });
    const operation = tree.reloadChildren('a');
    tree.removeItem('b1');
    const remote: Item[] = [];
    for (let i = count - 1; i >= 0; i--) remote.push({ id: 'x' + i, children: [] }, { id: 'b' + i, children: [] });
    response.resolve(remote); await operation;
    const result = ids(tree.getChildren('a'))!;
    const expected: string[] = [];
    for (let i = 0; i < count; i++) if (i !== 1) expected.push('x' + i, 'b' + i);
    expected.push('x1'); // b1 was deleted; x1 has no surviving anchor before b0, so it precedes x0.
    // The remote x1 anchors to b0, preserving its position before x0.
    expected.splice(expected.length - 1, 1);
    expected.unshift('x1');
    expect(result).toEqual(expected);
  });
});

