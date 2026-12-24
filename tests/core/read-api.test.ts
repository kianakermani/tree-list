import { describe, expect, it } from 'vitest';
import { ItemNotFoundError } from '../../src/core/errors.js';
import { TreeListReader } from '../../src/core/read-api.js';
import { buildTreeModel } from '../../src/core/tree-model.js';

interface Item {
  id: string;
  children?: readonly Item[];
  parent?: string | null;
}

function nestedModel() {
  const leaf = Object.freeze({ id: 'leaf' });
  const branch = Object.freeze({ id: 'branch', children: Object.freeze([leaf]) });
  const root = Object.freeze({
    id: 'root',
    children: Object.freeze([branch, Object.freeze({ id: 'sibling' })]),
  });
  return buildTreeModel<Item>({
    items: Object.freeze([root, Object.freeze({ id: 'other' })]),
    getItemId: (item) => item.id,
  });
}

function flatModel() {
  return buildTreeModel<Item>({
    items: [
      { id: 'leaf', parent: 'branch' },
      { id: 'root', parent: null },
      { id: 'branch', parent: 'root' },
      { id: 'other', parent: null },
      { id: 'sibling', parent: 'root' },
    ],
    getItemId: (item) => item.id,
    getParentId: (item) => item.parent,
  });
}

describe.each([
  ['Nested', nestedModel],
  ['Flat', flatModel],
] as const)('%s read APIs', (_mode, makeModel) => {
  it('reads roots, children and all items in stored DFS order', () => {
    const model = makeModel();
    const tree = new TreeListReader(model);
    const ids = (items: readonly { readonly id: string }[] | undefined) =>
      items?.map((item) => item.id);

    expect(ids(tree.getChildren(null))).toEqual(['root', 'other']);
    expect(ids(tree.getChildren('root'))).toEqual(['branch', 'sibling']);
    expect(ids(tree.getChildren('leaf'))).toEqual([]);
    expect(ids(tree.getAllItems())).toEqual(['root', 'branch', 'leaf', 'sibling', 'other']);
    expect(tree.getItem('leaf')).toBe(model.nodes.get('leaf')?.item);
  });

  it('reads parents, ancestors, descendants, siblings and depth', () => {
    const tree = new TreeListReader(makeModel());
    expect(tree.getParentId('root')).toBeNull();
    expect(tree.getParentId('leaf')).toBe('branch');
    expect(tree.getAncestors('leaf')).toEqual(['root', 'branch']);
    expect(tree.getAncestors('root')).toEqual([]);
    expect(tree.getDescendants('root').map((item) => item.id))
      .toEqual(['branch', 'leaf', 'sibling']);
    expect(tree.getDescendants('leaf')).toEqual([]);
    expect(tree.getSiblings('branch').map((item) => item.id)).toEqual(['sibling']);
    expect(tree.getSiblings('root').map((item) => item.id)).toEqual(['other']);
    expect(tree.getSiblings('leaf')).toEqual([]);
    expect(['root', 'branch', 'leaf', 'other'].map((id) => tree.getDepth(id)))
      .toEqual([0, 1, 2, 0]);
  });

  it('handles missing IDs according to the contract', () => {
    const tree = new TreeListReader(makeModel());
    expect(tree.getParentId('missing')).toBeUndefined();
    expect(tree.getChildren('missing')).toBeUndefined();
    for (const read of [
      () => tree.getItem('missing'),
      () => tree.getAncestors('missing'),
      () => tree.getDescendants('missing'),
      () => tree.getSiblings('missing'),
      () => tree.getDepth('missing'),
    ]) {
      expect(read).toThrow(ItemNotFoundError);
    }
  });

  it('traverses in DFS preorder with depth and parent, stopping only on false', () => {
    const tree = new TreeListReader(makeModel());
    const visits: unknown[] = [];
    const results = [0, undefined, null, '', false];
    tree.traverse((item, depth, parentId) => {
      visits.push([item.id, depth, parentId]);
      return results[visits.length - 1];
    });
    expect(visits).toEqual([
      ['root', 0, null], ['branch', 1, 'root'], ['leaf', 2, 'branch'],
      ['sibling', 1, 'root'], ['other', 0, null],
    ]);

    const stopped: string[] = [];
    tree.traverse((item) => {
      stopped.push(item.id);
      return item.id === 'branch' ? false : true;
    });
    expect(stopped).toEqual(['root', 'branch']);
  });

  it('returns independent collections without changing input items', () => {
    const model = makeModel();
    const tree = new TreeListReader(model);
    const original = model.nodes.get('root')?.item;
    const roots = tree.getChildren(null)!;
    (roots as Item[]).reverse();
    const all = tree.getAllItems();
    (all as Item[]).pop();
    expect(tree.getChildren(null)?.map((item) => item.id)).toEqual(['root', 'other']);
    expect(tree.getAllItems()).toHaveLength(5);
    expect(tree.getItem('root')).toBe(original);
  });
});

it('snapshots traversal relationships before callbacks change the model', () => {
  const model = nestedModel();
  const tree = new TreeListReader(model);
  const visits: unknown[] = [];
  tree.traverse((item, depth, parentId) => {
    visits.push([item.id, depth, parentId]);
    if (item.id === 'root') {
      model.rootIds.reverse();
      model.nodes.get('root')!.childIds.length = 0;
      model.nodes.delete('leaf');
    }
  });
  expect(visits).toEqual([
    ['root', 0, null], ['branch', 1, 'root'], ['leaf', 2, 'branch'],
    ['sibling', 1, 'root'], ['other', 0, null],
  ]);
  expect(tree.getAllItems().map((item) => item.id)).toEqual(['other', 'root']);
});

it('reads an empty tree without triggering any callbacks', () => {
  const tree = new TreeListReader(buildTreeModel<Item>({
    items: [], getItemId: (item) => item.id,
  }));
  expect(tree.getChildren(null)).toEqual([]);
  expect(tree.getAllItems()).toEqual([]);
  let visits = 0;
  tree.traverse(() => { visits++; });
  expect(visits).toBe(0);
});
