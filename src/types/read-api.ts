import type { TreeListItemId } from './tree-data.js';

export type DeepReadonly<T> = T extends (...args: infer TArgs) => infer TResult
  ? (...args: TArgs) => TResult
  : T extends readonly (infer TItem)[]
    ? readonly DeepReadonly<TItem>[]
    : T extends object
      ? { readonly [TKey in keyof T]: DeepReadonly<T[TKey]> }
      : T;

export type TreeListTraversalCallback<TItem> = (
  item: DeepReadonly<TItem>,
  depth: number,
  parentId: TreeListItemId | null,
) => unknown;
