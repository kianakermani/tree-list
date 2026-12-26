// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { TreeListUIOptions, TreeListRenderContext } from '../../src/ui/index.js';
import * as ui from '../../src/ui/index.js';
import { createUIErrorReporter } from '../../src/ui/error-reporting.js';

it('imports the UI contract in a DOM environment', () => {
  type Item = { id: string };
  const options: TreeListUIOptions<Item> = { ariaLabel: 'Tree', getItemLabel: item => item.id };
  const context = (item: Item): TreeListRenderContext<Item> => ({
    itemId: item.id, item, depth: 0, expanded: false, selected: false, disabled: false, loadState: undefined,
  });
  expect(document.createElement('div').ownerDocument).toBe(document);
  expect(options.getItemLabel(context({ id: 'a' }).item)).toBe('a');
  expect(ui).toBeDefined();
});

it('contains a failing UI error reporter and falls back to the console', async () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const failure = Error('ui');
    createUIErrorReporter(() => { throw Error('reporter'); })(failure);
    createUIErrorReporter(async () => { throw Error('async reporter'); })(failure);
    await Promise.resolve();
    expect(consoleError).toHaveBeenCalledWith(failure);
    expect(consoleError).toHaveBeenCalledTimes(3);
  } finally { consoleError.mockRestore(); }
});
