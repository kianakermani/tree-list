import type { TreeListItemId as Id } from '../types/tree-data.js';
import { CircularReferenceError, DuplicateIdError, InvalidOperationError } from './errors.js';
import type { TreeMutation } from './mutation-journal.js';
import type { TreeModel, TreeNode } from './tree-model.js';

const same = (a: Id | null, b: Id | null) => a === b || Object.is(a, b);

export interface ReloadPlan<T> {
  readonly children: TreeModel<T>;
  readonly previous: Set<Id>;
  readonly removed: Set<Id>;
  readonly explicitRetained: Set<Id>;
}

/** Three-way merge of a response with the current tree and committed mutations. */
export function reconcileReload<T>(
  model: TreeModel<T>, parentId: Id, response: TreeModel<T>, changes: readonly TreeMutation[],
): ReloadPlan<T> {
  const previous = new Set<Id>();
  const pending = [...model.nodes.get(parentId)!.childIds];
  while (pending.length) {
    const id = pending.pop()!;
    previous.add(id);
    for (const child of model.nodes.get(id)!.childIds) pending.push(child);
  }
  const deleted = new Set<Id>();
  const added = new Set<Id>();
  const updated = new Set<Id>();
  const editedParents = new Set<Id | null>();
  const loaded = new Set<Id>();
  for (const change of changes) {
    for (const id of change.removed) deleted.add(id);
    for (const id of change.added) added.add(id);
    for (const id of change.updated) updated.add(id);
    for (const id of change.parents) editedParents.add(id);
    for (const id of change.loadedParents) loaded.add(id);
  }

  // Preserve the path to every locally changed node or child list.
  const protectedIds = new Set<Id>();
  const protect = (start: Id | null): void => {
    let id = start;
    while (id !== null && !same(id, parentId) && previous.has(id) && !protectedIds.has(id)) {
      protectedIds.add(id);
      id = model.nodes.get(id)!.parentId;
    }
  };
  for (const id of [...added, ...updated, ...editedParents]) protect(id);
  for (const id of loaded) protect(id);

  const children: TreeModel<T> = { nodes: new Map(), rootIds: [] };
  const explicitRetained = new Set<Id>();
  type Group = { parent: Id; remote: readonly Id[] | undefined; local: readonly Id[]; currentOnly: boolean; out: Id[] };
  const groups: Group[] = [{
    parent: parentId, remote: response.rootIds,
    local: model.nodes.get(parentId)!.childIds, currentOnly: false, out: children.rootIds,
  }];
  while (groups.length) {
    const group = groups.pop()!;
    const remoteIds: Id[] = [];
    if (!group.currentOnly && group.remote) {
      for (const id of group.remote) {
        const current = model.nodes.get(id);
        // A tombstone also covers IDs created and deleted during the request.
        if (deleted.has(id) && (!current || !previous.has(id))) continue;
        if (current && !previous.has(id)) {
          if (added.has(id) || deleted.has(id)) continue;
          throw new DuplicateIdError(`Duplicate item ID: ${id}.`);
        }
        // A newer local placement wins over a conflicting remote placement.
        if (current && protectedIds.has(id) && !same(current.parentId, group.parent)) continue;
        remoteIds.push(id);
      }
    }
    const remoteSet = new Set(remoteIds);
    const keep = new Set<Id>(remoteIds);
    for (const id of group.local) {
      if (group.currentOnly || !group.remote || protectedIds.has(id)) keep.add(id);
    }
    const localFirst = group.currentOnly || !group.remote || editedParents.has(group.parent) ||
      group.local.some((id) => keep.has(id) && !remoteSet.has(id));
    let order: Id[];
    if (localFirst) {
      // Bucket remote-only IDs before their next local anchor. Local anchors
      // retain their order even when the response reorders them.
      const local = group.local.filter((id) => keep.has(id));
      const anchors = new Set(local);
      const before = new Map<Id, Id[]>();
      const tail: Id[] = [];
      let anchor: Id | undefined;
      for (let i = remoteIds.length - 1; i >= 0; i--) {
        const id = remoteIds[i]!;
        if (anchors.has(id)) { anchor = id; continue; }
        if (anchor === undefined) tail.push(id);
        else {
          const bucket = before.get(anchor);
          if (bucket) bucket.push(id);
          else before.set(anchor, [id]);
        }
      }
      order = [];
      for (const id of local) {
        const bucket = before.get(id);
        if (bucket) for (let i = bucket.length - 1; i >= 0; i--) order.push(bucket[i]!);
        order.push(id);
      }
      for (let i = tail.length - 1; i >= 0; i--) order.push(tail[i]!);
    } else order = remoteIds;
    for (const id of order) {
      if (same(id, parentId)) throw new CircularReferenceError(`Item ${id} cannot be its own descendant.`);
      if (children.nodes.has(id)) throw new DuplicateIdError(`Conflicting reload placement for item ${id}.`);
      const current = previous.has(id) ? model.nodes.get(id) : undefined;
      const remote = !group.currentOnly && remoteSet.has(id) ? response.nodes.get(id) : undefined;
      const preserve = !!current && (group.currentOnly || !remote || added.has(id) || loaded.has(id));
      const omitted = !!current && !!remote && !remote.childrenInitialized;
      const keepIdentity = !!current && (preserve || omitted || protectedIds.has(id));
      const base = keepIdentity ? current! : remote ?? current!;
      if (!base) throw new InvalidOperationError(`Missing reload item ${id}.`);
      const item = current && (group.currentOnly || !remote || added.has(id) || updated.has(id))
        ? current.item : remote ? remote.item : base.item;
      const node: TreeNode<T> = {
        ...base, item, parentId: group.parent, childIds: [],
        childrenInitialized: preserve || omitted ? current!.childrenInitialized : (remote?.childrenInitialized ?? base.childrenInitialized),
      };
      if (current && remote?.childrenInitialized && !preserve && !omitted) explicitRetained.add(id);
      children.nodes.set(id, node);
      group.out.push(id);
      groups.push({
        parent: id, local: current?.childIds ?? [],
        remote: remote?.childrenInitialized && !preserve ? remote.childIds : undefined,
        currentOnly: preserve || omitted || !remote, out: node.childIds,
      });
    }
  }
  const removed = new Set([...previous].filter((id) => !children.nodes.has(id)));
  return { children, previous, removed, explicitRetained };
}
