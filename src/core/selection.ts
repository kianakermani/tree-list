import type { TreeListInteractionMetadata, TreeListSelectionMode } from '../types/interaction.js';
import type { DeepReadonly } from '../types/read-api.js';
import type { TreeListSelectionChange, TreeListStateOptions } from '../types/selection.js';
import type { TreeListItemId } from '../types/tree-data.js';
import { ConfigurationError, InvalidOperationError, ItemNotFoundError } from './errors.js';
import { orderTreeIds, type TreeModel } from './tree-model.js';

type SelectionMode = 'none' | 'independent' | 'cascade' | 'tree' | 'siblings';

function selectionMode(value: unknown): SelectionMode {
  if (value === undefined) return 'independent';
  if (value === false || value === null || value === '') return 'none';
  if (typeof value !== 'object' || value === null) {
    throw new ConfigurationError('Invalid selection option.');
  }
  const option = value as { type?: unknown; mode?: unknown; scope?: unknown };
  if (option.type === 'checkbox') {
    if (option.mode === undefined || option.mode === 'independent') return 'independent';
    if (option.mode === 'cascade') return 'cascade';
  }
  if (option.type === 'radio') {
    if (option.scope === undefined || option.scope === 'tree') return 'tree';
    if (option.scope === 'siblings') return 'siblings';
  }
  throw new ConfigurationError('Invalid selection option.');
}

type SelectionProposal<TItem> = {
  ids: Set<TreeListItemId>;
  event: TreeListSelectionChange<TItem>;
};

/** Selection rules and state, shared by controlled and uncontrolled operations. */
export class Selection<TItem> {
  readonly controlled: boolean;
  private readonly mode: SelectionMode;
  private readonly disabledPredicate: (item: TItem) => boolean;
  private readonly evaluatingDisabled = new Set<TItem>();
  private readonly onChange: TreeListStateOptions<TItem>['onSelectedIdsChange'];
  private selected: Set<TreeListItemId>;

  constructor(
    private readonly model: TreeModel<TItem>,
    private readonly initialIds: ReadonlySet<TreeListItemId>,
    options: TreeListStateOptions<TItem>,
  ) {
    this.mode = selectionMode(options.selection);
    this.controlled = options.selectedIds !== undefined;
    if (this.controlled && options.defaultSelectedIds !== undefined) {
      throw new ConfigurationError('selectedIds and defaultSelectedIds cannot be combined.');
    }
    if (this.mode === 'none' && (this.controlled || options.defaultSelectedIds !== undefined)) {
      throw new ConfigurationError('Selection IDs cannot be provided when selection is disabled.');
    }
    if (options.isItemDisabled !== undefined && typeof options.isItemDisabled !== 'function') {
      throw new ConfigurationError('isItemDisabled must be a function.');
    }
    if (options.onSelectedIdsChange !== undefined && typeof options.onSelectedIdsChange !== 'function') {
      throw new ConfigurationError('onSelectedIdsChange must be a function.');
    }
    this.disabledPredicate = options.isItemDisabled ?? (() => false);
    this.onChange = options.onSelectedIdsChange;
    const initial = options.selectedIds !== undefined
      ? options.selectedIds
      : options.defaultSelectedIds !== undefined ? options.defaultSelectedIds : [];
    this.selected = this.validateIds(initial, true);
    if (!this.controlled && this.mode === 'cascade') {
      const expanded = new Set<TreeListItemId>();
      for (const id of this.selected) this.visitCascade(id, (child) => expanded.add(child));
      this.selected = expanded;
    }
  }

  /** Returns a detached, normalized view of the effective selection configuration. */
  metadata(): TreeListInteractionMetadata {
    let selection: TreeListSelectionMode;
    switch (this.mode) {
      case 'none': selection = { type: 'none' }; break;
      case 'independent':
      case 'cascade': selection = { type: 'checkbox', mode: this.mode }; break;
      case 'tree':
      case 'siblings': selection = { type: 'radio', scope: this.mode }; break;
    }
    return Object.freeze({ selection: Object.freeze(selection) });
  }

  private isDisabled(item: TItem): boolean {
    if (this.evaluatingDisabled.has(item) || this.evaluatingDisabled.size >= 32) {
      throw new InvalidOperationError('Recursive isItemDisabled evaluation.');
    }
    this.evaluatingDisabled.add(item);
    try { return this.disabledPredicate(item); }
    finally { this.evaluatingDisabled.delete(item); }
  }

