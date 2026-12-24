import type { TreeListItemId } from './tree-data.js';

export type TreeListChildrenLoadState =
  | { readonly status: 'unloaded' }
  | { readonly status: 'loading' }
  | { readonly status: 'loaded' }
  | { readonly status: 'error'; readonly error: unknown };

export interface TreeListState {
  readonly rootIds: readonly TreeListItemId[];
  readonly expandedIds: readonly TreeListItemId[];
  readonly selectedIds: readonly TreeListItemId[];
  readonly childrenLoadStateById: ReadonlyMap<TreeListItemId, TreeListChildrenLoadState>;
}
