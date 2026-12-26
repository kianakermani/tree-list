// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { mountTreeList } from '../../src/ui/index.js';

interface Item { id: string; children?: readonly Item[] }
const items: Item[] = [
  { id: 'A', children: [{ id: 'B', children: [{ id: 'C', children: [] }] }, { id: 'D', children: [] }] },
  { id: 'E', children: [] },
];
const rect = (top: number, height: number): DOMRect =>
  ({ top, bottom: top + height, left: 0, right: 100, width: 100, height, x: 0, y: top, toJSON: () => ({}) });

function fixture() {
  const container = document.createElement('div');
  container.style.overflowY = 'auto';
  document.body.append(container);
  Object.defineProperties(container, {
    clientHeight: { value: 60 }, scrollHeight: { value: 100 },
    clientWidth: { value: 100 }, scrollWidth: { value: 100 },
  });
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(0, 60));
  const scroll = vi.fn((options: ScrollToOptions) => {
    if (options.top !== undefined) container.scrollTop = options.top;
  });
  Object.defineProperty(container, 'scrollTo', { value: scroll });
  const tree = createTreeList<Item>({
    items, getItemId: item => item.id, defaultExpandedIds: ['A', 'B'],
  });
  const view = mountTreeList(container, tree, { ariaLabel: 'Tree', getItemLabel: item => item.id });
  const rows = [...container.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  rows.forEach((item, index) => {
    vi.spyOn(item.querySelector<HTMLElement>('.tree-list__row')!, 'getBoundingClientRect')
      .mockImplementation(() => rect(index * 20 - container.scrollTop, 20));
  });
  const key = (item: HTMLElement, value: string) => item.dispatchEvent(
    new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }),
  );
  return { container, rows, scroll, key, view };
}

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('keyboard scrolling', () => {
  it('scrolls only as needed through nested items and with Home/End', () => {
    const { rows, scroll, key, container, view } = fixture();
    rows[0]!.focus();
    key(rows[0]!, 'ArrowRight'); // B
    key(rows[1]!, 'ArrowRight'); // C
    expect(document.activeElement).toBe(rows[2]);
    expect(scroll).not.toHaveBeenCalled();
    key(rows[2]!, 'ArrowDown'); // D
    expect(document.activeElement).toBe(rows[3]);
    expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ top: 20, behavior: 'instant' }));
    key(rows[3]!, 'End'); // E
    expect(document.activeElement).toBe(rows[4]);
    expect(container.scrollTop).toBe(40);
    key(rows[4]!, 'ArrowUp');
    expect(document.activeElement).toBe(rows[3]);
    key(rows[3]!, 'Home');
    expect(document.activeElement).toBe(rows[0]);
    expect(container.scrollTop).toBe(0);
    expect(rows.map(item => item.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    view.destroy();
  });

  it('scrolls the owning container when navigating up or to a parent', () => {
    const first = fixture(), second = fixture();
    second.container.scrollTop = 40;
    second.rows[2]!.focus();
    second.key(second.rows[2]!, 'ArrowUp');
    expect(document.activeElement).toBe(second.rows[1]);
    expect(second.container.scrollTop).toBe(20);
    second.key(second.rows[1]!, 'ArrowRight');
    expect(document.activeElement).toBe(second.rows[2]);
    second.key(second.rows[2]!, 'ArrowLeft');
    expect(document.activeElement).toBe(second.rows[1]);
    expect(second.rows[1]!.tabIndex).toBe(0);
    second.key(second.rows[1]!, 'ArrowLeft');
    // B is expanded, so the first Left collapses it.
    expect(document.activeElement).toBe(second.rows[1]);
    expect(first.scroll).not.toHaveBeenCalled();
    expect(first.container.scrollTop).toBe(0);
    first.view.destroy(); second.view.destroy();
  });
});
