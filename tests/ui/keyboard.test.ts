// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { mountTreeList } from '../../src/ui/index.js';

interface Item { id: string; children?: readonly Item[]; disabled?: boolean }
const items: Item[] = [
  { id: 'A', children: [{ id: 'B', children: [{ id: 'C', children: [] }] }, { id: 'D', disabled: true, children: [] }] },
  { id: 'E', children: [] },
];
const base = { items, getItemId: (x: Item) => x.id, isItemDisabled: (x: Item) => !!x.disabled };
const ui = { ariaLabel: 'Tree', getItemLabel: (x: Readonly<Item>) => x.id };
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));
function row(host: HTMLElement, id: string): HTMLElement {
  const found = [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find(x => x.getAttribute('aria-label') === id);
  if (!found) throw Error('Missing treeitem ' + id);
  return found;
}
function key(target: HTMLElement, value: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}
function host(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('tree keyboard navigation', () => {
  it.each([
    { dir: 'ltr' as const, forward: 'ArrowRight', back: 'ArrowLeft' },
    { dir: 'rtl' as const, forward: 'ArrowLeft', back: 'ArrowRight' },
  ])('navigates branches and leaves in $dir', async ({ dir, forward, back }) => {
    const tree = createTreeList(base);
    const container = host();
    const view = mountTreeList(container, tree, { ...ui, dir });
    row(container, 'A').focus();
    key(row(container, 'A'), forward);
    await flush();
    expect(tree.getState().expandedIds).toEqual(['A']);
    key(row(container, 'A'), forward);
    expect(document.activeElement).toBe(row(container, 'B'));
    key(row(container, 'B'), forward);
    await flush();
    key(row(container, 'B'), forward);
    expect(document.activeElement).toBe(row(container, 'C'));
    key(row(container, 'C'), forward);
    expect(document.activeElement).toBe(row(container, 'C'));
    key(row(container, 'C'), back);
    expect(document.activeElement).toBe(row(container, 'B'));
    key(row(container, 'B'), back);
    await flush();
    expect(tree.getState().expandedIds).toEqual(['A']);
    key(row(container, 'B'), back);
    expect(document.activeElement).toBe(row(container, 'A'));
    view.destroy();
  });

  it('describes unavailable selection while keeping disabled branches expandable', async () => {
    const tree = createTreeList({ ...base, isItemDisabled: x => x.id === 'B' || !!x.disabled });
    const container = host();
    const view = mountTreeList(container, tree, ui);
    row(container, 'A').focus();
    key(row(container, 'A'), 'ArrowRight');
    await flush();
    const disabled = row(container, 'B');
    expect(disabled.getAttribute('aria-description')).toBe('Selection unavailable');
    expect(disabled.hasAttribute('aria-disabled')).toBe(false);
    expect(disabled.querySelector('input')?.disabled).toBe(true);
    disabled.focus();
    key(disabled, 'ArrowRight');
    await flush();
    expect(tree.getState().expandedIds).toEqual(['A', 'B']);
    key(row(container, 'B'), ' ');
    expect(tree.getState().selectedIds).toEqual([]);
    view.destroy();
  });

  it('uses one roving tab stop and navigates visible preorder with arrows and Home/End', async () => {
    const tree = createTreeList(base);
    const container = host();
    const view = mountTreeList(container, tree, ui);
    const tabs = () => [...container.querySelectorAll<HTMLElement>('[role="treeitem"]')].map(x => x.tabIndex);
    expect(tabs()).toEqual([0, -1]);
    row(container, 'A').focus();
    expect(key(row(container, 'A'), 'ArrowRight').defaultPrevented).toBe(true);
    await flush();
    expect(document.activeElement).toBe(row(container, 'A'));
    key(row(container, 'A'), 'ArrowRight');
    expect(document.activeElement).toBe(row(container, 'B'));
    key(row(container, 'B'), 'ArrowRight');
    await flush();
    key(row(container, 'B'), 'ArrowRight');
    expect(document.activeElement).toBe(row(container, 'C'));
    key(row(container, 'C'), 'ArrowDown');
    expect(document.activeElement).toBe(row(container, 'D'));
    key(row(container, 'D'), 'ArrowUp');
    expect(document.activeElement).toBe(row(container, 'C'));
    key(row(container, 'C'), 'Home');
    expect(document.activeElement).toBe(row(container, 'A'));
    key(row(container, 'A'), 'End');
    expect(document.activeElement).toBe(row(container, 'E'));
    expect(tabs()).toEqual([-1, -1, -1, -1, 0]);
    key(row(container, 'E'), 'ArrowUp');
    key(row(container, 'D'), 'ArrowLeft');
    expect(document.activeElement).toBe(row(container, 'A'));
    key(row(container, 'A'), 'ArrowLeft');
    await flush();
    expect(tree.getState().expandedIds).toEqual(['B']);
    expect(tabs()).toEqual([0, -1]);
    view.destroy();
  });

  it.each(['checkbox', 'radio'] as const)('handles Space for %s without duplicate native actions', async type => {
    const change = vi.fn();
    const tree = createTreeList({ ...base, selection: { type }, onSelectedIdsChange: change });
    const container = host();
    const view = mountTreeList(container, tree, ui);
    row(container, 'A').focus();
    expect(key(row(container, 'A'), ' ').defaultPrevented).toBe(true);
    await flush();
    expect(tree.getState().selectedIds).toEqual(['A']);
    expect(change).toHaveBeenCalledTimes(1);
    const native = row(container, 'A').querySelector('input')!;
    native.focus();
    expect(key(native, ' ').defaultPrevented).toBe(false);
    expect(change).toHaveBeenCalledTimes(1);
    native.click();
    await flush();
    expect(change).toHaveBeenCalledTimes(type === 'checkbox' ? 2 : 1);
    view.destroy();
  });

  it('keeps expansion button keyboard behavior native and Enter activates only the treeitem', async () => {
    const clicked = vi.fn();
    const tree = createTreeList(base);
    const container = host();
    const view = mountTreeList(container, tree, { ...ui, onItemClick: clicked });
    const expand = row(container, 'A').querySelector('button')!;
    expand.focus();
    expect(key(expand, 'Enter').defaultPrevented).toBe(false);
    expect(clicked).not.toHaveBeenCalled();
    expand.click();
    await flush();
    expect(tree.getState().expandedIds).toEqual(['A']);
    expect(document.activeElement).toBe(row(container, 'A').querySelector('button'));
    row(container, 'B').focus();
    expect(key(row(container, 'B'), 'Enter').defaultPrevented).toBe(true);
    expect(clicked).toHaveBeenCalledOnce();
    expect(tree.getState().expandedIds).toEqual(['A']);
    view.destroy();
  });

  it('restores focus to a surviving ancestor after collapse and removal', async () => {
    const tree = createTreeList({ ...base, defaultExpandedIds: ['A', 'B'] });
    const container = host();
    const view = mountTreeList(container, tree, ui);
    row(container, 'C').focus();
    tree.collapseItem('B');
    await flush();
    expect(document.activeElement).toBe(row(container, 'B'));
    tree.expandItem('B');
    await flush();
    row(container, 'C').focus();
    tree.removeItem('B');
    await flush();
    expect(document.activeElement).toBe(row(container, 'A'));
    tree.removeItem('A');
    await flush();
    expect(document.activeElement).toBe(row(container, 'E'));
    tree.removeItem('E');
    await flush();
    expect(container.querySelectorAll('[tabindex="0"]')).toHaveLength(0);
    tree.addItem({ id: 'New', children: [] });
    await flush();
    expect(row(container, 'New').tabIndex).toBe(0);
    view.destroy();
  });

  it('does not steal focus from outside or another mount during updates', async () => {
    const tree = createTreeList({ ...base, defaultExpandedIds: ['A'] });
    const first = host(), second = host();
    const a = mountTreeList(first, tree, ui), b = mountTreeList(second, tree, ui);
    row(second, 'B').focus();
    tree.removeItem('B');
    await flush();
    expect(document.activeElement).toBe(row(second, 'A'));
    expect(row(first, 'A').tabIndex).toBe(0);
    expect(row(second, 'A').tabIndex).toBe(0);
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    tree.collapseItem('A');
    await flush();
    expect(document.activeElement).toBe(outside);
    a.destroy(); b.destroy();
  });

  it('preserves focused branch when lazy children arrive', async () => {
    let finish!: (value: readonly Item[]) => void;
    const pending = new Promise<readonly Item[]>(resolve => { finish = resolve; });
    const tree = createTreeList<Item>({
      items: [{ id: 'A' }], getItemId: x => x.id,
      hasChildren: () => true, loadChildren: () => pending,
    });
    const container = host();
    const view = mountTreeList(container, tree, ui);
    row(container, 'A').focus();
    key(row(container, 'A'), 'ArrowRight');
    await flush();
    expect(row(container, 'A').getAttribute('aria-busy')).toBe('true');
    finish([{ id: 'B', children: [] }]);
    await flush();
    expect(document.activeElement).toBe(row(container, 'A'));
    key(row(container, 'A'), 'ArrowRight');
    expect(document.activeElement).toBe(row(container, 'B'));
    view.destroy();
  });

  it('exposes tree roles, expansion and selection labels without intercepting custom controls', () => {
    const tree = createTreeList({ ...base, defaultExpandedIds: ['A'] });
    const container = host();
    const view = mountTreeList(container, tree, {
      ...ui, renderItem: x => { const button = document.createElement('button'); button.textContent = x.id; return button; },
    });
    expect(container.querySelector('[role="tree"]')?.getAttribute('aria-label')).toBe('Tree');
    expect(row(container, 'A').getAttribute('aria-expanded')).toBe('true');
    expect(row(container, 'B').getAttribute('aria-level')).toBe('2');
    expect(row(container, 'B').parentElement?.getAttribute('role')).toBe('group');
    expect(row(container, 'D').querySelector('input')?.disabled).toBe(true);
    expect(row(container, 'A').querySelector('input')?.getAttribute('aria-label')).toBe('Select A');
    expect(row(container, 'A').querySelector('button')?.getAttribute('aria-label')).toBe('Collapse A');
    const custom = [...row(container, 'A').querySelectorAll('button')].find(x => x.textContent === 'A')!;
    expect(key(custom, 'ArrowDown').defaultPrevented).toBe(false);
    expect(key(custom, ' ').defaultPrevented).toBe(false);
    expect(tree.getState().selectedIds).toEqual([]);
    view.destroy();
  });

  it('handles empty trees and a later insertion', async () => {
    const tree = createTreeList<Item>({ items: [], getItemId: x => x.id, getChildren: x => x.children });
    const container = host();
    const view = mountTreeList(container, tree, ui);
    expect(container.querySelector('[tabindex="0"]')).toBeNull();
    tree.addItem({ id: 'A', children: [] });
    await flush();
    expect(row(container, 'A').tabIndex).toBe(0);
    view.destroy();
  });
});
