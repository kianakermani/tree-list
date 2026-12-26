import type { TreeList, TreeListItemId } from '../index.js';
import { createUIErrorReporter } from './error-reporting.js';
import type { MountedTreeList, TreeListRenderContext, TreeListUIOptions } from './types.js';

/** Mounts a DOM view over an existing Core instance. */
export function mountTreeList<TItem>(
  container: HTMLElement,
  tree: TreeList<TItem>,
  options: TreeListUIOptions<TItem>,
): MountedTreeList {
  if (!options || typeof options.ariaLabel !== 'string' || typeof options.getItemLabel !== 'function') {
    throw new TypeError('ariaLabel and getItemLabel are required.');
  }
  const document = container.ownerDocument;
  const root = document.createElement('div');
  root.setAttribute('role', 'tree');
  root.setAttribute('aria-label', options.ariaLabel);
  if (options.dir) root.dir = options.dir;
  if (options.classNames?.root) root.className = options.classNames.root;

  const reportError = createUIErrorReporter(options.onError);
  let destroyed = false;
  let scheduled = false;
  let unsubscribe: (() => void) | undefined;

  function render(): void {
    const state = tree.getState();
    const expanded = new Set(state.expandedIds);
    const selected = new Set(state.selectedIds);
    const fragment = document.createDocumentFragment();
    type Entry = { id: TreeListItemId; target: DocumentFragment | HTMLElement; depth: number };
    const stack: Entry[] = [];
    function enqueue(ids: readonly TreeListItemId[], target: DocumentFragment | HTMLElement, depth: number): void {
      for (let index = ids.length - 1; index >= 0; index--) {
        stack.push({ id: ids[index]!, target, depth });
      }
    }
    enqueue(state.rootIds, fragment, 0);
    while (stack.length) {
      const { id, target, depth } = stack.pop()!;
      const item = tree.getItem(id);
      const loadState = state.childrenLoadStateById.get(id);
      const context: TreeListRenderContext<TItem> = {
        itemId: id, item, depth,
        expanded: expanded.has(id), selected: selected.has(id),
        disabled: tree.isItemDisabled(id), loadState,
      };
      const labelText = options.getItemLabel(item);
      const element = document.createElement('div');
      element.setAttribute('role', 'treeitem');
      element.setAttribute('aria-level', String(depth + 1));
      element.setAttribute('aria-label', labelText);
      if (options.classNames?.item) element.className = options.classNames.item;
      const row = document.createElement('div');
      if (options.classNames?.row) row.className = options.classNames.row;
      const label = document.createElement('span');
      if (options.classNames?.label) label.className = options.classNames.label;
      const content = options.renderItem ? options.renderItem(item, context) : labelText;
      if (typeof content === 'string') {
        label.textContent = content;
      } else {
        if (content.parentNode || content.isConnected) throw new TypeError('renderItem must return a fresh detached node.');
        label.appendChild(content);
      }
      row.appendChild(label);
      element.appendChild(row);
      target.appendChild(element);

      const children = tree.getChildIds(id) ?? [];
      if (children.length || (loadState && loadState.status !== 'loaded')) {
        element.setAttribute('aria-expanded', String(context.expanded));
      }
      if (context.expanded && children.length) {
        const childGroup = document.createElement('div');
        childGroup.setAttribute('role', 'group');
        if (options.classNames?.group) childGroup.className = options.classNames.group;
        element.appendChild(childGroup);
        enqueue(children, childGroup, depth + 1);
      }
    }
    // A renderer may destroy the view while constructing its replacement.
    if (!destroyed) root.replaceChildren(fragment);
  }

  function schedule(): void {
    if (destroyed || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (destroyed) return;
      try { render(); } catch (error) { reportError(error); }
    });
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    unsubscribe?.();
    unsubscribe = undefined;
    root.remove();
  }

  try {
    unsubscribe = tree.subscribe(schedule);
    render();
    container.appendChild(root);
  } catch (error) {
    destroy();
    throw error;
  }
  return { destroy };
}
