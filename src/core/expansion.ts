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
import { orderTreeIds, type TreeModel } from './tree-model.js';

/** Expansion state and operations over the same model used by the readers. */
export class TreeListExpansion<TItem> extends TreeListReader<TItem> {
  private readonly controlled: boolean;
  protected readonly initialIds: Set<TreeListItemId>;
  private expanded: Set<TreeListItemId>;
  private readonly subscriptions: Subscriptions;
  private readonly onChange: TreeListExpansionOptions<TItem>['onExpandedIdsChange'];

  constructor(
    protected readonly expansionModel: TreeModel<TItem>,
    options: TreeListExpansionOptions<TItem> = {},
    onAsyncSubscriberError?: (error: AggregateError) => void,
  ) {
    super(expansionModel);
    this.subscriptions = new Subscriptions(onAsyncSubscriberError);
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
      if (!this.expansionModel.nodes.has(id) && (initial || (!this.initialIds.has(id) && !this.expanded.has(id)))) {
        throw new ConfigurationError(`Unknown expanded ID: ${id}.`);
      }
    }
    return new Set(ids);
  }

  private orderedIds(ids: ReadonlySet<TreeListItemId>): TreeListItemId[] {
    return orderTreeIds(this.expansionModel, ids);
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

  protected withNotificationScope<T>(action: () => T): T {
    return this.subscriptions.withScope(action);
  }

  protected invokeChange(callback: () => unknown): void {
    this.subscriptions.observeResult(callback());
  }

  protected publish(callback?: () => unknown): void {
    this.withNotificationScope(() => {
      const errors: unknown[] = [];
      if (callback) {
        try { this.invokeChange(callback); } catch (error) { errors.push(error); }
      }
      const subscriberErrors = this.subscriptions.notify();
      if (subscriberErrors.length > 0) {
        throw new AggregateError([...errors, ...subscriberErrors], 'State notification failed.');
      }
      if (errors.length > 0) throw errors[0];
    });
  }

  protected pruneExpanded(removed: ReadonlySet<TreeListItemId>): void {
    if (!this.controlled) for (const id of removed) this.expanded.delete(id);
  }

  protected runAsyncCallback(callback: () => unknown): void {
    this.subscriptions.runAsyncCallback(callback);
  }

  /** For notifications following an asynchronous operation's commit. */
  protected publishAsync(): void {
    this.subscriptions.notifyAsync();
  }

  /** Prepare potentially throwing work before committing expansion state. */
  protected prepareExpansionCommit(): () => void { return () => {}; }

  /** Called after an effective expansion commit and before notifications. */
  protected expansionCommitted(): void {}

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

    if (this.controlled) {
      this.withNotificationScope(() => this.invokeChange(() => this.onChange?.(event)));
    } else {
      const apply = this.prepareExpansionCommit();
      this.expanded = next;
      apply();
      this.expansionCommitted();
      this.publish(() => this.onChange?.(event));
    }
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
    const next = this.prepareExpansionUpdate(state);
    if (next && this.hasExpansionChange(next)) {
      const apply = this.prepareExpansionCommit();
      this.commitExpansionUpdate(next);
      apply();
      this.expansionCommitted();
      this.publish();
    }
  }

  protected prepareExpansionUpdate(state: TreeListControlledState): Set<TreeListItemId> | undefined {
    if (!('expandedIds' in state)) return undefined;
    if (!this.controlled) {
      throw new InvalidOperationError('Expansion is uncontrolled.');
    }
    return this.validateIds(state.expandedIds!, false);
  }

  protected hasExpansionChange(next: Set<TreeListItemId>): boolean {
    const previousIds = this.orderedIds(this.expanded);
    const nextIds = this.orderedIds(next);
    return previousIds.length !== nextIds.length ||
      previousIds.some((id, index) => id !== nextIds[index] && !Object.is(id, nextIds[index]));
  }

  protected commitExpansionUpdate(next: Set<TreeListItemId>): boolean {
    const changed = this.hasExpansionChange(next);
    this.expanded = next;
    return changed;
  }
}
