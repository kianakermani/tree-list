import type { TreeListControlledState } from '../types/expansion.js';
import type { LazyLoadingConfig } from '../types/lazy-loading.js';
import type { TreeListStateOptions } from '../types/selection.js';
import type { TreeListState } from '../types/state.js';
import type { TreeListDataOptions, TreeListItemId } from '../types/tree-data.js';
import type { DeepReadonly } from '../types/read-api.js';
import { ConfigurationError, DuplicateIdError, InvalidOperationError, InvalidParentError, ItemNotFoundError } from './errors.js';
import { TreeListExpansion } from './expansion.js';
import { LazyLoading } from './lazy-loading.js';
import { Selection } from './selection.js';
import { buildTreeModel, readChildren, readId, type TreeModel } from './tree-model.js';

export class TreeListCore<TItem> extends TreeListExpansion<TItem> {
  private readonly selection: Selection<TItem>;
  private readonly lazy: LazyLoading<TItem> | undefined;

  constructor(
    model: TreeModel<TItem>,
    options: TreeListStateOptions<TItem> & LazyLoadingConfig<TItem>,
    private readonly data?: TreeListDataOptions<TItem>,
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

  addItem(item: TItem, parentId?: TreeListItemId | null, index?: number): DeepReadonly<TItem> {
    const data = this.data;
    if (!data) throw new InvalidOperationError('Tree data configuration is unavailable.');
    const parentKey = parentId == null ||
      (data.getParentId !== undefined && (parentId === (data.rootId ?? -1) || Object.is(parentId, data.rootId ?? -1)))
      ? null : parentId;
    const parent = parentKey === null ? undefined : this.expansionModel.nodes.get(parentKey);
    if (parentKey !== null && !parent) throw new InvalidParentError(`Parent not found: ${parentKey}.`);
    const siblings = parent?.childIds ?? this.expansionModel.rootIds;
    const position = index === undefined ? siblings.length : index;
    if (!Number.isInteger(position) || position < 0 || position > siblings.length) {
      throw new InvalidOperationError('Index is outside the insertion range.');
    }
    if (parentKey !== null) this.lazy?.assertCanInsert(parentKey);

    const staged = data.getParentId !== undefined
      ? buildTreeModel<TItem>({
          items: [item], getItemId: data.getItemId, getParentId: () => null,
          ...(data.rootId === undefined ? {} : { rootId: data.rootId }),
        })
      : buildTreeModel<TItem>({
          items: [item], getItemId: data.getItemId,
          ...(data.getChildren === undefined ? {} : { getChildren: data.getChildren }),
        } as TreeListDataOptions<TItem>);
    for (const id of staged.nodes.keys()) {
      if (this.expansionModel.nodes.has(id)) throw new DuplicateIdError(`Duplicate item ID: ${id}.`);
    }
    for (const id of staged.rootIds) {
      staged.nodes.set(id, { ...staged.nodes.get(id)!, parentId: parentKey });
    }
    this.selection.validateInsertion(staged);
    const next = parentKey === null ? undefined : this.selection.prepareLoadedChildren(parentKey, staged);
    for (const [id, node] of staged.nodes) this.expansionModel.nodes.set(id, node);
    siblings.splice(position, 0, ...staged.rootIds);
    if (parent) parent.childrenInitialized = true;
    const callback = next && parentKey !== null ? this.selection.commitLoadedChildren(parentKey, next) : undefined;
    this.expansionCommitted();
    this.publish(callback);
    return item as DeepReadonly<TItem>;
  }

  updateItem(id: TreeListItemId, updates: Partial<TItem>): DeepReadonly<TItem> {
    const node = this.expansionModel.nodes.get(id);
    if (!node) throw new ItemNotFoundError(`Item not found: ${id}.`);
    const data = this.data!;
    if (node.item === null || typeof node.item !== 'object' || updates === null || typeof updates !== 'object') {
      throw new InvalidOperationError('Updates require an object payload.');
    }
    const candidate = { ...node.item, ...updates } as TItem;
    const candidateId = readId(candidate, data.getItemId);
    if (candidateId !== id && !Object.is(candidateId, id)) {
      throw new InvalidOperationError('An update cannot change the item ID.');
    }
    if (data.getParentId === undefined) {
      const childIds = (value: TItem) =>
        (readChildren(value, data.getChildren) ?? []).map((child) => readId(child, data.getItemId));
      const before = childIds(node.item);
      const after = childIds(candidate);
      const equal = (a: readonly TreeListItemId[], b: readonly TreeListItemId[]) =>
        a.length === b.length && a.every((value, i) => value === b[i] || Object.is(value, b[i]));
      if (!equal(before, after) && !equal(after, node.childIds)) {
        throw new InvalidOperationError('An update cannot change child relationships.');
      }
    }
    const keys = Reflect.ownKeys(candidate as object);
    if (keys.length === Reflect.ownKeys(node.item as object).length &&
        keys.every((key) => Object.is(Reflect.get(candidate as object, key), Reflect.get(node.item as object, key)))) {
      return node.item as DeepReadonly<TItem>;
    }
    this.expansionModel.nodes.set(id, { ...node, item: candidate });
    this.publish();
    return candidate as DeepReadonly<TItem>;
  }

  removeItem(id: TreeListItemId): readonly DeepReadonly<TItem>[] {
    const node = this.expansionModel.nodes.get(id);
    if (!node) throw new ItemNotFoundError(`Item not found: ${id}.`);
    const removed = new Set<TreeListItemId>();
    const items: DeepReadonly<TItem>[] = [];
    const stack = [id];
    while (stack.length) {
      const current = stack.pop()!;
      const entry = this.expansionModel.nodes.get(current)!;
      removed.add(current);
      items.push(entry.item as DeepReadonly<TItem>);
      for (let i = entry.childIds.length - 1; i >= 0; i--) stack.push(entry.childIds[i]!);
    }
    const siblings = node.parentId === null ? this.expansionModel.rootIds
      : this.expansionModel.nodes.get(node.parentId)!.childIds;
    const index = siblings.findIndex((value) => value === id || Object.is(value, id));
    siblings.splice(index, 1);
    for (const current of removed) this.expansionModel.nodes.delete(current);
    this.selection.prune(removed);
    this.pruneExpanded(removed);
    this.lazy?.forget(removed);
    this.publish();
    return items;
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
