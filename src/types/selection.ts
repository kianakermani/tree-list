import type { TreeListExpansionOptions } from './expansion.js';
import type { DeepReadonly } from './read-api.js';
import type { TreeListItemId } from './tree-data.js';

export type TreeSelectionOptions =
  | false
  | { type: 'checkbox'; mode?: 'independent' | 'cascade' }
  | { type: 'radio'; scope?: 'siblings' | 'tree' };

export interface TreeListSelectionChange<TItem> {
  readonly selectedIds: readonly TreeListItemId[];
  readonly addedIds: readonly TreeListItemId[];
  readonly removedIds: readonly TreeListItemId[];
  readonly itemId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
}

export interface TreeListStateOptions<TItem> extends TreeListExpansionOptions<TItem> {
  /** Reports asynchronous subscriber failures. Defaults to console.error. */
  onAsyncSubscriberError?: (error: AggregateError) => void;
  selection?: TreeSelectionOptions;
  isItemDisabled?: (item: TItem) => boolean;
  defaultSelectedIds?: readonly TreeListItemId[];
  selectedIds?: readonly TreeListItemId[];
  onSelectedIdsChange?: (event: TreeListSelectionChange<TItem>) => void;
}
