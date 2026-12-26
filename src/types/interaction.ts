export type TreeListSelectionMode =
  | { readonly type: 'none' }
  | { readonly type: 'checkbox'; readonly mode: 'independent' | 'cascade' }
  | { readonly type: 'radio'; readonly scope: 'tree' | 'siblings' };

export interface TreeListInteractionMetadata {
  readonly selection: TreeListSelectionMode;
}
