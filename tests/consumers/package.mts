import { createTreeList, type TreeList, type DeepReadonly } from 'tree-list';
import { mountTreeList, type TreeListUIOptions, type MountedTreeList } from 'tree-list/ui';

interface Item { id: string; name: string; children?: readonly Item[] }
declare const container: HTMLElement;
const items: readonly Item[] = [{ id: 'root', name: 'Root' }];
const inferredTree = createTreeList({ items, getItemId: item => item.id });
const tree: TreeList<Item> = inferredTree;
const options: TreeListUIOptions<Item> = {
  ariaLabel: 'Tree', getItemLabel: item => item.name,
  renderItem: (item, context) => item.name + context.depth,
};
const view: MountedTreeList = mountTreeList(container, tree, options);
const item: DeepReadonly<Item> = tree.getItem('root');
const name: string = item.name;
// @ts-expect-error Public items are readonly.
item.name = 'Changed';
// @ts-expect-error IDs must be strings or numbers.
tree.expandItem(false);
void name;
void view;
