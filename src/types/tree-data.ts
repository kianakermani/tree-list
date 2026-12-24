export type TreeListItemId = string | number;

export interface TreeListBaseOptions<TItem> {
  items: readonly TItem[];
  getItemId: (item: TItem) => TreeListItemId;
}

export type NestedDataOptions<TItem> = {
  getParentId?: never;
  rootId?: never;
} & (
  TItem extends { children?: readonly unknown[] | undefined }
    ? { getChildren?: (item: TItem) => readonly TItem[] | undefined }
    : { getChildren: (item: TItem) => readonly TItem[] | undefined }
);

export interface FlatDataOptions<TItem> {
  getParentId: (item: TItem) => TreeListItemId | null | undefined;
  getChildren?: never;
  rootId?: TreeListItemId;
}

export type TreeListDataOptions<TItem> = TreeListBaseOptions<TItem> &
  (NestedDataOptions<TItem> | FlatDataOptions<TItem>);
