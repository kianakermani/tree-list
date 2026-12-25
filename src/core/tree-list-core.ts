import type { TreeListControlledState } from '../types/expansion.js';
import type { LazyLoadingConfig } from '../types/lazy-loading.js';
import type { TreeListStateOptions } from '../types/selection.js';
import type { TreeListState } from '../types/state.js';
import type { TreeListDataOptions, TreeListItemId } from '../types/tree-data.js';
import { ConfigurationError, InvalidOperationError, ItemNotFoundError } from './errors.js';
import { TreeListExpansion } from './expansion.js';
import { LazyLoading } from './lazy-loading.js';
import { Selection } from './selection.js';
import type { TreeModel } from './tree-model.js';

export class TreeListCore<TItem> extends TreeListExpansion<TItem> {
  private readonly selection: Selection<TItem>;
  private readonly lazy: LazyLoading<TItem> | undefined;

  constructor(
    model: TreeModel<TItem>,
    options: TreeListStateOptions<TItem> & LazyLoadingConfig<TItem>,
    data?: TreeListDataOptions<TItem>,
  ) {
    super(model, options, options.onAsyncSubscriberError);
    this.selection = new Selection(model, this.initialIds, options);
    this.lazy = data ? new LazyLoading(model, data, options, () => this.publishAsync(), (id, children, removed, previous) => {
      if (previous) {
        const apply = this.selection.prepareReload(id, children, removed, previous);
        return () => {
          this.pruneExpanded(removed);
          this.runAsyncCallback(apply);
        };
      }
      const next = this.selection.prepareLoadedChildren(id, children);
      return next ? () => this.runAsyncCallback(() => this.selection.applyLoadedChildren(id, next)) : undefined;
    }) : undefined;
    this.expansionCommitted();
  }

  override getState(): TreeListState {
    const state = super.getState();
    return {
      ...state,
      selectedIds: this.selection.ids(),
      childrenLoadStateById: this.lazy?.snapshot() ?? state.childrenLoadStateById,
    };
  }

  protected override expansionCommitted(): void {
    if (!this.lazy) return;
    for (const id of this.getExpandedIds()) this.lazy.start(id);
  }

  reloadChildren(id: TreeListItemId): Promise<void> {
    if (!this.expansionModel.nodes.has(id)) {
      return Promise.reject(new ItemNotFoundError(`Item not found: ${id}.`));
    }
    if (!this.lazy) return Promise.reject(new InvalidOperationError('Lazy loading is not configured.'));
    return this.lazy.reload(id);
  }

  getSelectedItems() {
    return this.selection.items();
  }

  private changeSelection(id: TreeListItemId, select: boolean): void {
    const proposal = this.selection.propose(id, select);
    if (!proposal) return;
    if (this.selection.controlled) {
      this.selection.emit(proposal.event);
    } else {
      this.selection.commit(proposal.ids);
      this.publish(() => this.selection.emit(proposal.event));
    }
  }

  selectItem(id: TreeListItemId): void {
    this.changeSelection(id, true);
  }

  deselectItem(id: TreeListItemId): void {
    this.changeSelection(id, false);
  }

  override setControlledState(state: TreeListControlledState): void {
    if (!state || typeof state !== 'object') {
      throw new ConfigurationError('Controlled state must be an object.');
    }
    // Validate both fields before committing either one.
    const expanded = this.prepareExpansionUpdate(state);
    const selected = 'selectedIds' in state
      ? this.selection.prepareControlled(state.selectedIds!)
      : undefined;
    const expansionChanged = expanded ? this.commitExpansionUpdate(expanded) : false;
    const selectionChanged = selected ? this.selection.commit(selected) : false;
    if (expansionChanged) this.expansionCommitted();
    if (expansionChanged || selectionChanged) this.publish();
  }
}
