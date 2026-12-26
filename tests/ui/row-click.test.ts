// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { mountTreeList } from '../../src/ui/index.js';

interface Item { id: string; children?: readonly Item[] }
const items: Item[] = [{ id: 'parent', children: [{ id: 'child', children: [] }] }];
const base = { items, getItemId: (item: Item) => item.id };
const ui = { ariaLabel: 'Tree', getItemLabel: (item: Readonly<Item>) => item.id };
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function mount(options: Parameters<typeof createTreeList<Item>>[0], onItemClick?: (event: { readonly itemId: string | number; readonly item: Readonly<Item> }) => void) {
  const tree = createTreeList<Item>(options);
  const host = document.createElement('div');
  document.body.append(host);
  const view = mountTreeList(host, tree, { ...ui, ...(onItemClick ? { onItemClick } : {}) });
  return { tree, host, view };
}

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('row content clicks', () => {
  it('calls onItemClick once with the item and does not expand the row', async () => {
    const clicked = vi.fn();
    const { tree, host, view } = mount({ ...base, selection: false }, clicked);
    host.querySelector<HTMLElement>('.tree-list__label')!.click();
    await flush();
    expect(clicked).toHaveBeenCalledExactlyOnceWith({ itemId: 'parent', item: items[0] });
    expect(tree.getState().expandedIds).toEqual([]);
    view.destroy();
  });

  it('toggles branches only when selection is disabled and no callback is supplied', async () => {
    const { tree, host, view } = mount({ ...base, selection: false });
    host.querySelector<HTMLElement>('.tree-list__label')!.click();
    expect(tree.getState().expandedIds).toEqual(['parent']);
    await flush();
    const labels = host.querySelectorAll<HTMLElement>('.tree-list__label');
    labels[1]!.click();
    expect(tree.getState().expandedIds).toEqual(['parent']);
    labels[0]!.click();
    expect(tree.getState().expandedIds).toEqual([]);
    view.destroy();
  });

  it.each([{ type: 'checkbox' } as const, { type: 'radio' } as const])(
    'keeps row and built-in controls separate for $type', async selection => {
      const clicked = vi.fn();
      const { tree, host, view } = mount({ ...base, selection }, clicked);
      host.querySelector<HTMLInputElement>('input')!.click();
      expect(tree.getState().selectedIds).toEqual(['parent']);
      expect(clicked).not.toHaveBeenCalled();
      await flush();
      host.querySelector<HTMLButtonElement>('button')!.click();
      expect(tree.getState().expandedIds).toEqual(['parent']);
      expect(clicked).not.toHaveBeenCalled();
      await flush();
      host.querySelector<HTMLElement>('.tree-list__label')!.click();
      expect(clicked).toHaveBeenCalledOnce();
      expect(tree.getState().expandedIds).toEqual(['parent']);
      view.destroy();
    },
  );

  it.each([{ type: 'checkbox' } as const, { type: 'radio' } as const])(
    'does not toggle expansion on content clicks with $type and no callback', selection => {
      const { tree, host, view } = mount({ ...base, selection });
      host.querySelector<HTMLElement>('.tree-list__label')!.click();
      expect(tree.getState().expandedIds).toEqual([]);
      expect(tree.getState().selectedIds).toEqual([]);
      view.destroy();
    },
  );

  it('requests controlled expansion without changing the displayed state', async () => {
    const changed = vi.fn();
    const { tree, host, view } = mount({ ...base, selection: false, expandedIds: [], onExpandedIdsChange: changed });
    host.querySelector<HTMLElement>('.tree-list__label')!.click();
    await flush();
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0]?.[0]).toMatchObject({ itemId: 'parent', expanded: true, expandedIds: ['parent'] });
    expect(tree.getState().expandedIds).toEqual([]);
    expect(host.querySelectorAll('.tree-list__label')).toHaveLength(1);
    tree.setControlledState({ expandedIds: ['parent'] });
    await flush();
    expect(host.querySelectorAll('.tree-list__label')).toHaveLength(2);
    view.destroy();
  });

  it('leaves custom interactive content to its own handler', () => {
    const clicked = vi.fn(), custom = vi.fn();
    const tree = createTreeList<Item>({ ...base, selection: false });
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, {
      ...ui, onItemClick: clicked,
      renderItem: () => { const button = document.createElement('button'); button.addEventListener('click', custom); return button; },
    });
    host.querySelector<HTMLButtonElement>('.tree-list__label button')!.click();
    expect(custom).toHaveBeenCalledOnce();
    expect(clicked).not.toHaveBeenCalled();
    view.destroy();
  });
});
