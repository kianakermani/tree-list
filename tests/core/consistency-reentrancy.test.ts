import { describe, expect, it, vi } from 'vitest';
import { createTreeList, InvalidOperationError } from '../../src/index.js';

interface Item { id: string; label?: string; children?: readonly Item[] }
const getItemId = (item: Item) => item.id;
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('consistent state snapshots', () => {
  it('includes a node inserted during load-state derivation', () => {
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

  it('captures updates and removals committed by a predicate', () => {
    let action: (() => void) | undefined;
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a' }, { id: 'b', children: [] }], getItemId,
      defaultSelectedIds: ['b'], defaultExpandedIds: ['b'],
      hasChildren: () => {
        const run = action; action = undefined; run?.(); return true;
      },
      loadChildren: async () => [],
    });
    action = () => { tree.updateItem('a', { label: 'updated' }); tree.removeItem('b'); };
    const state = tree.getState();
    expect(tree.getItem('a').label).toBe('updated');
    expect(state.rootIds).toEqual(['a']);
    expect(state.selectedIds).toEqual([]);
    expect(state.expandedIds).toEqual([]);
    expect([...state.childrenLoadStateById.keys()]).toEqual(['a']);
  });

  it('fails explicitly after bounded retries when a predicate keeps committing', () => {
    let armed = false;
    let selected = false;
    let calls = 0;
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a' }], getItemId,
      hasChildren: () => {
        if (armed) {
          calls++;
          if (selected) tree.deselectItem('a'); else tree.selectItem('a');
          selected = !selected;
        }
        return true;
      },
      loadChildren: async () => [],
    });
    armed = true;
    expect(() => tree.getState()).toThrow(InvalidOperationError);
    expect(calls).toBe(8);
    armed = false;
    expect(tree.getState().selectedIds).toEqual(selected ? ['a'] : []);
  });

  it('returns independent normal snapshots', () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'a' }], getItemId, hasChildren: () => true, loadChildren: async () => [],
    });
    const first = tree.getState();
    tree.selectItem('a');
    expect(first.selectedIds).toEqual([]);
    expect(first.rootIds).toEqual(['a']);
    expect(first.childrenLoadStateById.get('a')).toEqual({ status: 'unloaded' });
  });

  it('rejects recursive state derivation without overflowing', () => {
    let armed = false;
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a' }], getItemId,
      hasChildren: () => { if (armed) tree.getState(); return true; },
      loadChildren: async () => [],
    });
    armed = true;
    expect(() => tree.getState()).toThrow(InvalidOperationError);
    armed = false;
    expect(tree.getState().rootIds).toEqual(['a']);
  });
});

