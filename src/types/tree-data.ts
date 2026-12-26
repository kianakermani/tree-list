export type TreeListItemId = string | number;

export interface TreeListBaseOptions<TItem> {
  items: readonly TItem[];
  getItemId: (item: TItem) => TreeListItemId;
}

// Collect declared children across union members, allowing leaves to omit the property.
type DeclaredChildren<T> = T extends unknown
  ? 'children' extends keyof T ? T['children' & keyof T] : never
  : never;

export type NestedDataOptions<TItem> = {
  getParentId?: never;
  rootId?: never;
} & (
  | { getChildren: (item: TItem) => readonly TItem[] | undefined }
  | ([DeclaredChildren<TItem>] extends [never] ? never
      : [DeclaredChildren<TItem>] extends [readonly TItem[] | undefined]
        ? { getChildren?: (item: TItem) => readonly TItem[] | undefined }
        : never)
);

export interface FlatDataOptions<TItem> {
  getParentId: (item: TItem) => TreeListItemId | null | undefined;
  getChildren?: never;
  rootId?: TreeListItemId;
}

export type TreeListDataOptions<TItem> = TreeListBaseOptions<TItem> &
  (NestedDataOptions<TItem> | FlatDataOptions<TItem>);
