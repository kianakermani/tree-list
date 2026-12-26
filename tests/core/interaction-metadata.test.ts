import { describe, expect, it, vi } from 'vitest';
import { createTreeList, ItemNotFoundError } from '../../src/index.js';

interface Item { id: string; disabled: boolean; children?: readonly Item[] }
const items: Item[] = [{ id: 'a', disabled: false }, { id: 'b', disabled: true }];
const base = { items, getItemId: (item: typeof items[number]) => item.id };

describe('interaction metadata', () => {
  it('normalizes selection defaults and every supported mode', () => {
    expect(createTreeList(base).getInteractionMetadata()).toEqual({ selection: { type: 'checkbox', mode: 'independent' } });
    expect(createTreeList({ ...base, selection: false }).getInteractionMetadata().selection).toEqual({ type: 'none' });
    expect(createTreeList({ ...base, selection: { type: 'checkbox', mode: 'cascade' } }).getInteractionMetadata().selection)
      .toEqual({ type: 'checkbox', mode: 'cascade' });
    expect(createTreeList({ ...base, selection: { type: 'radio' } }).getInteractionMetadata().selection)
      .toEqual({ type: 'radio', scope: 'tree' });
    expect(createTreeList({ ...base, selection: { type: 'radio', scope: 'siblings' } }).getInteractionMetadata().selection)
      .toEqual({ type: 'radio', scope: 'siblings' });
  });

  it('returns immutable detached metadata', () => {
    const tree = createTreeList(base);
    const metadata = tree.getInteractionMetadata();
    expect(Object.isFrozen(metadata)).toBe(true);
    expect(Object.isFrozen(metadata.selection)).toBe(true);
    expect(tree.getInteractionMetadata()).toEqual(metadata);
  });

  it('uses the existing disabled predicate and missing item error', () => {
    const predicate = vi.fn((item: typeof items[number]) => item.disabled);
    const tree = createTreeList({ ...base, isItemDisabled: predicate });
    expect(tree.isItemDisabled('a')).toBe(false);
    expect(tree.isItemDisabled('b')).toBe(true);
    expect(predicate).toHaveBeenCalledWith(items[1]);
    expect(() => tree.isItemDisabled('missing')).toThrow(ItemNotFoundError);
    tree.updateItem('b', { disabled: false });
    expect(tree.isItemDisabled('b')).toBe(false);
    expect(createTreeList(base).isItemDisabled('a')).toBe(false);
  });
});