  isItemDisabled(id: TreeListItemId): boolean {
    const node = this.model.nodes.get(id);
    if (!node) throw new ItemNotFoundError(`Item not found: ${id}.`);
    return this.isDisabled(node.item);
  }

  private validateIds(ids: readonly TreeListItemId[], initial: boolean): Set<TreeListItemId> {
    if (!Array.isArray(ids)) throw new ConfigurationError('Selected IDs must be an array.');
    for (const id of ids) {
      if (!this.model.nodes.has(id) && (initial || (!this.initialIds.has(id) && !this.selected.has(id)))) {
        throw new ConfigurationError(`Unknown selected ID: ${id}.`);
      }
    }
    const result = new Set(ids);
    if (this.mode === 'tree' && result.size > 1) {
      throw new ConfigurationError('Radio state accepts at most one supplied selected ID.');
    }
    if (this.mode === 'siblings') {
      const parents = new Set<TreeListItemId | null>();
      for (const id of result) {
        const node = this.model.nodes.get(id);
        // Stale IDs have no current sibling group.
        if (!node) continue;
        if (parents.has(node.parentId)) {
          throw new ConfigurationError('Radio state accepts at most one selected ID per sibling group.');
        }
        parents.add(node.parentId);
      }
    }
    return result;
  }

  private visitCascade(
    id: TreeListItemId,
    visit: (id: TreeListItemId) => void,
    assertCurrent?: () => void,
  ): void {
    const stack = [id];
    while (stack.length > 0) {
      const current = stack.pop()!;
      const node = this.model.nodes.get(current)!;
      const disabled = this.isDisabled(node.item);
      // The predicate may have committed a nested operation. Check before
      // reading the node or following any IDs from this traversal.
      assertCurrent?.();
      if (disabled) continue;
      visit(current);
      for (let index = node.childIds.length - 1; index >= 0; index--) {
        stack.push(node.childIds[index]!);
      }
    }
  }

  ids(): readonly TreeListItemId[] {
    return orderTreeIds(this.model, this.selected);
  }

  items(): readonly DeepReadonly<TItem>[] {
    const items: DeepReadonly<TItem>[] = [];
    for (const id of this.ids()) {
      const node = this.model.nodes.get(id);
      if (node) items.push(node.item as DeepReadonly<TItem>);
    }
    return items;
  }

  propose(id: TreeListItemId, select: boolean, assertCurrent: () => void): SelectionProposal<TItem> | undefined {
    const node = this.model.nodes.get(id);
    if (!node) throw new ItemNotFoundError(`Item not found: ${id}.`);
    if (this.mode === 'none') return undefined;
    const radio = this.mode === 'tree' || this.mode === 'siblings';
    const radioDeselect = radio && !select && this.selected.has(id);
    if (this.mode !== 'cascade' && !radioDeselect && this.isDisabled(node.item)) return undefined;

    const next = new Set(this.selected);
    const apply = (target: TreeListItemId) => {
      if (select) next.add(target);
      else next.delete(target);
    };
    if (this.mode === 'cascade') {
      this.visitCascade(id, apply, assertCurrent);
    } else if (radio && select) {
      if (next.has(id)) return undefined;
      for (const previous of next) {
        const previousNode = this.model.nodes.get(previous);
        const sameParent = previousNode &&
          (previousNode.parentId === node.parentId || Object.is(previousNode.parentId, node.parentId));
        if (this.mode === 'tree' || !previousNode || sameParent) next.delete(previous);
      }
      next.add(id);
    } else {
      apply(id);
    }
    const added = new Set([...next].filter((value) => !this.selected.has(value)));
    const removed = new Set([...this.selected].filter((value) => !next.has(value)));
    if (added.size === 0 && removed.size === 0) return undefined;
    return {
      ids: next,
      event: {
        selectedIds: orderTreeIds(this.model, next),
        addedIds: orderTreeIds(this.model, added),
        removedIds: orderTreeIds(this.model, removed),
        itemId: id,
        item: node.item as DeepReadonly<TItem>,
      },
    };
  }

  emit(event: TreeListSelectionChange<TItem>): unknown {
    return this.onChange?.(event);
  }

  prune(removed: ReadonlySet<TreeListItemId>): void {
    if (!this.controlled) for (const id of removed) this.selected.delete(id);
  }

