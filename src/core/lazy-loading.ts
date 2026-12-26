import type { LazyLoadingConfig, LazyLoadingOptions } from '../types/lazy-loading.js';
import type { DeepReadonly } from '../types/read-api.js';
import type { TreeListChildrenLoadState } from '../types/state.js';
import type { TreeListDataOptions, TreeListItemId } from '../types/tree-data.js';
import { CircularReferenceError, ConfigurationError, DuplicateIdError, InvalidOperationError, ItemNotFoundError } from './errors.js';
import { buildTreeModel, hasNodeIdentity, type TreeModel } from './tree-model.js';
import { MutationJournal } from './mutation-journal.js';
import { reconcileReload } from './reload-reconciliation.js';

type LoadEntry = { identity: symbol; state: TreeListChildrenLoadState };

function callSafely(callback: (() => void) | undefined): void {
  try {
    const result: unknown = callback?.();
    if (result !== undefined) void Promise.resolve(result).catch(() => {});
  } catch { /* Lifecycle callbacks do not change the load result. */ }
}

/** Coordinates loading over the internal model. No UI or cancellation dependencies. */
export class LazyLoading<TItem> {
  private readonly config: LazyLoadingOptions<TItem> | undefined;
  private readonly states = new Map<TreeListItemId, LoadEntry>();
  private readonly pending = new Map<symbol, Promise<void>>();
  private refreshing = false;
  private predicateDepth = 0;

  constructor(
    private readonly model: TreeModel<TItem>,
    private readonly data: TreeListDataOptions<TItem>,
    options: LazyLoadingConfig<TItem>,
    private readonly notifyAsync: () => void,
    private readonly prepareSelection?: (
      parentId: TreeListItemId, children: TreeModel<TItem>,
      removed: ReadonlySet<TreeListItemId>, previous?: ReadonlySet<TreeListItemId>,
    ) => (() => void) | undefined,
    private readonly journal = new MutationJournal(),
    private readonly dispatch: (action: () => void) => void = (action) => action(),
    private readonly onChildrenCommitted: (ids: Iterable<TreeListItemId>) => void = () => {},
  ) {
    const config = options as Partial<LazyLoadingOptions<TItem>>;
    if (config.hasChildren !== undefined || config.loadChildren !== undefined ||
        config.onChildrenLoadStart !== undefined || config.onChildrenLoadSuccess !== undefined ||
        config.onChildrenLoadError !== undefined) {
      if (typeof config.hasChildren !== 'function' || typeof config.loadChildren !== 'function' ||
          [config.onChildrenLoadStart, config.onChildrenLoadSuccess, config.onChildrenLoadError]
            .some((callback) => callback !== undefined && typeof callback !== 'function')) {
        throw new ConfigurationError('Lazy loading requires hasChildren and loadChildren functions.');
      }
      this.config = config as LazyLoadingOptions<TItem>;
      this.refresh();
    }
  }

  private hasChildren(item: TItem): boolean {
    // Permit one bounded reentrant validation, while rejecting recursive chains
    // before invoking user code again. No staged state is committed on failure.
    if (this.predicateDepth >= 2) throw new InvalidOperationError('Recursive hasChildren validation.');
    this.predicateDepth++;
    try { return this.config!.hasChildren(item); }
    finally { this.predicateDepth--; }
  }

  private computeStates(
    overrides?: TreeModel<TItem>, initializedParent?: TreeListItemId,
    removed?: ReadonlySet<TreeListItemId>, transferSettled = false,
  ): Map<TreeListItemId, LoadEntry> {
    const next = new Map(this.states);
    if (!this.config) return next;
    const nodes = new Map(this.model.nodes);
    if (removed) for (const id of removed) nodes.delete(id);
    if (overrides) for (const [id, node] of overrides.nodes) {
      const entry = next.get(id);
      if (transferSettled && entry && entry.identity !== node.identity && node.childrenInitialized &&
          (entry.state.status === 'loaded' || entry.state.status === 'error')) {
        next.set(id, { identity: node.identity, state: entry.state });
      }
      nodes.set(id, node);
    }
    for (const [id, entry] of next) {
      if (nodes.get(id)?.identity !== entry.identity) next.delete(id);
    }
    for (const node of nodes.values()) {
      const entry = next.get(node.id);
      if (entry && entry.state.status !== 'unloaded') continue;
      const initializing = initializedParent !== undefined &&
        (node.id === initializedParent || Object.is(node.id, initializedParent));
      if (!node.childrenInitialized && !initializing && this.hasChildren(node.item)) {
        if (!entry) next.set(node.id, { identity: node.identity, state: { status: 'unloaded' } });
      } else {
        next.delete(node.id);
      }
    }
    return next;
  }

