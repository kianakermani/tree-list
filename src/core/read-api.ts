import type { DeepReadonly, TreeListTraversalCallback } from '../types/read-api.js';
import type { TreeListItemId } from '../types/tree-data.js';
import { ItemNotFoundError } from './errors.js';
import type { TreeModel } from './tree-model.js';

type TraversalEntry<TItem> = {
  item: TItem;
  depth: number;
  parentId: TreeListItemId | null;
};

/** Read operations over the internal model. */
export class TreeListReader<TItem> {
  constructor(private readonly model: TreeModel<TItem>) {}

  private requireNode(id: TreeListItemId) {
    const node = this.model.nodes.get(id);
    if (!node) throw new ItemNotFoundError(`Item not found: ${id}.`);
    return node;
  }

  private itemsFor(ids: readonly TreeListItemId[]): readonly DeepReadonly<TItem>[] {
    return ids.map((id) => this.requireNode(id).item as DeepReadonly<TItem>);
  }

  private snapshot(ids: readonly TreeListItemId[]): TraversalEntry<TItem>[] {
    const entries: TraversalEntry<TItem>[] = [];
    const stack = ids.map((id) => ({ id, depth: 0 })).reverse();
    while (stack.length > 0) {
      const { id, depth } = stack.pop()!;
      const node = this.requireNode(id);
      entries.push({ item: node.item, depth, parentId: node.parentId });
      for (let index = node.childIds.length - 1; index >= 0; index--) {
        stack.push({ id: node.childIds[index]!, depth: depth + 1 });
      }
    }
    return entries;
  }

  getItem(itemId: TreeListItemId): DeepReadonly<TItem> {
    return this.requireNode(itemId).item as DeepReadonly<TItem>;
  }

  getChildren(parentId: TreeListItemId | null): readonly DeepReadonly<TItem>[] | undefined {
    if (parentId === null) return this.itemsFor(this.model.rootIds);
    const node = this.model.nodes.get(parentId);
    return node ? this.itemsFor(node.childIds) : undefined;
  }

  /** Returns a copy of the direct child IDs, or undefined for a missing parent. */
  getChildIds(parentId: TreeListItemId | null): readonly TreeListItemId[] | undefined {
    if (parentId === null) return [...this.model.rootIds];
    const node = this.model.nodes.get(parentId);
    return node ? [...node.childIds] : undefined;
  }

  getAllItems(): readonly DeepReadonly<TItem>[] {
    return this.snapshot(this.model.rootIds).map((entry) => entry.item as DeepReadonly<TItem>);
  }

  getParentId(itemId: TreeListItemId): TreeListItemId | null | undefined {
    return this.model.nodes.get(itemId)?.parentId;
  }

  getAncestors(itemId: TreeListItemId): readonly TreeListItemId[] {
    let node = this.requireNode(itemId);
    const ancestors: TreeListItemId[] = [];
    while (node.parentId !== null) {
      ancestors.push(node.parentId);
      node = this.requireNode(node.parentId);
    }
    return ancestors.reverse();
  }

  getDescendants(itemId: TreeListItemId): readonly DeepReadonly<TItem>[] {
    const node = this.requireNode(itemId);
    return this.snapshot(node.childIds).map((entry) => entry.item as DeepReadonly<TItem>);
  }

  getSiblings(itemId: TreeListItemId): readonly DeepReadonly<TItem>[] {
    const node = this.requireNode(itemId);
    const ids = node.parentId === null
      ? this.model.rootIds
      : this.requireNode(node.parentId).childIds;
    return this.itemsFor(ids.filter((id) => this.model.nodes.get(id) !== node));
  }

  getDepth(itemId: TreeListItemId): number {
    let node = this.requireNode(itemId);
    let depth = 0;
    while (node.parentId !== null) {
      depth++;
      node = this.requireNode(node.parentId);
    }
    return depth;
  }

  traverse(callback: TreeListTraversalCallback<TItem>): void {
    // Capture relationships and item references before invoking user code.
    const entries = this.snapshot(this.model.rootIds);
    for (const { item, depth, parentId } of entries) {
      if (callback(item as DeepReadonly<TItem>, depth, parentId) === false) break;
    }
  }
}
