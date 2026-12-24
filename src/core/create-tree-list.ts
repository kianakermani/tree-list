import type { TreeListExpansionOptions } from '../types/expansion.js';
import type { TreeListDataOptions } from '../types/tree-data.js';
import { TreeListExpansion } from './expansion.js';
import { buildTreeModel } from './tree-model.js';

export type TreeListOptions<TItem> = TreeListDataOptions<TItem> & TreeListExpansionOptions<TItem>;

/** Public operations available in the current Core implementation. */
export type TreeList<TItem> = Pick<TreeListExpansion<TItem>,
  | 'getState'
  | 'getItem'
  | 'getChildren'
  | 'getAllItems'
  | 'getParentId'
  | 'getAncestors'
  | 'getDescendants'
  | 'getSiblings'
  | 'getDepth'
  | 'traverse'
  | 'expandItem'
  | 'collapseItem'
  | 'setControlledState'
  | 'subscribe'
>;

export function createTreeList<TItem>(options: TreeListOptions<TItem>): TreeList<TItem> {
  return new TreeListExpansion(buildTreeModel(options), options);
}