  validateInsertion(children: TreeModel<TItem>): void {
    if (this.mode !== 'siblings') return;
    const parents = new Set<TreeListItemId | null>();
    for (const id of this.selected) {
      const node = children.nodes.get(id) ?? this.model.nodes.get(id);
      if (!node) continue;
      if (parents.has(node.parentId)) {
        throw new ConfigurationError('Insertion would place multiple selected items in one sibling group.');
      }
      parents.add(node.parentId);
    }
  }

  /** Prepare selection reconciliation before replacing a cached subtree. */
  prepareReload(
    parentId: TreeListItemId,
    children: TreeModel<TItem>,
    removed: ReadonlySet<TreeListItemId>,
    previous: ReadonlySet<TreeListItemId>,
  ): () => unknown {
    const next = new Set(this.selected);
    const removedSelection = new Set(this.ids().filter((id) => !this.controlled && removed.has(id)));
    if (!this.controlled) for (const id of removed) next.delete(id);
    if (this.mode === 'siblings') {
      const parents = new Set<TreeListItemId | null>();
      for (const id of next) {
        const node = children.nodes.get(id) ?? (previous.has(id) ? undefined : this.model.nodes.get(id));
        if (!node) continue;
        if (parents.has(node.parentId)) {
          throw new ConfigurationError('Reload would place multiple selected items in one sibling group.');
        }
        parents.add(node.parentId);
      }
    }
    const added = new Set<TreeListItemId>();
    const parent = this.model.nodes.get(parentId)!;
    if (this.mode === 'cascade') {
      const inherit = this.selected.has(parentId) && !this.isDisabled(parent.item);
      const stack = children.rootIds.map((id) => ({ id, inherit }));
      while (stack.length) {
        const entry = stack.pop()!;
        const node = children.nodes.get(entry.id)!;
        if (this.isDisabled(node.item)) continue;
        if (entry.inherit && !previous.has(entry.id) && !next.has(entry.id)) {
          next.add(entry.id);
          added.add(entry.id);
        }
        const inherit = entry.inherit || next.has(entry.id);
        for (const id of node.childIds) stack.push({ id, inherit });
      }
    }
    return () => {
      if (!this.controlled) this.selected = next;
      if (added.size === 0) return;
      return this.onChange?.({
        selectedIds: orderTreeIds(this.model, next),
        addedIds: orderTreeIds(this.model, added),
        removedIds: [...removedSelection],
        itemId: parentId,
        item: parent.item as DeepReadonly<TItem>,
      });
    };
  }

  /** Prepare cascade inheritance before the loaded subtree is committed. */
  prepareLoadedChildren(parentId: TreeListItemId, children: TreeModel<TItem>): Set<TreeListItemId> | undefined {
    if (this.mode !== 'cascade' || !this.selected.has(parentId)) return undefined;
    const parent = this.model.nodes.get(parentId);
    if (!parent || this.isDisabled(parent.item)) return undefined;
    const next = new Set(this.selected);
    const stack = [...children.rootIds];
    while (stack.length > 0) {
      const id = stack.pop()!;
      const node = children.nodes.get(id)!;
      if (this.isDisabled(node.item)) continue;
      next.add(id);
      for (const child of node.childIds) stack.push(child);
    }
    return next.size === this.selected.size ? undefined : next;
  }

  commitLoadedChildren(parentId: TreeListItemId, ids: Set<TreeListItemId>): () => unknown {
    const added = new Set([...ids].filter((id) => !this.selected.has(id)));
    const parent = this.model.nodes.get(parentId)!;
    const event: TreeListSelectionChange<TItem> = {
      selectedIds: orderTreeIds(this.model, ids),
      addedIds: orderTreeIds(this.model, added),
      removedIds: [],
      itemId: parentId,
      item: parent.item as DeepReadonly<TItem>,
    };
    if (!this.controlled) this.selected = ids;
    return () => this.onChange?.(event);
  }

  applyLoadedChildren(parentId: TreeListItemId, ids: Set<TreeListItemId>): unknown {
    return this.commitLoadedChildren(parentId, ids)();
  }

  commit(ids: Set<TreeListItemId>): boolean {
    const before = this.ids();
    const after = orderTreeIds(this.model, ids);
    const changed = before.length !== after.length ||
      before.some((id, index) => id !== after[index] && !Object.is(id, after[index]));
    this.selected = ids;
    return changed;
  }

  prepareControlled(ids: readonly TreeListItemId[]): Set<TreeListItemId> {
    if (!this.controlled) throw new InvalidOperationError('Selection is uncontrolled.');
    return this.validateIds(ids, false);
  }
}
