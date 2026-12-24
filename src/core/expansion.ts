import type {
  TreeListControlledState,
  TreeListExpansionOptions,
} from '../types/expansion.js';
import type { DeepReadonly } from '../types/read-api.js';
import type { TreeListState, TreeListChildrenLoadState } from '../types/state.js';
import type { TreeListItemId } from '../types/tree-data.js';
import {
  ConfigurationError,
  InvalidOperationError,
  ItemNotFoundError,
} from './errors.js';
import { TreeListReader } from './read-api.js';
import { Subscriptions } from './subscriptions.js';
import type { TreeModel } from './tree-model.js';

/** Expansion state and operations over the same model used by the readers. */
export class TreeListExpansion<TItem> extends TreeListReader<TItem> {
  private readonly controlled: boolean;
  private readonly initialIds: Set<TreeListItemId>;
  private expanded: Set<TreeListItemId>;
  private readonly subscriptions = new Subscriptions();
  private readonly onChange: TreeListExpansionOptions<TItem>['onExpandedIdsChange'];

  constructor(
    private readonly expansionModel: TreeModel<TItem>,
    options: TreeListExpansionOptions<TItem> = {},
  ) {
    super(expansionModel);
    if (options.expandedIds !== undefined && options.defaultExpandedIds !== undefined) {
      throw new ConfigurationError('expandedIds and defaultExpandedIds cannot be combined.');
    }
    this.controlled = options.expandedIds !== undefined;
    this.initialIds = new Set(expansionModel.nodes.keys());
    this.onChange = options.onExpandedIdsChange;
    if (this.onChange !== undefined && typeof this.onChange !== 'function') {
      throw new ConfigurationError('onExpandedIdsChange must be a function.');
    }
    const initial = options.expandedIds !== undefined
      ? options.expandedIds
      : options.defaultExpandedIds !== undefined ? options.defaultExpandedIds : [];
    this.expanded = this.validateIds(initial, true);
  }

  private validateIds(ids: readonly TreeListItemId[], initial: boolean): Set<TreeListItemId> {
    if (!Array.isArray(ids)) {
      throw new ConfigurationError('Expanded IDs must be an array.');
    }
    for (const id of ids) {
      if (!this.expansionModel.nodes.has(id) && (initial || !this.initialIds.has(id))) {
        throw new ConfigurationError(`Unknown expanded ID: ${id}.`);
      }
    }
    return new Set(ids);
  }

  private orderedIds(ids: ReadonlySet<TreeListItemId>): TreeListItemId[] {
    const ordered: TreeListItemId[] = [];
    const stack = [...this.expansionModel.rootIds].reverse();
    while (stack.length > 0) {
      const id = stack.pop()!;
      const node = this.expansionModel.nodes.get(id)!;
      if (ids.has(id)) ordered.push(id);
      for (let index = node.childIds.length - 1; index >= 0; index--) {
        stack.push(node.childIds[index]!);
      }
    }
    // Controlled IDs for removed initial items retain their input order.
    for (const id of ids) {
      if (!this.expansionModel.nodes.has(id)) ordered.push(id);
    }
    return ordered;
  }

  /** Returns a copy for inclusion in the eventual state snapshot. */
  getExpandedIds(): readonly TreeListItemId[] {
    return this.orderedIds(this.expanded);
  }

  getState(): TreeListState {
    return {
      rootIds: [...this.expansionModel.rootIds],
      expandedIds: this.getExpandedIds(),
      selectedIds: [],
      childrenLoadStateById: new Map<TreeListItemId, TreeListChildrenLoadState>(),
    };
  }

  subscribe(listener: () => void): () => void {
    return this.subscriptions.subscribe(listener);
  }

  private change(itemId: TreeListItemId, expanded: boolean): void {
    const node = this.expansionModel.nodes.get(itemId);
    if (!node) throw new ItemNotFoundError(`Item not found: ${itemId}.`);
    if (this.expanded.has(itemId) === expanded) return;

    const next = new Set(this.expanded);
    if (expanded) next.add(itemId);
    else next.delete(itemId);
    const event = {
      expandedIds: this.orderedIds(next),
      itemId,
      item: node.item as DeepReadonly<TItem>,
      expanded,
    };

    if (!this.controlled) this.expanded = next;
    const callbackErrors: unknown[] = [];
    try {
      this.onChange?.(event);
    } catch (error) {
      callbackErrors.push(error);
    }

    const subscriberErrors = this.controlled ? [] : this.subscriptions.notify();
    if (subscriberErrors.length > 0) {
      throw new AggregateError([...callbackErrors, ...subscriberErrors], 'Expansion notification failed.');
    }
    if (callbackErrors.length > 0) throw callbackErrors[0];
  }

  expandItem(itemId: TreeListItemId): void {
    this.change(itemId, true);
  }

  collapseItem(itemId: TreeListItemId): void {
    this.change(itemId, false);
  }

  setControlledState(state: TreeListControlledState): void {
    if (!state || typeof state !== 'object') {
      throw new ConfigurationError('Controlled state must be an object.');
    }
    if ('selectedIds' in state) {
      throw new InvalidOperationError('Selection is not controlled by this expansion state.');
    }
    if (!('expandedIds' in state)) return;
    if (!this.controlled) {
      throw new InvalidOperationError('Expansion is uncontrolled.');
    }
    const next = this.validateIds(state.expandedIds!, false);
    const previousIds = this.orderedIds(this.expanded);
    const nextIds = this.orderedIds(next);
    const unchanged = previousIds.length === nextIds.length &&
      previousIds.every((id, index) => id === nextIds[index] || Object.is(id, nextIds[index]));
    this.expanded = next;
    if (unchanged) return;
    const errors = this.subscriptions.notify();
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Expansion notification failed.');
    }
  }
}
