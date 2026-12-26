// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { mountTreeList } from '../../src/ui/index.js';

interface Item { id: string; name: string; disabled?: boolean; children?: readonly Item[] }
const items: Item[] = [
  { id: 'p1', name: 'P1', children: [
    { id: 'a', name: 'A', children: [] },
    { id: 'b', name: 'B', disabled: true, children: [{ id: 'c', name: 'C', children: [] }] },
  ] },
  { id: 'p2', name: 'P2', children: [{ id: 'd', name: 'D', children: [] }] },
];
const base = { items, getItemId: (x: Item) => x.id, isItemDisabled: (x: Item) => !!x.disabled };
const ui = { ariaLabel: 'Items', getItemLabel: (x: Readonly<Item>) => x.name };
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));
function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === label);
  if (!found) throw Error('Missing button ' + label);
  return found;
}
function input(host: HTMLElement, label: string): HTMLInputElement {
  const found = [...host.querySelectorAll('input')].find(x => x.getAttribute('aria-label') === 'Select ' + label);
  if (!found) throw Error('Missing input ' + label);
  return found;
}
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('interactive tree controls', () => {
  it('expands and collapses branches, including selection-disabled branches', async () => {
    const tree = createTreeList(base);
    const host = document.createElement('div');
    document.body.append(host);
    const view = mountTreeList(host, tree, ui);
    expect(host.querySelectorAll('button')).toHaveLength(2);
    button(host, 'Expand P1').click();
    await flush();
    expect(button(host, 'Collapse P1').getAttribute('aria-expanded')).toBe('true');
    expect(input(host, 'B').disabled).toBe(true);
    button(host, 'Expand B').click();
    await flush();
    expect(tree.getState().expandedIds).toEqual(['p1', 'b']);
    expect(input(host, 'C')).toBeDefined();
    button(host, 'Collapse P1').click();
    await flush();
    expect(tree.getState().expandedIds).toEqual(['b']);
    expect(host.querySelectorAll('input')).toHaveLength(2);
    view.destroy();
  });

  it('uses independent selection and reflects external Core changes', async () => {
    const tree = createTreeList({ ...base, defaultExpandedIds: ['p1'] });
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, ui);
    input(host, 'A').click();
    await flush();
    expect(tree.getState().selectedIds).toEqual(['a']);
    expect(input(host, 'A').checked).toBe(true);
    expect(input(host, 'B').disabled).toBe(true);
    input(host, 'B').click();
    tree.selectItem('p2');
    await flush();
    expect(input(host, 'P2').checked).toBe(true);
    input(host, 'A').click();
    await flush();
    expect(tree.getState().selectedIds).toEqual(['p2']);
    view.destroy();
  });

  it('delegates cascade and disabled barriers to Core without indeterminate state', async () => {
    const tree = createTreeList({ ...base, selection: { type: 'checkbox', mode: 'cascade' }, defaultExpandedIds: ['p1', 'b'] });
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, ui);
    input(host, 'P1').click();
    await flush();
    expect(tree.getState().selectedIds).toEqual(['p1', 'a']);
    expect(input(host, 'A').checked).toBe(true);
    expect(input(host, 'B').checked).toBe(false);
    expect(input(host, 'C').checked).toBe(false);
    expect(input(host, 'P1').indeterminate).toBe(false);
    view.destroy();
  });

  it('restores controlled inputs and expansion when requests are declined', async () => {
    const selected = vi.fn(), expanded = vi.fn();
    const tree = createTreeList({ ...base, selectedIds: [], expandedIds: [], onSelectedIdsChange: selected, onExpandedIdsChange: expanded });
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, ui);
    input(host, 'P1').click();
    expect(input(host, 'P1').checked).toBe(false);
    button(host, 'Expand P1').click();
    await flush();
    expect(input(host, 'P1').checked).toBe(false);
    expect(button(host, 'Expand P1').getAttribute('aria-expanded')).toBe('false');
    expect(selected).toHaveBeenCalledOnce();
    expect(expanded).toHaveBeenCalledOnce();
    tree.setControlledState({ selectedIds: ['p1'], expandedIds: ['p1'] });
    await flush();
    expect(input(host, 'P1').checked).toBe(true);
    expect(input(host, 'A')).toBeDefined();
    view.destroy();
  });

  it.each(['tree', 'siblings'] as const)('uses Core radio scope %s', async scope => {
    const tree = createTreeList({ ...base, selection: { type: 'radio', scope }, defaultExpandedIds: ['p1', 'p2'] });
    const host = document.createElement('div');
    document.body.append(host);
    const view = mountTreeList(host, tree, ui);
    expect(input(host, 'A').type).toBe('radio');
    expect(input(host, 'B').disabled).toBe(true);
    expect(input(host, 'P1').name).toBe(input(host, 'P2').name);
    expect(input(host, 'A').name === input(host, 'D').name).toBe(scope === 'tree');
    input(host, 'A').click();
    await flush();
    input(host, 'D').click();
    await flush();
    expect(tree.getState().selectedIds).toEqual(scope === 'tree' ? ['d'] : ['a', 'd']);
    expect(input(host, 'A').checked).toBe(scope === 'siblings');
    expect(input(host, 'D').checked).toBe(true);
    view.destroy();
  });

  it('restores the prior radio after a declined controlled request', async () => {
    const tree = createTreeList({ ...base, selection: { type: 'radio', scope: 'tree' }, selectedIds: ['p1'] });
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, ui);
    input(host, 'P2').click();
    expect(input(host, 'P1').checked).toBe(true);
    expect(input(host, 'P2').checked).toBe(false);
    await flush();
    expect(input(host, 'P1').checked).toBe(true);
    view.destroy();
  });

  it('shows loading and errors and retries through Core', async () => {
    let finish!: (items: readonly Item[]) => void;
    const retry = new Promise<readonly Item[]>(resolve => { finish = resolve; });
    const load = vi.fn().mockRejectedValueOnce(Error('failed')).mockReturnValueOnce(retry);
    const tree = createTreeList<Item>({
      items: [{ id: 'a', name: 'A' }], getItemId: x => x.id,
      hasChildren: () => true, loadChildren: load,
    });
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, ui);
    button(host, 'Expand A').click();
    await flush();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Loading failed');
    button(host, 'Retry loading A').click();
    await Promise.resolve();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Loading');
    finish([{ id: 'b', name: 'B', children: [] }]);
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(input(host, 'B')).toBeDefined();
    view.destroy();
  });

  it('reports a rejected retry and synchronous callback errors without optimistic state', async () => {
    const failure = Error('retry failed');
    const tree = createTreeList<Item>({
      items: [{ id: 'a', name: 'A' }], getItemId: x => x.id,
      hasChildren: () => true, loadChildren: async () => { throw failure; },
    });
    const onError = vi.fn();
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, { ...ui, onError });
    button(host, 'Expand A').click();
    await flush();
    button(host, 'Retry loading A').click();
    await flush();
    expect(onError).toHaveBeenCalledWith(failure);
    expect(button(host, 'Retry loading A')).toBeDefined();
    view.destroy();

    const syncFailure = Error('callback');
    const other = createTreeList({ ...base, selectedIds: [], onSelectedIdsChange: () => { throw syncFailure; } });
    const second = mountTreeList(host, other, { ...ui, onError });
    input(host, 'P1').click();
    expect(input(host, 'P1').checked).toBe(false);
    expect(onError).toHaveBeenCalledWith(syncFailure);
    await flush();
    second.destroy();
  });

  it('keeps content and controls separate and mounts independent', async () => {
    const tree = createTreeList(base);
    const host = document.createElement('div');
    document.body.append(host);
    const renderItem = () => { const span = document.createElement('span'); span.textContent = 'custom'; return span; };
    const first = mountTreeList(host, tree, { ...ui, renderItem });
    const second = mountTreeList(host, tree, { ...ui, renderItem });
    const roots = host.querySelectorAll('[role="tree"]');
    expect(roots).toHaveLength(2);
    button(roots[0] as HTMLElement, 'Expand P1').click();
    await flush();
    first.destroy();
    first.destroy();
    expect(host.querySelectorAll('[role="tree"]')).toHaveLength(1);
    expect(button(host, 'Collapse P1')).toBeDefined();
    expect(input(host, 'A')).toBeDefined();
    second.destroy();
    expect(host.children).toHaveLength(0);
  });

  it('preserves native control focus across updates', async () => {
    const tree = createTreeList(base);
    const host = document.createElement('div');
    document.body.append(host);
    const view = mountTreeList(host, tree, ui);
    input(host, 'P1').focus();
    input(host, 'P1').click();
    await flush();
    expect(document.activeElement).toBe(input(host, 'P1'));
    button(host, 'Expand P1').focus();
    button(host, 'Expand P1').click();
    await flush();
    expect(document.activeElement).toBe(button(host, 'Collapse P1'));
    view.destroy();
  });
  it('omits selection controls when disabled and isolates radio groups across mounts', () => {
    const host = document.createElement('div');
    const none = mountTreeList(host, createTreeList({ ...base, selection: false }), ui);
    expect(host.querySelectorAll('input')).toHaveLength(0);
    button(host, 'Expand P1').click();
    none.destroy();
    const tree = createTreeList({ ...base, selection: { type: 'radio', scope: 'tree' } });
    const first = mountTreeList(host, tree, ui);
    const second = mountTreeList(host, tree, ui);
    const roots = host.querySelectorAll('[role="tree"]');
    expect(input(roots[0] as HTMLElement, 'P1').name).not.toBe(input(roots[1] as HTMLElement, 'P1').name);
    first.destroy();
    second.destroy();
  });
});
