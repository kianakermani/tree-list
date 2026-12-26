import type { TreeListStateOptions } from '../types/selection.js';
import type { LazyLoadingConfig } from '../types/lazy-loading.js';
import type { TreeListDataOptions } from '../types/tree-data.js';
import { TreeListCore } from './tree-list-core.js';
import { buildTreeModel } from './tree-model.js';

export type TreeListOptions<TItem> = TreeListDataOptions<TItem> &
  TreeListStateOptions<TItem> & LazyLoadingConfig<TItem>;

/** Public operations available in the current Core implementation. */
export type TreeList<TItem> = Pick<TreeListCore<TItem>,
  | 'getState'
  | 'getItem'
  | 'getChildren'
  | 'getChildIds'
  | 'getAllItems'
  | 'getParentId'
  | 'getAncestors'
  | 'getDescendants'
  | 'getSiblings'
  | 'getDepth'
  | 'getInteractionMetadata'
  | 'isItemDisabled'
  | 'getSelectedItems'
  | 'traverse'
  | 'expandItem'
  | 'collapseItem'
  | 'reloadChildren'
  | 'addItem'
  | 'updateItem'
  | 'removeItem'
  | 'selectItem'
  | 'deselectItem'
  | 'setControlledState'
  | 'subscribe'
>;

export function createTreeList<TItem>(options: TreeListOptions<TItem>): TreeList<TItem> {
  return new TreeListCore(buildTreeModel(options), options, options);
}
