import type { TreeList, TreeListItemId } from '../index.js';
import { createUIErrorReporter } from './error-reporting.js';
import type { MountedTreeList, TreeListRenderContext, TreeListUIOptions } from './types.js';

let nextMountId = 0;
type Action = { kind: 'expand' | 'retry' | 'select'; id: TreeListItemId };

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
  const selection = tree.getInteractionMetadata().selection;
  if (selection.type === 'checkbox' || (selection.type === 'radio' && selection.scope === 'siblings')) {
    root.setAttribute('aria-multiselectable', 'true');
  }
  const radioPrefix = 'tree-list-radio-' + ++nextMountId;
  const actions = new WeakMap<Node, Action>();
  const reportError = createUIErrorReporter(options.onError);
  let destroyed = false;
  let scheduled = false;
  let unsubscribe: (() => void) | undefined;
  let inputs = new Map<TreeListItemId, HTMLInputElement>();

  function render(): void {
    const state = tree.getState();
    const expanded = new Set(state.expandedIds);
    const selected = new Set(state.selectedIds);
    const fragment = document.createDocumentFragment();
    const nextInputs = new Map<TreeListItemId, HTMLInputElement>();
    const radioGroups = new Map<TreeListItemId | null, string>();
    function radioName(parent: TreeListItemId | null): string {
      if (selection.type === 'radio' && selection.scope === 'tree') return radioPrefix;
      let name = radioGroups.get(parent);
      if (!name) {
        name = radioPrefix + '-' + radioGroups.size;
        radioGroups.set(parent, name);
      }
      return name;
    }
    function button(kind: 'expand' | 'retry', id: TreeListItemId, label: string, text: string, className?: string) {
      const control = document.createElement('button');
      control.type = 'button';
      control.setAttribute('aria-label', label);
      control.textContent = text;
      if (className) control.className = className;
      actions.set(control, { kind, id });
      return control;
    }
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
      const children = tree.getChildIds(id) ?? [];
      const context: TreeListRenderContext<TItem> = {
        itemId: id, item, depth, expanded: expanded.has(id), selected: selected.has(id),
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
      const expandable = children.length > 0 || (loadState !== undefined && loadState.status !== 'loaded');
      if (expandable) {
        element.setAttribute('aria-expanded', String(context.expanded));
        const control = button('expand', id, (context.expanded ? 'Collapse ' : 'Expand ') + labelText,
          context.expanded ? '−' : '+', options.classNames?.expandControl);
        control.setAttribute('aria-expanded', String(context.expanded));
        row.appendChild(control);
      }
      if (selection.type !== 'none') {
        const input = document.createElement('input');
        input.type = selection.type === 'checkbox' ? 'checkbox' : 'radio';
        if (selection.type === 'radio') input.name = radioName(tree.getParentId(id) ?? null);
        input.checked = context.selected;
        input.disabled = context.disabled;
        input.setAttribute('aria-label', 'Select ' + labelText);
        if (options.classNames?.selectionControl) input.className = options.classNames.selectionControl;
        actions.set(input, { kind: 'select', id });
        nextInputs.set(id, input);
        element.setAttribute(selection.type === 'checkbox' ? 'aria-checked' : 'aria-selected', String(context.selected));
        row.appendChild(input);
      }
      const label = document.createElement('span');
      if (options.classNames?.label) label.className = options.classNames.label;
      const content = options.renderItem ? options.renderItem(item, context) : labelText;
      if (typeof content === 'string') label.textContent = content;
      else {
        if (content.parentNode || content.isConnected) throw new TypeError('renderItem must return a fresh detached node.');
        label.appendChild(content);
      }
      row.appendChild(label);
      element.appendChild(row);
      if (loadState?.status === 'loading' || loadState?.status === 'error') {
        const status = document.createElement('div');
        if (options.classNames?.status) status.className = options.classNames.status;
        status.setAttribute('role', 'status');
        if (loadState.status === 'loading') {
          element.setAttribute('aria-busy', 'true');
          status.textContent = 'Loading…';
        } else {
          status.textContent = 'Loading failed. ';
          status.appendChild(button('retry', id, 'Retry loading ' + labelText, 'Retry'));
        }
        element.appendChild(status);
      }
      target.appendChild(element);
      if (context.expanded && children.length) {
        const childGroup = document.createElement('div');
        childGroup.setAttribute('role', 'group');
        if (options.classNames?.group) childGroup.className = options.classNames.group;
        element.appendChild(childGroup);
        enqueue(children, childGroup, depth + 1);
      }
    }
    if (!destroyed) {
      const active = document.activeElement;
      const focusedAction = active && root.contains(active) ? actions.get(active) : undefined;
      const nextFocus = focusedAction
        ? [...fragment.querySelectorAll<HTMLElement>('button, input')].find((control) => {
            const action = actions.get(control);
            return action?.kind === focusedAction.kind &&
              (action.id === focusedAction.id || Object.is(action.id, focusedAction.id));
          })
        : undefined;
      root.replaceChildren(fragment);
      inputs = nextInputs;
      if (nextFocus) nextFocus.focus({ preventScroll: true });
    }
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

  // Native inputs change before their event fires. Restore the authoritative
  // snapshot even when a controlled request is declined or an operation throws.
  function syncInputs(): void {
    if (destroyed) return;
    const selected = new Set(tree.getState().selectedIds);
    for (const input of inputs.values()) input.checked = false;
    for (const [id, input] of inputs) if (selected.has(id)) input.checked = true;
  }

  function handleClick(event: Event): void {
    let node = event.target as Node | null;
    while (node && node !== root) {
      const action = actions.get(node);
      if (action) {
        try {
          if (action.kind === 'select') {
            const isSelected = tree.getState().selectedIds.includes(action.id);
            if (selection.type === 'radio' || !isSelected) tree.selectItem(action.id);
            else tree.deselectItem(action.id);
          } else if (action.kind === 'retry') {
            void tree.reloadChildren(action.id).catch(reportError);
          } else if (tree.getState().expandedIds.includes(action.id)) tree.collapseItem(action.id);
          else tree.expandItem(action.id);
        } catch (error) { reportError(error); }
        finally {
          if (action.kind === 'select') {
            try { syncInputs(); } catch (error) { reportError(error); }
          }
          schedule();
        }
        return;
      }
      node = node.parentNode;
    }
  }
  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    unsubscribe?.();
    unsubscribe = undefined;
    root.removeEventListener('click', handleClick);
    inputs.clear();
    root.remove();
  }

  try {
    unsubscribe = tree.subscribe(schedule);
    render();
    root.addEventListener('click', handleClick);
    container.appendChild(root);
  } catch (error) {
    destroy();
    throw error;
  }
  return { destroy };
}