describe('change callback errors', () => {
  it('reports async selection and expansion errors without delaying or rolling back', async () => {
    const selectionError = new Error('selection');
    const expansionError = new Error('expansion');
    const report = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId, onAsyncSubscriberError: report,
      onSelectedIdsChange: async () => { throw selectionError; },
      onExpandedIdsChange: async () => { throw expansionError; },
    });
    expect(tree.selectItem('a')).toBeUndefined();
    expect(tree.expandItem('a')).toBeUndefined();
    expect(tree.getState().selectedIds).toEqual(['a']);
    expect(tree.getState().expandedIds).toEqual(['a']);
    await tick();
    expect(report.mock.calls.map(([error]) => (error as AggregateError).errors[0])).toEqual([selectionError, expansionError]);
  });

  it('observes controlled requests and successful async callbacks', async () => {
    const error = new Error('controlled');
    const report = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId, selectedIds: [], expandedIds: [],
      onSelectedIdsChange: async () => { throw error; },
      onExpandedIdsChange: async () => {}, onAsyncSubscriberError: report,
    });
    tree.selectItem('a'); tree.expandItem('a');
    await tick();
    expect(report).toHaveBeenCalledOnce();
    expect((report.mock.calls[0]![0] as AggregateError).errors).toEqual([error]);
    expect(tree.getState().selectedIds).toEqual([]);
    expect(tree.getState().expandedIds).toEqual([]);
  });

  it('observes rejected thenables from change callbacks', async () => {
    const failure = Error('thenable');
    const report = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId, onAsyncSubscriberError: report,
      onExpandedIdsChange: () => ({ then: (_resolve: unknown, reject: (error: unknown) => void) => reject(failure) }),
    });
    tree.expandItem('a');
    await tick();
    expect(report).toHaveBeenCalledOnce();
    expect((report.mock.calls[0]![0] as AggregateError).errors).toEqual([failure]);
    expect(tree.getState().expandedIds).toEqual(['a']);
  });
  it('preserves synchronous errors after commit and notification', () => {
    const selectionError = new Error('selection');
    const expansionError = new Error('expansion');
    const report = vi.fn(), listener = vi.fn();
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }], getItemId, onAsyncSubscriberError: report,
      onSelectedIdsChange: () => { throw selectionError; },
      onExpandedIdsChange: () => { throw expansionError; },
    });
    tree.subscribe(listener);
    expect(() => tree.selectItem('a')).toThrow(selectionError);
    expect(() => tree.expandItem('a')).toThrow(expansionError);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(report).not.toHaveBeenCalled();
    expect(tree.getState()).toMatchObject({ selectedIds: ['a'], expandedIds: ['a'] });
  });

  it('contains throwing and rejecting reporters and reports a shared promise once', async () => {
    for (const reporter of [() => { throw Error('report'); }, async () => { throw Error('report'); }]) {
      const failure = Error('shared');
      const promise = Promise.reject(failure);
      const report = vi.fn<(error: AggregateError) => void>(reporter);
      const tree = createTreeList<Item>({
        items: [{ id: 'a', children: [] }], getItemId, onAsyncSubscriberError: report,
        onSelectedIdsChange: () => promise,
      });
      tree.subscribe(() => promise);
      tree.selectItem('a');
      await tick();
      expect(report).toHaveBeenCalledOnce();
      expect((report.mock.calls[0]![0] as AggregateError).errors).toEqual([failure]);
      expect(tree.getState().selectedIds).toEqual(['a']);
    }
  });
});

describe('reentrant notifications', () => {
  it('commits selection before a callback selects another item and inserts a node', () => {
    const events: string[] = [];
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }, { id: 'b', children: [] }], getItemId,
      onSelectedIdsChange: ({ itemId }) => {
        events.push('change:' + itemId);
        if (itemId === 'a') {
          expect(tree.getState().selectedIds).toEqual(['a']);
          tree.selectItem('b');
          tree.addItem({ id: 'c', children: [] });
        }
      },
    });
    tree.subscribe(() => events.push('notify:' + tree.getState().selectedIds.join(',')));
    tree.selectItem('a');
    expect(events).toEqual(['change:a', 'change:b', 'notify:a,b', 'notify:a,b', 'notify:a,b']);
    expect(tree.getState().rootIds).toEqual(['a', 'b', 'c']);
  });

  it('commits expansion before a callback expands another node', () => {
    const events: string[] = [];
    let tree!: ReturnType<typeof createTreeList<Item>>;
    tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }, { id: 'b', children: [] }], getItemId,
      onExpandedIdsChange: ({ itemId }) => {
        events.push('change:' + itemId);
        if (itemId === 'a') {
          expect(tree.getState().expandedIds).toEqual(['a']);
          tree.expandItem('b');
        }
      },
    });
    tree.subscribe(() => events.push('notify:' + tree.getState().expandedIds.join(',')));
    tree.expandItem('a');
    expect(events).toEqual(['change:a', 'change:b', 'notify:a,b', 'notify:a,b']);
  });

  it('uses a fresh listener snapshot for a nested mutation', () => {
    const events: string[] = [];
    const tree = createTreeList<Item>({ items: [{ id: 'a', children: [] }], getItemId });
    let nested = false;
    let unsubscribe = () => {};
    tree.subscribe(() => {
      events.push('first');
      if (!nested) {
        nested = true;
        unsubscribe();
        tree.addItem({ id: 'b', children: [] });
      }
    });
    unsubscribe = tree.subscribe(() => events.push('second'));
    tree.selectItem('a');
    expect(events).toEqual(['first', 'first', 'second']);
    expect(tree.getState()).toMatchObject({ rootIds: ['a', 'b'], selectedIds: ['a'] });
  });
});
