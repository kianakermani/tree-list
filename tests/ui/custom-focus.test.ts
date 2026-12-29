// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { mountTreeList } from '../../src/ui/index.js';

interface Item { id: string; children?: readonly Item[] }
const flush = () => new Promise<void>(resolve => queueMicrotask(resolve));

function setup() {
  const tree = createTreeList<Item>({
    items: [{ id: 'a', children: [{ id: 'child', children: [] }] }, { id: 'b', children: [] }],
    getItemId: item => item.id, defaultExpandedIds: ['a'],
  });
  const host = document.createElement('div');
  document.body.append(host);
  const view = mountTreeList(host, tree, {
    ariaLabel: 'Tree', getItemLabel: item => item.id,
    renderItem: item => {
      const content = document.createElement('span');
      const button = document.createElement('button');
      button.dataset.treeListFocusKey = 'edit';
      button.textContent = 'Edit ' + item.id;
      const input = document.createElement('input');
      input.dataset.treeListFocusKey = 'name';
      input.setAttribute('aria-label', 'Name ' + item.id);
      content.append(button, input);
      return content;
    },
  });
  const button = (id: string) => [...host.querySelectorAll('button')].find(x => x.textContent === 'Edit ' + id)!;
  const input = (id: string) => [...host.querySelectorAll('input')].find(x => x.getAttribute('aria-label') === 'Name ' + id)!;
  const row = (id: string) => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find(x => x.getAttribute('aria-label') === id)!;
  return { tree, host, view, button, input, row };
}

afterEach(() => document.body.replaceChildren());

describe('custom control focus', () => {
  it('restores a custom button after an unrelated selection', async () => {
    const { tree, view, button } = setup();
    button('a').focus();
    tree.selectItem('b');
    await flush();
    expect(document.activeElement).toBe(button('a'));
    view.destroy();
  });

  it('restores a custom input after an unrelated update', async () => {
    const { tree, view, input } = setup();
    input('child').focus();
    tree.updateItem('b', {});
    tree.selectItem('b');
    await flush();
    expect(document.activeElement).toBe(input('child'));
    view.destroy();
  });

  it('does not steal focus moved outside before rendering', async () => {
    const { tree, view, button } = setup();
    const outside = document.createElement('button');
    document.body.append(outside);
    button('a').focus();
    tree.selectItem('b');
    outside.focus();
    await flush();
    expect(document.activeElement).toBe(outside);
    view.destroy();
  });

  it('falls back to the surviving ancestor after removal or collapse', async () => {
    const { tree, view, button, row } = setup();
    button('child').focus();
    tree.removeItem('child');
    await flush();
    expect(document.activeElement).toBe(row('a'));
    view.destroy();
  });

  it('preserves built-in controls and keyboard navigation', async () => {
    const { tree, host, view, row } = setup();
    const checkbox = () => row('a').querySelector<HTMLInputElement>('input[type=checkbox]')!;
    checkbox().focus();
    tree.selectItem('b');
    await flush();
    expect(document.activeElement).toBe(checkbox());
    row('a').focus();
    row('a').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(row('child'));
    expect(host.querySelectorAll('[role=treeitem][tabindex="0"]')).toHaveLength(1);
    view.destroy();
  });

  it('uses stable keys when custom controls reorder', async () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }, { id: 'b', children: [] }], getItemId: item => item.id,
    });
    const host = document.createElement('div');
    document.body.append(host);
    let reversed = false;
    const view = mountTreeList(host, tree, {
      ariaLabel: 'Tree', getItemLabel: item => item.id,
      renderItem: () => {
        const content = document.createElement('span');
        for (const key of reversed ? ['delete', 'edit'] : ['edit', 'delete']) {
          const control = document.createElement('button');
          control.dataset.treeListFocusKey = key;
          control.textContent = key;
          content.append(control);
        }
        return content;
      },
    });
    const edit = () => host.querySelector<HTMLButtonElement>('[data-tree-list-focus-key="edit"]')!;
    edit().focus();
    reversed = true;
    tree.selectItem('b');
    await flush();
    expect(document.activeElement).toBe(edit());
    view.destroy();
  });

  it('restores a unique unkeyed custom control', async () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }, { id: 'b', children: [] }], getItemId: item => item.id,
    });
    const host = document.createElement('div');
    document.body.append(host);
    const view = mountTreeList(host, tree, {
      ariaLabel: 'Tree', getItemLabel: item => item.id,
      renderItem: item => {
        const button = document.createElement('button');
        button.textContent = 'Edit ' + item.id;
        return button;
      },
    });
    const button = () => [...host.querySelectorAll('button')].find(x => x.textContent === 'Edit a')!;
    button().focus();
    tree.selectItem('b');
    await flush();
    expect(document.activeElement).toBe(button());
    view.destroy();
  });

  it('falls back to the row for ambiguous custom controls', async () => {
    const tree = createTreeList<Item>({
      items: [{ id: 'a', children: [] }, { id: 'b', children: [] }], getItemId: item => item.id,
    });
    const host = document.createElement('div');
    document.body.append(host);
    const view = mountTreeList(host, tree, {
      ariaLabel: 'Tree', getItemLabel: item => item.id,
      renderItem: () => {
        const content = document.createElement('span');
        content.append(document.createElement('input'), document.createElement('input'));
        return content;
      },
    });
    host.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!.focus();
    tree.selectItem('b');
    await flush();
    expect(document.activeElement?.getAttribute('role')).toBe('treeitem');
    view.destroy();
  });
});
