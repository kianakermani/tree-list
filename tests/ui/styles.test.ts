// @vitest-environment jsdom
/// <reference types="vite/client" />
import css from '../../src/ui/tree-list.css?raw';
import packageText from '../../package.json?raw';
import { afterEach, describe, expect, it } from 'vitest';
import { createTreeList } from '../../src/index.js';
import { mountTreeList } from '../../src/ui/index.js';

const packageJson = JSON.parse(packageText) as {
  exports: Record<string, unknown>; scripts: { build: string };
};

afterEach(() => { document.body.replaceChildren(); });

describe('Tree List stylesheet contract', () => {
  it('scopes style rules to the tree root and defines theme and accessibility preferences', () => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    try {
      const rules = [...style.sheet!.cssRules];
      function checkRules(list: CSSRule[]): void {
        for (const rule of list) {
          if (rule.type === 1) {
            for (const selector of (rule as CSSStyleRule).selectorText.split(',')) {
              expect(selector.trim().startsWith('.tree-list')).toBe(true);
            }
          } else if (rule.type === 4) {
            checkRules([...((rule as CSSMediaRule).cssRules)]);
          }
        }
      }
      checkRules(rules);
      const root = rules.find(rule => rule.type === 1 && (rule as CSSStyleRule).selectorText === '.tree-list') as CSSStyleRule;
      for (const variable of ['text', 'muted', 'bg', 'hover-bg', 'border', 'focus', 'accent', 'disabled', 'indent', 'row-height', 'control-size', 'gap']) {
        expect(root.style.getPropertyValue('--tree-list-' + variable)).not.toBe('');
      }
      expect(css).toContain('.tree-list[data-tree-list-theme="dark"]');
      expect(css).toContain('.tree-list:not([data-tree-list-theme])');
      expect(css).toContain('prefers-color-scheme: dark');
      expect(css).toContain('prefers-reduced-motion: reduce');
      expect(css).toContain(':focus-visible');
    } finally { style.remove(); }
  });

  it('preserves custom classes alongside the default styling hooks', () => {
    const tree = createTreeList({ items: [{ id: 'a', children: [{ id: 'b', children: [] }] }], getItemId: x => x.id });
    const host = document.createElement('div');
    const view = mountTreeList(host, tree, {
      ariaLabel: 'Tree', getItemLabel: x => x.id,
      classNames: { root: 'custom-root', item: 'custom-item', row: 'custom-row', expandControl: 'custom-expand', selectionControl: 'custom-select' },
    });
    expect(host.querySelector('.tree-list.custom-root')).not.toBeNull();
    expect(host.querySelector('.tree-list__item.custom-item')).not.toBeNull();
    expect(host.querySelector('.tree-list__row.custom-row')).not.toBeNull();
    expect(host.querySelector('.tree-list__expand-control.custom-expand')).not.toBeNull();
    expect(host.querySelector('.tree-list__selection-control.custom-select')).not.toBeNull();
    view.destroy();
  });

  it('declares a standalone CSS export and copies it during build', () => {
    expect(packageJson.exports['./ui/style.css']).toBe('./dist/tree-list.css');
    expect(packageJson.scripts.build).toContain('copy-ui-css.mjs');
    expect(packageJson.exports['.']).toBeDefined();
    expect(packageJson.exports['./ui']).toBeDefined();
  });
});
