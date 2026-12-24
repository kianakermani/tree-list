import type { TreeListControlledState } from '../types/expansion.js';
import type { TreeListStateOptions } from '../types/selection.js';
import type { TreeListState } from '../types/state.js';
import type { TreeListItemId } from '../types/tree-data.js';
import { ConfigurationError } from './errors.js';
import { TreeListExpansion } from './expansion.js';
import { Selection } from './selection.js';
import type { TreeModel } from './tree-model.js';

export class TreeListCore<TItem> extends TreeListExpansion<TItem> {
  private readonly selection: Selection<TItem>;

  constructor(model: TreeModel<TItem>, options: TreeListStateOptions<TItem>) {
    super(model, options, options.onAsyncSubscriberError);
    this.selection = new Selection(model, this.initialIds, options);
  }

  override getState(): TreeListState {
    return { ...super.getState(), selectedIds: this.selection.ids() };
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
    if (expansionChanged || selectionChanged) this.publish();
  }
}
