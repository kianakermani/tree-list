 // @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { mountTreeList, type TreeListRenderContext } from '../../src/ui/index.js';

interface Item { id: string; name: string; disabled?: boolean; children?: readonly Item[] }
const items: Item[] = [
  { id: 'a', name: 'A', children: [
    { id: 'b', name: 'B', disabled: true, children: [{ id: 'c', name: 'C', children: [] }] },
    { id: 'd', name: 'D', children: [] },
  ] },
  { id: 'e', name: 'E', children: [] },
];
const makeTree = () => createTreeList<Item>({
  items, getItemId: item => item.id, isItemDisabled: item => item.disabled === true,
});
const options = { ariaLabel: 'Items', getItemLabel: (item: Readonly<Item>) => item.name };
const labels = (container: HTMLElement) =>
  [...container.querySelectorAll('[role="treeitem"]')].map(node => node.getAttribute('aria-label'));
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('mountTreeList', () => {
  it('renders only visible nodes in their hierarchy and updates on expansion', async () => {
    const tree = makeTree();
    const host = document.createElement('div');
    document.body.append(host);
    const view = mountTreeList(host, tree, options);
    expect(labels(host)).toEqual(['A', 'E']);
    expect(host.querySelector('[role="tree"]')?.getAttribute('aria-label')).toBe('Items');
    tree.expandItem('a');
    await flush();
    expect(labels(host)).toEqual(['A', 'B', 'D', 'E']);
    expect(host.querySelector('[role="treeitem"] > [role="group"]')?.children).toHaveLength(2);
    tree.expandItem('b');
    await flush();
    expect(labels(host)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(host.querySelector('[aria-label="C"]')?.getAttribute('aria-level')).toBe('3');
    expect(host.querySelector('[aria-label="C"]')?.hasAttribute('aria-expanded')).toBe(false);
    tree.collapseItem('a');
    await flush();
    expect(labels(host)).toEqual(['A', 'E']);
    view.destroy();
  });

  it('passes real state and metadata to custom renderers and inserts strings as text', async () => {
    let resolve!: (value: readonly Item[]) => void;
    const pending = new Promise<readonly Item[]>(res => { resolve = res; });
    const tree = createTreeList<Item>({
      items: [{ id: 'a', name: 'A', disabled: true }], getItemId: item => item.id,
      isItemDisabled: item => item.disabled === true,
      defaultSelectedIds: ['a'], hasChildren: () => true, loadChildren: () => pending,
    });
    tree.expandItem('a');
    const contexts: TreeListRenderContext<Item>[] = [];
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, {
      ...options, classNames: { root: 'root', item: 'item', row: 'row', label: 'label' },
      renderItem: (_item, context) => {
        contexts.push(context);
        return context.itemId === 'a' ? '<b>A</b>' : document.createTextNode(context.item.name);
      },
    });
    expect(contexts[0]).toMatchObject({
      itemId: 'a', depth: 0, expanded: true, selected: true, disabled: true, loadState: { status: 'loading' },
    });
    expect(host.querySelector('.label')?.textContent).toBe('<b>A</b>');
    expect(host.querySelector('b')).toBeNull();
    resolve([{ id: 'b', name: 'B', children: [] }]);
    await flush();
    expect(labels(host)).toEqual(['A', 'B']);
    expect(contexts.at(-1)).toMatchObject({ itemId: 'b', depth: 1, expanded: false, disabled: false });
    expect(contexts.at(-2)?.loadState?.status).toBe('loaded');
    view.destroy();
  });

  it('batches notifications and reads the latest state after CRUD', async () => {
    const tree = makeTree();
    const renderItem = vi.fn((item: Readonly<Item>) => item.name);
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, { ...options, renderItem });
    renderItem.mockClear();
    tree.expandItem('a');
    tree.updateItem('a', { name: 'Updated' });
    tree.addItem({ id: 'f', name: 'F', children: [] }, 'a');
    expect(renderItem).not.toHaveBeenCalled();
    await flush();
    expect(labels(host)).toEqual(['Updated', 'B', 'D', 'F', 'E']);
    expect(renderItem).toHaveBeenCalledTimes(5);
    view.destroy();
  });

  it('destroys idempotently and invalidates a queued render', async () => {
    const tree = makeTree();
    const subscribe = vi.spyOn(tree, 'subscribe');
    const renderItem = vi.fn((item: Readonly<Item>) => item.name);
    const host = document.createElement('div');
    const existing = document.createElement('p');
    host.append(existing);
    const view = mountTreeList(host, tree, { ...options, renderItem });
    expect(subscribe).toHaveBeenCalledOnce();
    renderItem.mockClear();
    tree.expandItem('a');
    view.destroy();
    view.destroy();
    await flush();
    expect(renderItem).not.toHaveBeenCalled();
    expect([...host.children]).toEqual([existing]);
    expect(tree.getState().expandedIds).toEqual(['a']);
    tree.collapseItem('a');
    await flush();
    expect(renderItem).not.toHaveBeenCalled();
  });

  it('keeps multiple mounts on the same core independent', async () => {
    const tree = makeTree();
    const host = document.createElement('div');
    const first = mountTreeList(host, tree, options);
    const second = mountTreeList(host, tree, options);
    expect(host.querySelectorAll('[role="tree"]')).toHaveLength(2);
    first.destroy();
    tree.expandItem('a');
    await flush();
    expect(host.querySelectorAll('[role="tree"]')).toHaveLength(1);
    expect(labels(host)).toEqual(['A', 'B', 'D', 'E']);
    second.destroy();
    expect(host.children).toHaveLength(0);
  });

  it('cleans up subscriptions and DOM when mounting fails', async () => {
    const tree = makeTree();
    const originalSubscribe = tree.subscribe.bind(tree);
    const unsubscribe = vi.fn();
    vi.spyOn(tree, 'subscribe').mockImplementation(listener => {
      const stop = originalSubscribe(listener);
      return () => { unsubscribe(); stop(); };
    });
    const host = document.createElement('div');
    const failure = Error('render failed');
    const renderItem = vi.fn(() => { throw failure; });
    expect(() => mountTreeList(host, tree, { ...options, renderItem })).toThrow(failure);
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(host.children).toHaveLength(0);
    tree.expandItem('a');
    await flush();
    expect(renderItem).toHaveBeenCalledOnce();
  });

  it('reports update errors and keeps the previous view until a successful render', async () => {
    const tree = makeTree();
    const onError = vi.fn();
    const failure = Error('render failed');
    let fail = false;
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, {
      ...options, onError, renderItem: item => { if (fail) throw failure; return item.name; },
    });
    fail = true;
    tree.expandItem('a');
    await flush();
    expect(onError).toHaveBeenCalledWith(failure);
    expect(labels(host)).toEqual(['A', 'E']);
    fail = false;
    tree.updateItem('a', { name: 'New' });
    await flush();
    expect(labels(host)).toEqual(['New', 'B', 'D', 'E']);
    view.destroy();
  });

  it('renders flat data using authoritative IDs and exposes copied child ID arrays', () => {
    type Flat = { key: number; parent: number | null; title: string };
    const tree = createTreeList<Flat>({
      items: [{ key: 2, parent: 1, title: 'Child' }, { key: 1, parent: null, title: 'Root' }],
      getItemId: x => x.key, getParentId: x => x.parent, defaultExpandedIds: [1],
    });
    const ids = tree.getChildIds(1)!;
    expect(ids).toEqual([2]);
    (ids as number[]).push(999);
    expect(tree.getChildIds(1)).toEqual([2]);
    expect(tree.getChildIds(999)).toBeUndefined();
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, { ariaLabel: 'Flat', getItemLabel: x => x.title });
    expect(labels(host)).toEqual(['Root', 'Child']);
    view.destroy();
  });
});
