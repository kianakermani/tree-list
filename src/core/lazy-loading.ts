import type { LazyLoadingConfig, LazyLoadingOptions } from '../types/lazy-loading.js';
import type { DeepReadonly } from '../types/read-api.js';
import type { TreeListChildrenLoadState } from '../types/state.js';
import type { TreeListDataOptions, TreeListItemId } from '../types/tree-data.js';
import { CircularReferenceError, ConfigurationError, DuplicateIdError, InvalidOperationError, ItemNotFoundError } from './errors.js';
import { buildTreeModel, hasNodeIdentity, type TreeModel } from './tree-model.js';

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

  constructor(
    private readonly model: TreeModel<TItem>,
    private readonly data: TreeListDataOptions<TItem>,
    options: LazyLoadingConfig<TItem>,
    private readonly notifyAsync: () => void,
    private readonly prepareSelection?: (
      parentId: TreeListItemId, children: TreeModel<TItem>,
      removed: ReadonlySet<TreeListItemId>, previous?: ReadonlySet<TreeListItemId>,
    ) => (() => void) | undefined,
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

  private refresh(): void {
    if (!this.config) return;
    for (const [id, entry] of this.states) {
      if (!hasNodeIdentity(this.model, id, entry.identity)) this.states.delete(id);
    }
    for (const node of this.model.nodes.values()) {
      const entry = this.states.get(node.id);
      if (entry && entry.state.status !== 'unloaded') continue;
      if (!node.childrenInitialized && this.config.hasChildren(node.item)) {
        if (!entry) this.states.set(node.id, { identity: node.identity, state: { status: 'unloaded' } });
      } else {
        this.states.delete(node.id);
      }
    }
  }

  snapshot(): ReadonlyMap<TreeListItemId, TreeListChildrenLoadState> {
    this.refresh();
    return new Map([...this.states].map(([id, entry]) => [id, { ...entry.state }]));
  }

  private stage(
    items: readonly TItem[], parentId: TreeListItemId, replaceable: ReadonlySet<TreeListItemId>,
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
      if (this.model.nodes.has(id) && !replaceable.has(id)) throw new DuplicateIdError(`Duplicate item ID: ${id}.`);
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
    const state = this.snapshot().get(id);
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
      if (!this.config || !this.config.hasChildren(node.item)) {
        return Promise.reject(new InvalidOperationError('Lazy loading is not enabled for this item.'));
      }
      return this.start(id, true)!;
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /** Returns the same promise for an in-flight node instance. */
  start(id: TreeListItemId, reload = false): Promise<void> | undefined {
    const node = this.model.nodes.get(id);
    if (!node || !this.config) return undefined;
    const existing = this.pending.get(node.identity);
    if (existing) return existing;
    this.refresh();
    if (!reload && this.states.get(id)?.state.status !== 'unloaded') return undefined;

    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const operation = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    // Expansion starts loads without returning a promise to its caller.
    void operation.catch(() => {});
    this.pending.set(node.identity, operation);
    this.states.set(id, { identity: node.identity, state: { status: 'loading' } });
    const event = { parentId: id, item: node.item as DeepReadonly<TItem> };
    const config = this.config;
    callSafely(() => config.onChildrenLoadStart?.(event));
    let loading: Promise<readonly TItem[]>;
    try { loading = Promise.resolve(config.loadChildren(node.item)); }
    catch (error) { loading = Promise.reject(error); }

    void this.finish(id, node.identity, event, loading, config, reload).then(resolve, reject);
    if (reload) this.notifyAsync();
    return operation;
  }

  private async finish(
    id: TreeListItemId,
    identity: symbol,
    event: { parentId: TreeListItemId; item: DeepReadonly<TItem> },
    loading: Promise<readonly TItem[]>,
    config: LazyLoadingOptions<TItem>,
    reload: boolean,
  ): Promise<void> {
    try {
      let staged: TreeModel<TItem>;
      let previous: Set<TreeListItemId> | undefined;
      let removed = new Set<TreeListItemId>();
      let applySelection: (() => void) | undefined;
      try {
        const items = await loading;
        if (!hasNodeIdentity(this.model, id, identity)) return;
        if (reload) {
          previous = new Set<TreeListItemId>();
          const stack = [...this.model.nodes.get(id)!.childIds];
          while (stack.length) {
            const childId = stack.pop()!;
            previous.add(childId);
            for (const child of this.model.nodes.get(childId)!.childIds) stack.push(child);
          }
        }
        staged = this.stage(items, id, previous ?? new Set());
        if (previous) removed = new Set([...previous].filter((childId) => !staged.nodes.has(childId)));
        applySelection = this.prepareSelection?.(id, staged, removed, previous);
        if (!hasNodeIdentity(this.model, id, identity)) return;
      } catch (error) {
        if (hasNodeIdentity(this.model, id, identity)) {
          this.states.set(id, { identity, state: { status: 'error', error } });
          callSafely(() => config.onChildrenLoadError?.({ ...event, error }));
          this.notifyAsync();
        }
        throw error;
      }

      const parent = this.model.nodes.get(id)!;
      if (previous) {
        parent.childIds.length = 0;
        for (const childId of previous) {
          const oldState = this.states.get(childId)?.state;
          this.model.nodes.delete(childId);
          this.states.delete(childId);
          const replacement = staged.nodes.get(childId);
          // Retained IDs keep settled load state, but old in-flight requests
          // cannot update the newly created node instance.
          if (replacement && oldState && (oldState.status === 'loaded' || oldState.status === 'error')) {
            this.states.set(childId, { identity: replacement.identity, state: oldState });
          }
        }
      }
      for (const [childId, node] of staged.nodes) this.model.nodes.set(childId, node);
      for (const childId of staged.rootIds) parent.childIds.push(childId);
      parent.childrenInitialized = true;
      this.states.set(id, { identity, state: { status: 'loaded' } });
      callSafely(applySelection);
      const children = staged.rootIds.map((childId) =>
        staged.nodes.get(childId)!.item as DeepReadonly<TItem>);
      callSafely(() => config.onChildrenLoadSuccess?.({ ...event, children }));
      this.notifyAsync();
    } finally {
      this.pending.delete(identity);
    }
  }
}
