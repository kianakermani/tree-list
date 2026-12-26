import type { TreeListItemId } from '../types/tree-data.js';

export interface TreeMutation {
  readonly added: readonly TreeListItemId[];
  readonly removed: readonly TreeListItemId[];
  readonly updated: readonly TreeListItemId[];
  readonly parents: readonly (TreeListItemId | null)[];
  readonly loadedParents: readonly TreeListItemId[];
}

type Entry = TreeMutation & { readonly revision: number };

/** Retains committed changes only while a reload can still need them. */
export class MutationJournal {
  private version = 0;
  private readonly active = new Map<symbol, number>();
  private entries: Entry[] = [];

  get revision(): number { return this.version; }

  begin(): symbol {
    const token = Symbol();
    this.active.set(token, this.version);
    return token;
  }

  record(change: Partial<TreeMutation>): void {
    this.version++;
    if (!this.active.size || !(change.added?.length || change.removed?.length || change.updated?.length || change.parents?.length || change.loadedParents?.length)) return;
    this.entries.push({
      revision: this.version,
      added: change.added ?? [], removed: change.removed ?? [],
      updated: change.updated ?? [], parents: change.parents ?? [],
      loadedParents: change.loadedParents ?? [],
    });
  }

  since(token: symbol): readonly TreeMutation[] {
    const revision = this.active.get(token);
    if (revision === undefined) throw new Error('Reload journal is no longer active.');
    return this.entries.filter((entry) => entry.revision > revision);
  }

  end(token: symbol): void {
    this.active.delete(token);
    if (!this.active.size) { this.entries = []; return; }
    let oldest = Infinity;
    for (const revision of this.active.values()) oldest = Math.min(oldest, revision);
    this.entries = this.entries.filter((entry) => entry.revision > oldest);
  }

  /** Internal diagnostics for lifecycle tests. */
  get retainedEntries(): number { return this.entries.length; }
}
