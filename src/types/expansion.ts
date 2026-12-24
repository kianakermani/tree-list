import type { DeepReadonly } from './read-api.js';
import type { TreeListItemId } from './tree-data.js';

export interface TreeListExpansionChange<TItem> {
  readonly expandedIds: readonly TreeListItemId[];
  readonly itemId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
  readonly expanded: boolean;
}

export interface TreeListControlledState {
  selectedIds?: readonly TreeListItemId[];
  expandedIds?: readonly TreeListItemId[];
}

export interface TreeListExpansionOptions<TItem> {
  defaultExpandedIds?: readonly TreeListItemId[];
  expandedIds?: readonly TreeListItemId[];
  onExpandedIdsChange?: (event: TreeListExpansionChange<TItem>) => void;
}
