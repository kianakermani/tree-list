import { describe, expect, it, vi } from 'vitest';
import { ConfigurationError } from '../../src/core/errors.js';
import { Subscriptions } from '../../src/core/subscriptions.js';
import { TreeListCore } from '../../src/core/tree-list-core.js';
import { buildTreeModel } from '../../src/core/tree-model.js';
import { createTreeList } from '../../src/index.js';

describe('subscription error reporting', () => {
  it('reports asynchronous subscriber failures after all listeners run', () => {
    const report = vi.fn();
    const subscriptions = new Subscriptions(report);
    const first = new Error('first');
    const second = new Error('second');
    const last = vi.fn();
    subscriptions.subscribe(() => { throw first; });
    subscriptions.subscribe(() => { throw second; });
    subscriptions.subscribe(last);
    expect(() => subscriptions.notifyAsync()).not.toThrow();
    expect(last).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledTimes(1);
    const error = report.mock.calls[0]?.[0] as AggregateError;
    expect(error).toBeInstanceOf(AggregateError);
    expect(error.errors).toEqual([first, second]);
  });

  it('contains synchronous and asynchronous reporting failures', async () => {
    const listenerError = new Error('listener');
    const reporterError = new Error('reporter');
    for (const report of [
      () => { throw reporterError; },
      async () => { throw reporterError; },
    ]) {
      const subscriptions = new Subscriptions(report);
      subscriptions.subscribe(() => { throw listenerError; });
      expect(() => subscriptions.notifyAsync()).not.toThrow();
    }
    await Promise.resolve();
  });

  it('keeps synchronous AggregateError behavior and does not use the async reporter', () => {
    const report = vi.fn();
    const tree = createTreeList({
      items: [{ id: 'a' }],
      getItemId: (item) => item.id,
      getChildren: () => undefined,
      onAsyncSubscriberError: report,
    });
    const failure = new Error('subscriber');
    tree.subscribe(() => { throw failure; });
    let caught: unknown;
    try { tree.expandItem('a'); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toEqual([failure]);
    expect(tree.getState().expandedIds).toEqual(['a']);
    expect(report).not.toHaveBeenCalled();
  });

  it('wires the optional reporter without changing committed state', () => {
    class TestCore extends TreeListCore<{ id: string }> {
      notifySubscribers() { this.publishAsync(); }
    }
    const model = buildTreeModel({
      items: [{ id: 'a' }], getItemId: (item) => item.id, getChildren: () => undefined,
    });
    const failure = new Error('subscriber');
    const report = vi.fn(() => { throw new Error('reporter'); });
    const tree = new TestCore(model, { defaultExpandedIds: ['a'], onAsyncSubscriberError: report });
    tree.subscribe(() => { throw failure; });
    expect(() => tree.notifySubscribers()).not.toThrow();
    expect((report.mock.calls as unknown[][])[0]?.[0]).toBeInstanceOf(AggregateError);
    expect(tree.getState().expandedIds).toEqual(['a']);
  });

  it('rejects a non-function reporter at construction', () => {
    expect(() => new Subscriptions(null as unknown as (error: AggregateError) => void))
      .toThrow(ConfigurationError);
  });
});
