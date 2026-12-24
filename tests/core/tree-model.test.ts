import { describe, expect, it } from 'vitest';
import {
  CircularReferenceError,
  ConfigurationError,
  DuplicateIdError,
  InvalidParentError,
} from '../../src/core/errors.js';
import { buildTreeModel, hasNodeIdentity } from '../../src/core/tree-model.js';
import type { TreeListDataOptions } from '../../src/types/tree-data.js';

interface Item {
  id: string;
  children?: readonly Item[];
}

interface FlatItem {
  id: string;
  parent?: string | number | null;
}

const getItemId = (item: { id: string }) => item.id;
const getParentId = (item: FlatItem) => item.parent;

describe('buildTreeModel', () => {
  it('preserves explicit empty and uninitialized nested children internally', () => {
    const items = Object.freeze([
      Object.freeze({ id: 'empty', children: Object.freeze([]) }),
      Object.freeze({ id: 'unloaded', children: undefined }),
      Object.freeze({ id: 'omitted' }),
    ]);
    const model = buildTreeModel({
      items,
      getItemId,
    });
    expect(model.nodes.get('empty')?.childrenInitialized).toBe(true);
    expect(model.nodes.get('unloaded')?.childrenInitialized).toBe(false);
    expect(model.nodes.get('omitted')?.childrenInitialized).toBe(false);
    expect(model.nodes.get('empty')?.childIds).toEqual([]);
    expect(model.nodes.get('unloaded')?.childIds).toEqual([]);
    expect(model.nodes.get('empty')?.item).toBe(items[0]);
    expect(model.nodes.get('unloaded')?.item).toBe(items[1]);
  });

  it('preserves initialization from a custom nested accessor', () => {
    interface CustomItem { id: string; kids?: readonly CustomItem[] }
    const model = buildTreeModel<CustomItem>({
      items: [{ id: 'empty', kids: [] }, { id: 'unloaded' }],
      getItemId,
      getChildren: (item) => item.kids,
    });
    expect(model.nodes.get('empty')?.childrenInitialized).toBe(true);
    expect(model.nodes.get('unloaded')?.childrenInitialized).toBe(false);
  });

  it('tracks known flat relationships without reading nested children', () => {
    const model = buildTreeModel({
      items: [
        { id: 'child', parent: 'root', children: [{ id: 'ignored' }] },
        { id: 'root', parent: null, children: [] },
        { id: 'other', parent: null, children: [] },
      ],
      getItemId,
      getParentId: (item) => item.parent,
    });
    expect(model.nodes.get('root')?.childrenInitialized).toBe(true);
    expect(model.nodes.get('root')?.childIds).toEqual(['child']);
    expect(model.nodes.get('other')?.childrenInitialized).toBe(false);
    expect(model.nodes.has('ignored')).toBe(false);
  });

  it('keeps identity stable and distinguishes new instances with the same ID', () => {
    const options = { items: [{ id: 'a' }], getItemId, getChildren: () => undefined };
    const first = buildTreeModel(options);
    const second = buildTreeModel(options);
    const identity = first.nodes.get('a')!.identity;
    expect(first.nodes.get('a')!.identity).toBe(identity);
    expect(hasNodeIdentity(first, 'a', identity)).toBe(true);
    expect(hasNodeIdentity(second, 'a', identity)).toBe(false);
    expect(second.nodes.get('a')!.identity).not.toBe(identity);
    expect(hasNodeIdentity(first, 'missing', identity)).toBe(false);
  });

  it('builds nested relationships in order without changing input references', () => {
    const leaf = Object.freeze({ id: 'leaf' });
    const children = Object.freeze([leaf, Object.freeze({ id: 'second' })]);
    const root = Object.freeze({ id: 'root', children });
    const items = Object.freeze([root, Object.freeze({ id: 'other' })]);
    const model = buildTreeModel<Item>({ items, getItemId });

    expect(model.rootIds).toEqual(['root', 'other']);
    expect(model.nodes.get('root')?.childIds).toEqual(['leaf', 'second']);
    expect(model.nodes.get('leaf')?.parentId).toBe('root');
    expect(model.nodes.get('leaf')?.item).toBe(leaf);
    expect(model.nodes.get('root')?.item).toBe(root);
    expect(model.nodes.get('other')?.parentId).toBeNull();
  });

  it('uses a custom children accessor for nested data', () => {
    interface CustomItem {
      id: string;
      kids?: readonly CustomItem[];
    }
    const child: CustomItem = { id: 'child' };
    const root: CustomItem = { id: 'root', kids: [child] };
    const model = buildTreeModel<CustomItem>({
      items: [root],
      getItemId,
      getChildren: (item) => item.kids,
    });

    expect(model.rootIds).toEqual(['root']);
    expect(model.nodes.get('root')?.childIds).toEqual(['child']);
    expect(model.nodes.get('child')?.item).toBe(child);
  });

  it('links flat items even when children precede parents and preserves sibling order', () => {
    const items: readonly FlatItem[] = [
      { id: 'child2', parent: 'root' },
      { id: 'other', parent: null },
      { id: 'child1', parent: 'root' },
      { id: 'root', parent: -1 },
      { id: 'grandchild', parent: 'child2' },
    ];
    const model = buildTreeModel({ items, getItemId, getParentId });

    expect(model.rootIds).toEqual(['other', 'root']);
    expect(model.nodes.get('root')?.childIds).toEqual(['child2', 'child1']);
    expect(model.nodes.get('grandchild')?.parentId).toBe('child2');
    expect(model.nodes.get('child2')?.item).toBe(items[0]);
  });

  it('accepts empty input in both modes', () => {
    const nested = buildTreeModel<Item>({ items: [], getItemId });
    const flat = buildTreeModel<FlatItem>({ items: [], getItemId, getParentId });
    for (const model of [nested, flat]) {
      expect(model.rootIds).toEqual([]);
      expect(model.nodes.size).toBe(0);
    }
  });

  it('rejects duplicate IDs in nested and flat inputs', () => {
    expect(() => buildTreeModel<Item>({
      items: [{ id: 'a', children: [{ id: 'b' }] }, { id: 'b' }],
      getItemId,
    })).toThrow(DuplicateIdError);
    expect(() => buildTreeModel<FlatItem>({
      items: [{ id: 'a' }, { id: 'a' }],
      getItemId,
      getParentId,
    })).toThrow(DuplicateIdError);
  });

  it('rejects a missing flat parent', () => {
    expect(() => buildTreeModel<FlatItem>({
      items: [{ id: 'a', parent: 'missing' }],
      getItemId,
      getParentId,
    })).toThrow(InvalidParentError);
  });

  it('rejects self-parenting and multi-node cycles in flat data', () => {
    for (const items of [
      [{ id: 'a', parent: 'a' }],
      [{ id: 'a', parent: 'b' }, { id: 'b', parent: 'c' }, { id: 'c', parent: 'a' }],
    ]) {
      expect(() => buildTreeModel<FlatItem>({ items, getItemId, getParentId }))
        .toThrow(CircularReferenceError);
    }
  });

  it('rejects a cycle in nested data', () => {
    const children: Item[] = [];
    const root: Item = { id: 'root', children };
    children.push({ id: 'child', children: [root] });
    expect(() => buildTreeModel<Item>({ items: [root], getItemId }))
      .toThrow(CircularReferenceError);
  });

  it('supports a custom root ID and rejects collisions with actual IDs', () => {
    const model = buildTreeModel<FlatItem>({
      items: [{ id: 'a', parent: 'ROOT' }, { id: 'b' }],
      getItemId,
      getParentId,
      rootId: 'ROOT',
    });
    expect(model.rootIds).toEqual(['a', 'b']);
    expect(() => buildTreeModel<FlatItem>({
      items: [{ id: 'ROOT' }], getItemId, getParentId, rootId: 'ROOT',
    })).toThrow(ConfigurationError);
    expect(() => buildTreeModel({
      items: [{ id: -1 }], getItemId: (item) => item.id, getParentId: () => null,
    })).toThrow(ConfigurationError);
  });

  it('rejects incompatible runtime options and invalid child data', () => {
    const incompatible = {
      items: [{ id: 'a' }], getItemId, getParentId, getChildren: () => [],
    } as unknown as TreeListDataOptions<Item>;
    const nestedRoot = {
      items: [{ id: 'a' }], getItemId, rootId: 'ROOT',
    } as unknown as TreeListDataOptions<Item>;
    const badChildren = {
      items: [{ id: 'a', children: 'invalid' }], getItemId,
    } as unknown as TreeListDataOptions<Item>;
    expect(() => buildTreeModel(incompatible)).toThrow(ConfigurationError);
    expect(() => buildTreeModel(nestedRoot)).toThrow(ConfigurationError);
    expect(() => buildTreeModel(badChildren)).toThrow(ConfigurationError);
  });
});
