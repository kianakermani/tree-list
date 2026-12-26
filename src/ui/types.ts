import type {
  DeepReadonly,
  TreeListChildrenLoadState,
  TreeListItemId,
} from '../index.js';

export interface TreeListRenderContext<TItem> {
  readonly itemId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
  readonly depth: number;
  readonly expanded: boolean;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly loadState: TreeListChildrenLoadState | undefined;
}

export interface TreeListUIClassNames {
  root?: string;
  item?: string;
  row?: string;
  group?: string;
  expandControl?: string;
  selectionControl?: string;
  label?: string;
  status?: string;
}

export interface TreeListUIOptions<TItem> {
  ariaLabel: string;
  getItemLabel: (item: DeepReadonly<TItem>) => string;
  dir?: 'ltr' | 'rtl' | 'auto';
  classNames?: TreeListUIClassNames;
  renderItem?: (item: DeepReadonly<TItem>, context: TreeListRenderContext<TItem>) => Node | string;
  onItemClick?: (event: {
    readonly itemId: TreeListItemId;
    readonly item: DeepReadonly<TItem>;
  }) => void;
  /** Reports UI integration errors. Defaults to console.error. */
  onError?: (error: unknown) => void;
}

export interface MountedTreeList {
  destroy(): void;
}
