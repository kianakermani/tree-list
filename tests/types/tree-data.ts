import { createTreeList, type TreeList, type NestedDataOptions, type FlatDataOptions } from '../../src/index.js';

interface Item { id: string; children?: readonly Item[]; parent?: string | null }
const getItemId = (item: Item) => item.id;
const nested: NestedDataOptions<Item> = {};
const flat: FlatDataOptions<Item> = { getParentId: (item) => item.parent };
const tree: TreeList<Item> = createTreeList<Item>({
  items: [{ id: 'a', children: [{ id: 'b', children: [] }] }], getItemId, ...nested,
});
createTreeList<Item>({ items: [{ id: 'a' }], getItemId, ...flat });

interface Custom { id: string; kids?: readonly Custom[]; children?: readonly number[] }
createTreeList<Custom>({
  items: [{ id: 'a', kids: [{ id: 'b' }] }],
  getItemId: (item) => item.id, getChildren: (item) => item.kids,
});

interface Invalid { id: string; children?: readonly number[] }
// @ts-expect-error Default children must contain Item objects.
createTreeList<Invalid>({ items: [{ id: 'a', children: [1] }], getItemId: (item) => item.id });
// @ts-expect-error A custom accessor must return the item type.
createTreeList<Invalid>({ items: [{ id: 'a' }], getItemId: (item) => item.id, getChildren: (item) => item.children });
// @ts-expect-error Flat and nested accessors cannot be combined.
createTreeList<Item>({ items: [], getItemId, getParentId: (item) => item.parent, getChildren: (item) => item.children });
void tree;

type Mixed = { kind: 'good'; children?: readonly Mixed[] } | { kind: 'bad'; children: readonly number[] };
// @ts-expect-error Every union member must support the default child accessor.
const mixed: NestedDataOptions<Mixed> = {};
void mixed;
