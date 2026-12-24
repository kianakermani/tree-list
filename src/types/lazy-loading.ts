import type { DeepReadonly } from './read-api.js';
import type { TreeListItemId } from './tree-data.js';

export interface TreeListChildrenLoadEvent<TItem> {
  readonly parentId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
}

export interface TreeListChildrenLoadSuccessEvent<TItem> extends TreeListChildrenLoadEvent<TItem> {
  readonly children: readonly DeepReadonly<TItem>[];
}

export interface TreeListChildrenLoadErrorEvent<TItem> extends TreeListChildrenLoadEvent<TItem> {
  readonly error: unknown;
}

export interface LazyLoadingOptions<TItem> {
  hasChildren: (item: TItem) => boolean;
  loadChildren: (item: TItem) => Promise<readonly TItem[]>;
  onChildrenLoadStart?: (event: TreeListChildrenLoadEvent<TItem>) => void;
  onChildrenLoadSuccess?: (event: TreeListChildrenLoadSuccessEvent<TItem>) => void;
  onChildrenLoadError?: (event: TreeListChildrenLoadErrorEvent<TItem>) => void;
}

export type LazyLoadingConfig<TItem> =
  | { hasChildren?: never; loadChildren?: never }
  | LazyLoadingOptions<TItem>;
