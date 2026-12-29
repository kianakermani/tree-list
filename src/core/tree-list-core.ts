import type { TreeListControlledState } from '../types/expansion.js';
import type { LazyLoadingConfig } from '../types/lazy-loading.js';
import type { TreeListStateOptions } from '../types/selection.js';
import type { TreeListState } from '../types/state.js';
import type { TreeListInteractionMetadata } from '../types/interaction.js';
import type { TreeListDataOptions, TreeListItemId } from '../types/tree-data.js';
import type { DeepReadonly } from '../types/read-api.js';
import { ConfigurationError, DuplicateIdError, InvalidOperationError, InvalidParentError, ItemNotFoundError } from './errors.js';
import { TreeListExpansion } from './expansion.js';
import { LazyLoading } from './lazy-loading.js';
import { MutationJournal } from './mutation-journal.js';
import { Selection } from './selection.js';
import { buildTreeModel, readChildren, readId, type TreeModel } from './tree-model.js';

export class TreeListCore<TItem> extends TreeListExpansion<TItem> {
  private readonly journal = new MutationJournal();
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
      this.selection.validateInsertion(children);
      const next = this.selection.prepareLoadedChildren(id, children);
      return next ? () => this.runAsyncCallback(() => this.selection.applyLoadedChildren(id, next)) : undefined;
    }, this.journal, (action) => this.withNotificationScope(action), (ids) => this.startExpandedLoads(ids)) : undefined;
    this.expansionCommitted();
  }

  override getState(): TreeListState {
    // Refresh may invoke user predicates and commit reentrant mutations.
    const loadStates = this.lazy?.snapshot();
    const state = super.getState();
    return {
      ...state,
      selectedIds: this.selection.ids(),
      childrenLoadStateById: loadStates ?? state.childrenLoadStateById,
    };
  }

  private assertRevision(revision: number): void {
    if (this.journal.revision !== revision) throw new InvalidOperationError('Tree changed during validation.');
  }

  protected override prepareExpansionCommit(): () => void {
    const revision = this.journal.revision;
    const apply = this.lazy?.prepareRefresh() ?? (() => {});
    this.assertRevision(revision);
    return apply;
  }

  protected override expansionCommitted(): void {
    this.journal.record({});
    this.startExpandedLoads();
  }

  private startExpandedLoads(ids?: Iterable<TreeListItemId>): void {
    if (!this.lazy) return;
    const expanded = new Set(this.getExpandedIds());
    for (const id of ids ?? expanded) if (expanded.has(id)) this.lazy.start(id, false, true);
  }

  reloadChildren(id: TreeListItemId): Promise<void> {
    if (!this.expansionModel.nodes.has(id)) {
      return Promise.reject(new ItemNotFoundError(`Item not found: ${id}.`));
    }
    if (!this.lazy) return Promise.reject(new InvalidOperationError('Lazy loading is not configured.'));
    return this.lazy.reload(id);
  }

  addItem(item: TItem, parentId?: TreeListItemId | null, index?: number): DeepReadonly<TItem> {
    const revision = this.journal.revision;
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
    const refresh = this.lazy?.prepareRefresh(staged, parentKey ?? undefined);
    this.assertRevision(revision);
    for (const [id, node] of staged.nodes) this.expansionModel.nodes.set(id, node);
    siblings.splice(position, 0, ...staged.rootIds);
    if (parent) parent.childrenInitialized = true;
    refresh?.();
    const callback = next && parentKey !== null ? this.selection.commitLoadedChildren(parentKey, next) : undefined;
    this.journal.record({ added: [...staged.nodes.keys()], parents: [parentKey] });
    this.expansionCommitted();
    this.publish(callback);
    return item as DeepReadonly<TItem>;
  }

  updateItem(id: TreeListItemId, updates: Partial<TItem>): DeepReadonly<TItem> {
    const revision = this.journal.revision;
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
    const replacement = { ...node, item: candidate };
    const refresh = this.lazy?.prepareRefresh({ nodes: new Map([[id, replacement]]), rootIds: [] });
    this.assertRevision(revision);
    this.expansionModel.nodes.set(id, replacement);
    refresh?.();
    this.journal.record({ updated: [id] });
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
    this.journal.record({ removed: [...removed], parents: [node.parentId] });
    this.publish();
    return items;
  }

  getInteractionMetadata(): TreeListInteractionMetadata {
    return this.selection.metadata();
  }

  isItemDisabled(id: TreeListItemId): boolean {
    return this.selection.isItemDisabled(id);
  }

  getSelectedItems() {
    return this.selection.items();
  }

  private changeSelection(id: TreeListItemId, select: boolean): void {
    const revision = this.journal.revision;
    const proposal = this.selection.propose(id, select, () => this.assertRevision(revision));
    this.assertRevision(revision);
    if (!proposal) return;
    if (this.selection.controlled) {
      this.withNotificationScope(() => this.invokeChange(() => this.selection.emit(proposal.event)));
    } else {
      this.selection.commit(proposal.ids);
      this.journal.record({});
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
    const revision = this.journal.revision;
    // Validate both fields before committing either one.
    const expanded = this.prepareExpansionUpdate(state);
    const selected = 'selectedIds' in state
      ? this.selection.prepareControlled(state.selectedIds!)
      : undefined;
    const refresh = expanded && this.hasExpansionChange(expanded) ? this.prepareExpansionCommit() : undefined;
    this.assertRevision(revision);
    const expansionChanged = expanded ? this.commitExpansionUpdate(expanded) : false;
    const selectionChanged = selected ? this.selection.commit(selected) : false;
    if (selectionChanged) this.journal.record({});
    if (expansionChanged) {
      refresh?.();
      this.expansionCommitted();
    }
    if (expansionChanged || selectionChanged) this.publish();
  }
}
