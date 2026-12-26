import type {
  TreeListDataOptions,
  TreeListItemId,
} from '../types/tree-data.js';
import {
  CircularReferenceError,
  ConfigurationError,
  DuplicateIdError,
  InvalidParentError,
} from './errors.js';

export interface TreeNode<TItem> {
  readonly id: TreeListItemId;
  readonly identity: symbol;
  readonly item: TItem;
  readonly parentId: TreeListItemId | null;
  readonly childIds: TreeListItemId[];
  childrenInitialized: boolean;
}

export interface TreeModel<TItem> {
  readonly nodes: Map<TreeListItemId, TreeNode<TItem>>;
  readonly rootIds: TreeListItemId[];
}

/** Checks the node instance, including when a public ID has been reused. */
export function hasNodeIdentity<TItem>(
  model: TreeModel<TItem>,
  id: TreeListItemId,
  identity: symbol,
): boolean {
  return model.nodes.get(id)?.identity === identity;
}

/** Orders present IDs by tree position and appends stale IDs in input order. */
export function orderTreeIds<TItem>(
  model: TreeModel<TItem>,
  ids: ReadonlySet<TreeListItemId>,
): TreeListItemId[] {
  const ordered: TreeListItemId[] = [];
  const stack = [...model.rootIds].reverse();
  while (stack.length > 0) {
    const id = stack.pop()!;
    const node = model.nodes.get(id)!;
    if (ids.has(id)) ordered.push(id);
    for (let index = node.childIds.length - 1; index >= 0; index--) {
      stack.push(node.childIds[index]!);
    }
  }
  for (const id of ids) {
    if (!model.nodes.has(id)) ordered.push(id);
  }
  return ordered;
}

function isItemId(value: unknown): value is TreeListItemId {
  return typeof value === 'string' || typeof value === 'number';
}

function sameId(left: TreeListItemId, right: TreeListItemId): boolean {
  return left === right || Object.is(left, right);
}

export function readId<TItem>(
  item: TItem,
  getItemId: (item: TItem) => TreeListItemId,
): TreeListItemId {
  const id = getItemId(item);
  if (!isItemId(id)) {
    throw new ConfigurationError('getItemId must return a string or number.');
  }
  return id;
}

export function readChildren<TItem>(
  item: TItem,
  getChildren: ((item: TItem) => readonly TItem[] | undefined) | undefined,
): readonly TItem[] | undefined {
  const children: unknown = getChildren
    ? getChildren(item)
    : item !== null && typeof item === 'object'
      ? (item as { children?: unknown }).children
      : undefined;
  if (children === undefined) return undefined;
  if (!Array.isArray(children)) {
    throw new ConfigurationError('Children must be an array or undefined.');
  }
  return children as readonly TItem[];
}

function buildNestedModel<TItem>(
  options: TreeListDataOptions<TItem>,
): TreeModel<TItem> {
  const nodes = new Map<TreeListItemId, TreeNode<TItem>>();
  const rootIds: TreeListItemId[] = [];
  const ancestors = new Set<TreeListItemId>();
  const stack: (
    | { kind: 'visit'; item: TItem; parent: TreeNode<TItem> | null }
    | { kind: 'leave'; id: TreeListItemId }
  )[] = [];

  for (let index = options.items.length - 1; index >= 0; index--) {
    stack.push({ kind: 'visit', item: options.items[index]!, parent: null });
  }

  while (stack.length > 0) {
    const entry = stack.pop()!;
    if (entry.kind === 'leave') {
      ancestors.delete(entry.id);
      continue;
    }

    const id = readId(entry.item, options.getItemId);
    if (ancestors.has(id)) {
      throw new CircularReferenceError(`Circular reference at item ${id}.`);
    }
    if (nodes.has(id)) {
      throw new DuplicateIdError(`Duplicate item ID: ${id}.`);
    }
    const children = readChildren(entry.item, options.getChildren);
    const node: TreeNode<TItem> = {
      id,
      identity: Symbol(),
      item: entry.item,
      parentId: entry.parent?.id ?? null,
      childIds: [],
      childrenInitialized: children !== undefined,
    };
    nodes.set(id, node);
    (entry.parent?.childIds ?? rootIds).push(id);
    ancestors.add(id);
    stack.push({ kind: 'leave', id });

    if (children) {
      for (let index = children.length - 1; index >= 0; index--) {
        stack.push({ kind: 'visit', item: children[index]!, parent: node });
      }
    }
  }
  return { nodes, rootIds };
}

function buildFlatModel<TItem>(
  options: TreeListDataOptions<TItem>,
  getParentId: (item: TItem) => TreeListItemId | null | undefined,
): TreeModel<TItem> {
  const rootId = options.rootId === undefined ? -1 : options.rootId;
  if (!isItemId(rootId)) {
    throw new ConfigurationError('rootId must be a string or number.');
  }
  const nodes = new Map<TreeListItemId, TreeNode<TItem>>();
  const rootIds: TreeListItemId[] = [];

  for (const item of options.items) {
    const id = readId(item, options.getItemId);
    if (sameId(id, rootId)) {
      throw new ConfigurationError('rootId must not match an item ID.');
    }
    if (nodes.has(id)) {
      throw new DuplicateIdError(`Duplicate item ID: ${id}.`);
    }
    const parent = getParentId(item);
    if (parent != null && !isItemId(parent)) {
      throw new InvalidParentError(`Invalid parent ID for item ${id}.`);
    }
    const parentId = parent == null || sameId(parent, rootId) ? null : parent;
    if (parentId !== null && sameId(id, parentId)) {
      throw new CircularReferenceError(`Item ${id} is its own parent.`);
    }
    // Flat data has no explicit empty children collection.
    nodes.set(id, { id, identity: Symbol(), item, parentId, childIds: [], childrenInitialized: false });
  }

  for (const node of nodes.values()) {
    if (node.parentId === null) {
      rootIds.push(node.id);
    } else {
      const parent = nodes.get(node.parentId);
      if (!parent) {
        throw new InvalidParentError(`Parent not found for item ${node.id}.`);
      }
      parent.childIds.push(node.id);
      parent.childrenInitialized = true;
    }
  }

  const checked = new Set<TreeListItemId>();
  for (const node of nodes.values()) {
    const path = new Set<TreeListItemId>();
    let current: TreeNode<TItem> | undefined = node;
    while (current && !checked.has(current.id)) {
      if (path.has(current.id)) {
        throw new CircularReferenceError(`Circular reference at item ${current.id}.`);
      }
      path.add(current.id);
      current = current.parentId === null ? undefined : nodes.get(current.parentId);
    }
    for (const id of path) checked.add(id);
  }
  return { nodes, rootIds };
}

/** Builds the internal structure without modifying input items. */
export function buildTreeModel<TItem>(
  options: TreeListDataOptions<TItem>,
): TreeModel<TItem> {
  if (!options || !Array.isArray(options.items) || typeof options.getItemId !== 'function') {
    throw new ConfigurationError('items and getItemId are required.');
  }
  if (options.getParentId !== undefined) {
    if (typeof options.getParentId !== 'function' || options.getChildren !== undefined) {
      throw new ConfigurationError('Flat data requires getParentId and cannot use getChildren.');
    }
    return buildFlatModel(options, options.getParentId);
  }
  if (options.rootId !== undefined ||
      (options.getChildren !== undefined && typeof options.getChildren !== 'function')) {
    throw new ConfigurationError('Nested data cannot use rootId and requires a valid getChildren.');
  }
  return buildNestedModel(options);
}
