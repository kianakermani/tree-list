import { describe, expect, it, vi } from 'vitest';
import { createTreeList, InvalidOperationError } from '../../src/index.js';

interface Item { id: string; label?: string; children?: readonly Item[] }
const getItemId = (item: Item) => item.id;
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('predicate reentrancy', () => {
  it('allows one bounded insertion during snapshot validation', () => {
    let armed = false;
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a' }], getItemId,
      hasChildren: () => {
        if (armed) { armed = false; tree.addItem({ id: 'b' }); }
        return true;
      },
      loadChildren: async () => [],
    });
    armed = true;
    const state = tree.getState();
    expect(state.rootIds).toEqual(['a', 'b']);
    expect([...state.childrenLoadStateById.keys()]).toEqual(['a', 'b']);
  });

  it('rejects recursive insertions before committing any staged node', () => {
    let armed = false, calls = 0;
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a' }], getItemId,
      hasChildren: () => {
        if (armed) tree.addItem({ id: 'b' + ++calls, children: [] });
        return true;
      },
      loadChildren: async () => [],
    });
    armed = true;
    expect(() => tree.getState()).toThrow(InvalidOperationError);
    expect(calls).toBe(2);
    expect(tree.getAllItems().map(getItemId)).toEqual(['a']);
    armed = false;
    expect(tree.getState().rootIds).toEqual(['a']);
  });

  it('keeps bounded updates and removals coherent', () => {
    let action: (() => void) | undefined;
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a' }, { id: 'b', children: [] }], getItemId,
      hasChildren: () => { const run = action; action = undefined; run?.(); return true; },
      loadChildren: async () => [],
    });
    action = () => { tree.updateItem('a', { label: 'new' }); tree.removeItem('b'); };
    const state = tree.getState();
    expect(tree.getItem('a').label).toBe('new');
    expect(state.rootIds).toEqual(['a']);
    expect([...state.childrenLoadStateById.keys()]).toEqual(['a']);
  });

  it('guards predicate evaluation during reload validation too', async () => {
    let armed = false, calls = 0;
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a' }], getItemId,
      hasChildren: () => {
        if (armed) tree.addItem({ id: 'b' + ++calls, children: [] });
        return true;
      },
      loadChildren: async () => [],
    });
    armed = true;
    await expect(tree.reloadChildren('a')).rejects.toBeInstanceOf(InvalidOperationError);
    armed = false;
    expect(calls).toBe(2);
    expect(tree.getState().rootIds).toEqual(['a']);
    expect(tree.getState().childrenLoadStateById.get('a')).toEqual({ status: 'unloaded' });
  });
});

describe('operation-scoped asynchronous errors', () => {
  it('reports the same reason once across callbacks and subscribers, and again for a later operation', async () => {
    const failure = Error('shared');
    const report = vi.fn<(error: AggregateError) => void>();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId, onAsyncSubscriberError: report,
      onSelectedIdsChange: () => Promise.reject(failure),
    });
    tree.subscribe(() => Promise.reject(failure));
    tree.selectItem('a');
    await tick();
    expect(report).toHaveBeenCalledOnce();
    expect(report.mock.calls[0]![0].errors).toEqual([failure]);
    tree.deselectItem('a');
    await tick();
    expect(report).toHaveBeenCalledTimes(2);
    expect(report.mock.calls[1]![0].errors).toEqual([failure]);
  });

  it('observes a reused rejected promise again in a separate operation', async () => {
    const failure = Error('reused');
    const promise = Promise.reject(failure);
    const report = vi.fn<(error: AggregateError) => void>();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId, onAsyncSubscriberError: report,
      onSelectedIdsChange: () => promise,
    });
    tree.subscribe(() => promise);
    tree.selectItem('a');
    await tick();
    tree.deselectItem('a');
    await tick();
    expect(report).toHaveBeenCalledTimes(2);
    expect(report.mock.calls.map(([error]) => error.errors[0])).toEqual([failure, failure]);
  });
  it('reports distinct errors independently even with identical messages', async () => {
    const first = Error('same'), second = Error('same'), third = Error('other');
    const report = vi.fn<(error: AggregateError) => void>();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId, onAsyncSubscriberError: report,
      onExpandedIdsChange: () => Promise.reject(first),
    });
    tree.subscribe(() => Promise.reject(second));
    tree.subscribe(() => Promise.reject(third));
    tree.expandItem('a');
    await tick();
    expect(report.mock.calls.map(([error]) => error.errors[0])).toEqual([first, second, third]);
  });

  it('shares the scope between lazy cascade callbacks and subscribers', async () => {
    const failure = Error('shared');
    const report = vi.fn<(error: AggregateError) => void>();
    let resolve!: (items: readonly Item[]) => void;
    const response = new Promise<readonly Item[]>((res) => { resolve = res; });
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId, hasChildren: () => true,
      loadChildren: () => response, selection: { type: 'checkbox', mode: 'cascade' },
      defaultSelectedIds: ['a'], onSelectedIdsChange: () => Promise.reject(failure),
      onAsyncSubscriberError: report,
    });
    const load = tree.reloadChildren('a');
    tree.subscribe(() => Promise.reject(failure));
    resolve([{ id: 'b', children: [] }]);
    await load;
    await tick();
    expect(report).toHaveBeenCalledOnce();
    expect(report.mock.calls[0]![0].errors).toEqual([failure]);
    expect(tree.getState().selectedIds).toEqual(['a', 'b']);
  });

  it('contains throwing and rejecting reporters', async () => {
    for (const reporter of [() => { throw Error('report'); }, async () => { throw Error('report'); }]) {
      const report = vi.fn(reporter);
      const failure = Error('shared');
      const tree = createTreeList<Item>({
        items: [{ id: 'a', children: [] }], getItemId, onAsyncSubscriberError: report,
        onExpandedIdsChange: () => Promise.reject(failure),
      });
      tree.subscribe(() => Promise.reject(failure));
      tree.expandItem('a');
      await tick();
      expect(report).toHaveBeenCalledOnce();
      expect(tree.getState().expandedIds).toEqual(['a']);
    }
  });
});