  /** Evaluate user predicates before a transaction commits. */
  prepareRefresh(overrides?: TreeModel<TItem>, initializedParent?: TreeListItemId): () => void {
    const next = this.computeStates(overrides, initializedParent);
    return () => {
      this.states.clear();
      for (const [id, entry] of next) this.states.set(id, entry);
    };
  }

  private prepareReconciledRefresh(children: TreeModel<TItem>, removed: ReadonlySet<TreeListItemId>): () => void {
    const next = this.computeStates(children, undefined, removed, true);
    return () => {
      this.states.clear();
      for (const [id, entry] of next) this.states.set(id, entry);
    };
  }

  private refresh(): void {
    if (this.refreshing) throw new InvalidOperationError('Recursive load state validation.');
    this.refreshing = true;
    try {
      for (let attempt = 0; attempt < 8; attempt++) {
        const revision = this.journal.revision;
        const apply = this.prepareRefresh();
        if (revision === this.journal.revision) { apply(); return; }
      }
      throw new InvalidOperationError('Tree changed during load state validation.');
    } finally {
      this.refreshing = false;
    }
  }

  snapshot(): ReadonlyMap<TreeListItemId, TreeListChildrenLoadState> {
    this.refresh();
    return new Map([...this.states].map(([id, entry]) => [id, { ...entry.state }]));
  }

  private stage(
    items: readonly TItem[], parentId: TreeListItemId, replaceable: ReadonlySet<TreeListItemId>,
    checkExisting = true,
  ): TreeModel<TItem> {
    if (!Array.isArray(items)) throw new ConfigurationError('loadChildren must return an array.');
    const options = this.data;
    // Flat loader results are direct children regardless of their payload parent field.
    const staged = options.getParentId !== undefined
      ? buildTreeModel({
          items, getItemId: options.getItemId, getParentId: () => null,
          ...(options.rootId === undefined ? {} : { rootId: options.rootId }),
        })
      : buildTreeModel({
          items, getItemId: options.getItemId,
          ...(options.getChildren === undefined ? {} : { getChildren: options.getChildren }),
        } as TreeListDataOptions<TItem>);

    for (const id of staged.nodes.keys()) {
      if (id === parentId || Object.is(id, parentId)) {
        throw new CircularReferenceError(`Item ${id} cannot be its own descendant.`);
      }
      if (checkExisting && this.model.nodes.has(id) && !replaceable.has(id)) throw new DuplicateIdError(`Duplicate item ID: ${id}.`);
    }
    for (const id of staged.rootIds) {
      const node = staged.nodes.get(id)!;
      staged.nodes.set(id, { ...node, parentId });
    }
    return staged;
  }

  /** Remove cached state; in-flight requests are guarded by node identity. */
  forget(ids: ReadonlySet<TreeListItemId>): void {
    for (const id of ids) this.states.delete(id);
  }

  assertCanInsert(id: TreeListItemId): void {
    const node = this.model.nodes.get(id)!;
    const state = this.computeStates().get(id)?.state;
    if (state?.status === 'loading' || state?.status === 'unloaded' ||
        (state?.status === 'error' && !node.childrenInitialized)) {
      throw new InvalidOperationError('Cannot insert into an unloaded or loading parent.');
    }
  }

  /** Explicitly refresh or retry a lazy node. In-flight requests are shared. */
  reload(id: TreeListItemId): Promise<void> {
    const node = this.model.nodes.get(id);
    if (!node) return Promise.reject(new ItemNotFoundError(`Item not found: ${id}.`));
    const pending = this.pending.get(node.identity);
    if (pending) return pending;
    try {
      const revision = this.journal.revision;
      if (!this.config || !this.hasChildren(node.item)) {
        return Promise.reject(new InvalidOperationError('Lazy loading is not enabled for this item.'));
      }
      if (revision !== this.journal.revision || !hasNodeIdentity(this.model, id, node.identity)) {
        throw new InvalidOperationError('Tree changed during reload validation.');
      }
      const operation = this.start(id, true);
      if (!operation) throw new InvalidOperationError('Node changed during reload validation.');
      return operation;
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /** Returns the same promise for an in-flight node instance. */
  start(id: TreeListItemId, reload = false, prepared = false): Promise<void> | undefined {
    const node = this.model.nodes.get(id);
    if (!node || !this.config) return undefined;
    const existing = this.pending.get(node.identity);
    if (existing) return existing;
    if (!prepared) this.refresh();
    if (!hasNodeIdentity(this.model, id, node.identity)) return undefined;
    const started = this.pending.get(node.identity);
    if (started) return started;
    if (!reload && this.states.get(id)?.state.status !== 'unloaded') return undefined;

    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const operation = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    // Expansion starts loads without returning a promise to its caller.
    void operation.catch(() => {});
    this.pending.set(node.identity, operation);
    this.states.set(id, { identity: node.identity, state: { status: 'loading' } });
    const ticket = reload ? this.journal.begin() : undefined;
    this.journal.record({});
    const event = { parentId: id, item: node.item as DeepReadonly<TItem> };
    const config = this.config;
    callSafely(() => config.onChildrenLoadStart?.(event));
    let loading: Promise<readonly TItem[]>;
    try { loading = Promise.resolve(config.loadChildren(node.item)); }
    catch (error) { loading = Promise.reject(error); }

    void this.finish(id, node.identity, event, loading, config, ticket).then(resolve, reject);
    if (reload) this.dispatch(() => this.notifyAsync());
    return operation;
  }

  private async finish(
    id: TreeListItemId,
    identity: symbol,
    event: { parentId: TreeListItemId; item: DeepReadonly<TItem> },
    loading: Promise<readonly TItem[]>,
    config: LazyLoadingOptions<TItem>,
    ticket: symbol | undefined,
  ): Promise<void> {
    try {
      let staged: TreeModel<TItem>;
      let previous: Set<TreeListItemId> | undefined;
      let removed = new Set<TreeListItemId>();
      let applySelection: (() => void) | undefined;
      let refresh: (() => void) | undefined;
      try {
        const items = await loading;
        if (!hasNodeIdentity(this.model, id, identity)) return;
        // Parse the response once. A reload reconciles it against the current tree.
        const response = this.stage(items, id, new Set(), !ticket);
        let ready = false;
        for (let attempt = 0; attempt < 8; attempt++) {
          if (!hasNodeIdentity(this.model, id, identity)) return;
          const revision = this.journal.revision;
          if (ticket) {
            const plan = reconcileReload(this.model, id, response, this.journal.since(ticket));
            staged = plan.children;
            previous = plan.previous;
            removed = plan.removed;
            for (const childId of plan.explicitRetained) {
              const old = this.model.nodes.get(childId);
              if (old && staged.nodes.get(childId)?.identity === old.identity && this.pending.has(old.identity)) {
                throw new InvalidOperationError('Cannot replace children of a locally changed node with an active request.');
              }
            }
          } else {
            for (const childId of response.nodes.keys()) {
              if (this.model.nodes.has(childId)) throw new DuplicateIdError(`Duplicate item ID: ${childId}.`);
            }
            staged = response;
          }
          applySelection = this.prepareSelection?.(id, staged, removed, previous);
          refresh = this.prepareReconciledRefresh(staged, removed);
          if (!hasNodeIdentity(this.model, id, identity)) return;
          if (revision === this.journal.revision) { ready = true; break; }
        }
        if (!ready) throw new InvalidOperationError('Tree changed during reload validation.');
      } catch (error) {
        if (hasNodeIdentity(this.model, id, identity)) {
          this.states.set(id, { identity, state: { status: 'error', error } });
          this.journal.record({});
          callSafely(() => config.onChildrenLoadError?.({ ...event, error }));
          this.notifyAsync();
        }
        throw error;
      }

      const parent = this.model.nodes.get(id)!;
      const added: TreeListItemId[] = [];
      const updated: TreeListItemId[] = [];
      const parents: TreeListItemId[] = [id];
      for (const [childId, node] of staged!.nodes) {
        const old = this.model.nodes.get(childId);
        if (!previous?.has(childId)) added.push(childId);
        else if (old && !Object.is(old.item, node.item)) updated.push(childId);
        if (old && (old.childIds.length !== node.childIds.length ||
            old.childIds.some((child, index) => !Object.is(child, node.childIds[index]) && child !== node.childIds[index]))) {
          parents.push(childId);
        }
      }
      if (previous) {
        parent.childIds.length = 0;
        for (const childId of previous) if (!staged!.nodes.has(childId)) this.model.nodes.delete(childId);
      }
      for (const [childId, node] of staged!.nodes) this.model.nodes.set(childId, node);
      for (const childId of staged!.rootIds) parent.childIds.push(childId);
      parent.childrenInitialized = true;
      refresh?.();
      this.states.set(id, { identity, state: { status: 'loaded' } });
      this.journal.record({ added, removed: [...removed], updated, parents, loadedParents: [id] });
      this.dispatch(() => {
        callSafely(applySelection);
        const children = staged!.rootIds.map((childId) =>
          staged!.nodes.get(childId)!.item as DeepReadonly<TItem>);
        callSafely(() => config.onChildrenLoadSuccess?.({ ...event, children }));
        // A newly ingested node may already be expanded by controlled state.
        this.onChildrenCommitted(staged!.nodes.keys());
        this.notifyAsync();
      });
    } finally {
      this.pending.delete(identity);
      if (ticket) this.journal.end(ticket);
    }
  }
}
