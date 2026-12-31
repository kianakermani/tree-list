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
  const classes = (base: string, custom?: string): string => custom ? base + ' ' + custom : base;
  root.className = classes('tree-list', options.classNames?.root);
  const selection = tree.getInteractionMetadata().selection;
  if (selection.type === 'checkbox' || (selection.type === 'radio' && selection.scope === 'siblings')) {
    root.setAttribute('aria-multiselectable', 'true');
  }
  const radioPrefix = 'tree-list-radio-' + ++nextMountId;
  const actions = new WeakMap<Node, Action>();
  const rows = new WeakMap<Node, TreeListItemId>();
  const reportError = createUIErrorReporter(options.onError);
  let destroyed = false;
  let scheduled = false;
  let unsubscribe: (() => void) | undefined;
  let inputs = new Map<TreeListItemId, HTMLInputElement>();
  let itemElements = new Map<TreeListItemId, HTMLElement>();
  let labels = new Map<TreeListItemId, HTMLElement>();
  let itemIds = new WeakMap<Node, TreeListItemId>();
  let parents = new Map<TreeListItemId, TreeListItemId | null>();
  let visibleIds: TreeListItemId[] = [];
  let activeId: TreeListItemId | undefined;

  // Measure the row, since a treeitem also contains its expanded descendants.
  function revealRow(element: HTMLElement): void {
    const row = element.firstElementChild as HTMLElement | null;
    const window = document.defaultView;
    if (!row || !window) return;
    let foundScroller = false;
    const delta = (start: number, end: number, min: number, max: number): number => {
      if (start < min && end > max) return 0;
      if (start < min) return start - min;
      if (end > max) return end - max;
      return 0;
    };
    for (let parent = element.parentElement; parent && parent !== document.documentElement; parent = parent.parentElement) {
      if (parent === document.scrollingElement) break;
      const style = window.getComputedStyle(parent);
      const vertical = /^(auto|scroll|overlay)$/.test(style.overflowY || style.overflow) &&
        parent.clientHeight > 0 && parent.scrollHeight > parent.clientHeight;
      const horizontal = /^(auto|scroll|overlay)$/.test(style.overflowX || style.overflow) &&
        parent.clientWidth > 0 && parent.scrollWidth > parent.clientWidth;
      if (!vertical && !horizontal) continue;
      foundScroller = true;
      const bounds = row.getBoundingClientRect();
      const box = parent.getBoundingClientRect();
      const top = box.top + parent.clientTop;
      const left = box.left + parent.clientLeft;
      const y = vertical ? delta(bounds.top, bounds.bottom, top, top + parent.clientHeight) : 0;
      const x = horizontal ? delta(bounds.left, bounds.right, left, left + parent.clientWidth) : 0;
      if (x || y) parent.scrollTo({ top: parent.scrollTop + y, left: parent.scrollLeft + x, behavior: 'instant' });
    }
    // Let the browser handle the viewport when there is no scrolling ancestor.
    if (!foundScroller) row.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }

  function activate(id: TreeListItemId, focus: boolean): void {
    const element = itemElements.get(id);
    if (!element) return;
    if (activeId !== undefined) itemElements.get(activeId)?.setAttribute('tabindex', '-1');
    activeId = id;
    element.tabIndex = 0;
    if (focus) {
      element.focus({ preventScroll: true });
      revealRow(element);
    }
  }

  // Match custom controls by an explicit key, an ID, or a unique semantic
  // signature within the same item. Ambiguous controls fall back to the row.
  function customFocusTarget(focused: Element, nextLabels: Map<TreeListItemId, HTMLElement>): HTMLElement | undefined {
    let node: Node | null = focused;
    let id: TreeListItemId | undefined;
    while (node && node !== root) {
      id = itemIds.get(node);
      if (id !== undefined) break;
      node = node.parentNode;
    }
    if (id === undefined) return undefined;
    const previous = labels.get(id);
    const next = nextLabels.get(id);
    if (!previous?.contains(focused) || !next) return undefined;
    const selector = 'button, input, select, textarea, a[href], summary, [tabindex], [contenteditable]';
    const key = (element: Element): string => {
      const explicit = element.getAttribute('data-tree-list-focus-key');
      if (explicit !== null) return JSON.stringify([element.localName, 'key', explicit]);
      if (element.id) return JSON.stringify([element.localName, 'id', element.id]);
      const label = element.getAttribute('aria-label') ??
        (element.matches('button, a[href], summary, [role="button"], [role="link"]') ? element.textContent : null);
      return JSON.stringify([element.localName, 'attributes', element.getAttribute('type'),
        element.getAttribute('name'), element.getAttribute('role'), element.getAttribute('contenteditable'), label]);
    };
    const identity = key(focused);
    const oldMatches = [...previous.querySelectorAll(selector)].filter(element => key(element) === identity);
    const newMatches = [...next.querySelectorAll<HTMLElement>(selector)].filter(element => key(element) === identity);
    return oldMatches.length === 1 && newMatches.length === 1 ? newMatches[0] : undefined;
  }

  function render(): void {
    const state = tree.getState();
    const expanded = new Set(state.expandedIds);
    const selected = new Set(state.selectedIds);
    const fragment = document.createDocumentFragment();
    const nextInputs = new Map<TreeListItemId, HTMLInputElement>();
    const nextElements = new Map<TreeListItemId, HTMLElement>();
    const nextLabels = new Map<TreeListItemId, HTMLElement>();
    const nextItemIds = new WeakMap<Node, TreeListItemId>();
    const nextParents = new Map<TreeListItemId, TreeListItemId | null>();
    const nextVisible: TreeListItemId[] = [];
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
      control.className = kind === 'expand' ? classes('tree-list__expand-control', className) : 'tree-list__retry';
      actions.set(control, { kind, id });
      return control;
    }
    type Entry = { id: TreeListItemId; target: DocumentFragment | HTMLElement; depth: number; parent: TreeListItemId | null };
    const stack: Entry[] = [];
    function enqueue(ids: readonly TreeListItemId[], target: DocumentFragment | HTMLElement, depth: number, parent: TreeListItemId | null): void {
      for (let index = ids.length - 1; index >= 0; index--) {
        stack.push({ id: ids[index]!, target, depth, parent });
      }
    }
    enqueue(state.rootIds, fragment, 0, null);
    while (stack.length) {
      const { id, target, depth, parent } = stack.pop()!;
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
      element.tabIndex = -1;
      nextElements.set(id, element);
      nextItemIds.set(element, id);
      nextParents.set(id, parent);
      nextVisible.push(id);
      element.setAttribute('aria-level', String(depth + 1));
      element.setAttribute('aria-label', labelText);
      element.className = classes('tree-list__item', options.classNames?.item);
      if (context.disabled) element.dataset.selectionDisabled = 'true';
      if (context.disabled && selection.type !== 'none') {
        element.setAttribute('aria-description', 'Selection unavailable');
      }
      const row = document.createElement('div');
      row.className = classes('tree-list__row', options.classNames?.row);
      rows.set(row, id);
      const expandable = children.length > 0 || (loadState !== undefined && loadState.status !== 'loaded');
      if (expandable) {
        element.setAttribute('aria-expanded', String(context.expanded));
        const control = button('expand', id, (context.expanded ? 'Collapse ' : 'Expand ') + labelText,
          context.expanded ? '−' : '+', options.classNames?.expandControl);
        control.setAttribute('aria-expanded', String(context.expanded));
        control.tabIndex = -1;
        row.appendChild(control);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'tree-list__spacer';
        spacer.setAttribute('aria-hidden', 'true');
        row.appendChild(spacer);
      }
      if (selection.type !== 'none') {
        const input = document.createElement('input');
        input.type = selection.type === 'checkbox' ? 'checkbox' : 'radio';
        if (selection.type === 'radio') input.name = radioName(tree.getParentId(id) ?? null);
        input.checked = context.selected;
        input.disabled = context.disabled;
        input.setAttribute('aria-label', 'Select ' + labelText);
        input.className = classes('tree-list__selection-control', options.classNames?.selectionControl);
        actions.set(input, { kind: 'select', id });
        nextInputs.set(id, input);
        element.setAttribute(selection.type === 'checkbox' ? 'aria-checked' : 'aria-selected', String(context.selected));
        input.tabIndex = -1;
        row.appendChild(input);
      }
      const label = document.createElement('span');
      nextLabels.set(id, label);
      label.className = classes('tree-list__label', options.classNames?.label);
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
        status.className = classes('tree-list__status', options.classNames?.status);
        status.dataset.loadState = loadState.status;
        status.setAttribute('role', 'status');
        if (loadState.status === 'loading') {
          element.setAttribute('aria-busy', 'true');
          status.textContent = 'Loading…';
        } else {
          status.textContent = 'Loading failed. ';
          const retry = button('retry', id, 'Retry loading ' + labelText, 'Retry');
          retry.tabIndex = -1;
          status.appendChild(retry);
        }
        element.appendChild(status);
      }
      target.appendChild(element);
      if (context.expanded && children.length) {
        const childGroup = document.createElement('div');
        childGroup.setAttribute('role', 'group');
        childGroup.className = classes('tree-list__group', options.classNames?.group);
        element.appendChild(childGroup);
        enqueue(children, childGroup, depth + 1, id);
      }
    }
    if (!destroyed) {
      const focused = document.activeElement;
      const ownsFocus = focused !== null && focused.closest('[role="tree"]') === root;
      const focusedAction = ownsFocus && focused ? actions.get(focused) : undefined;
      const previousIndex = activeId === undefined ? 0 : visibleIds.findIndex((id) => id === activeId || Object.is(id, activeId));
      let nextActive = activeId;
      while (nextActive !== undefined && !nextElements.has(nextActive)) {
        const parent = parents.get(nextActive);
        nextActive = parent == null ? undefined : parent;
      }
      if (nextActive === undefined && nextVisible.length) {
        nextActive = nextVisible[Math.min(Math.max(previousIndex, 0), nextVisible.length - 1)];
      }
      const nextFocus = focusedAction
        ? [...fragment.querySelectorAll<HTMLElement>('button, input')].find((control) => {
            const action = actions.get(control);
            return action?.kind === focusedAction.kind &&
              (action.id === focusedAction.id || Object.is(action.id, focusedAction.id));
          })
        : ownsFocus && focused ? customFocusTarget(focused, nextLabels) : undefined;
      const activeChanged = nextActive !== activeId && !Object.is(nextActive, activeId);
      if (nextActive !== undefined) nextElements.get(nextActive)!.tabIndex = 0;
      root.replaceChildren(fragment);
      inputs = nextInputs;
      itemElements = nextElements;
      labels = nextLabels;
      itemIds = nextItemIds;
      parents = nextParents;
      visibleIds = nextVisible;
      activeId = nextActive;
      // A blur handler may have moved focus outside the tree during replacement.
      const currentFocus = document.activeElement;
      const focusAvailable = !currentFocus || currentFocus === document.body ||
        currentFocus === document.documentElement || root.contains(currentFocus);
      if (ownsFocus && focusAvailable) {
        if (nextFocus && !nextFocus.matches(':disabled, [hidden]')) nextFocus.focus({ preventScroll: true });
        const afterFocus = document.activeElement;
        const stillAvailable = !afterFocus || afterFocus === document.body ||
          afterFocus === document.documentElement || root.contains(afterFocus);
        if (stillAvailable && (!nextFocus || afterFocus !== nextFocus) && activeId !== undefined) {
          const element = itemElements.get(activeId);
          element?.focus({ preventScroll: true });
          if (element && activeChanged) revealRow(element);
        }
      }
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

  function perform(action: Action): void {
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
  }

  function ownsTarget(target: EventTarget | null): boolean {
    const element = target as Element | null;
    return !!element && element.nodeType === 1 && element.closest('[role="tree"]') === root;
  }

  function invokeItemClick(id: TreeListItemId): void {
    try {
      const result: unknown = options.onItemClick?.({ itemId: id, item: tree.getItem(id) });
      if (result !== undefined) void Promise.resolve(result).catch(reportError);
    } catch (error) { reportError(error); }
  }

  function handleClick(event: Event): void {
    if (event.defaultPrevented || !ownsTarget(event.target)) return;
    let node = event.target as Node | null;
    while (node && node !== root) {
      const action = actions.get(node);
      if (action) { perform(action); return; }
      const id = rows.get(node);
      if (id !== undefined) {
        if (options.onItemClick) invokeItemClick(id);
        else {
          try {
            const load = tree.getState().childrenLoadStateById.get(id);
            if (tree.getChildIds(id)?.length || (load !== undefined && load.status !== 'loaded')) {
              perform({ kind: 'expand', id });
            } else if (selection.type !== 'none' && !tree.isItemDisabled(id)) {
              perform({ kind: 'select', id });
            }
          } catch (error) { reportError(error); }
        }
        return;
      }
      // Custom interactive content owns its click behavior.
      if (node.nodeType === 1 && (node as Element).matches(
        'a[href], button, input, select, textarea, summary, [contenteditable], [role="button"], [role="link"]',
      )) return;
      node = node.parentNode;
    }
  }

  function handleFocus(event: Event): void {
    if (!ownsTarget(event.target)) return;
    let node = event.target as Node | null;
    while (node && node !== root) {
      const id = itemIds.get(node);
      if (id !== undefined) { activate(id, false); return; }
      node = node.parentNode;
    }
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (!ownsTarget(event.target) || event.altKey || event.ctrlKey || event.metaKey) return;
    // Native controls and custom interactive content keep their own keyboard behavior.
    const id = itemIds.get(event.target as Node);
    if (id === undefined) return;
    const index = visibleIds.findIndex((value) => value === id || Object.is(value, id));
    const move = (target: TreeListItemId | undefined | null): void => {
      if (target != null) activate(target, true);
    };
    try {
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          move(visibleIds[index + 1]);
          break;
        case 'ArrowUp':
          event.preventDefault();
          move(visibleIds[index - 1]);
          break;
        case 'Home':
          event.preventDefault();
          move(visibleIds[0]);
          break;
        case 'End':
          event.preventDefault();
          move(visibleIds[visibleIds.length - 1]);
          break;
        case 'ArrowRight':
        case 'ArrowLeft': {
          event.preventDefault();
          const direction = document.defaultView?.getComputedStyle(root).direction ||
            root.closest('[dir]')?.getAttribute('dir');
          const forward = event.key === (direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight');
          const state = tree.getState();
          if (forward) {
            const children = tree.getChildIds(id) ?? [];
            const load = state.childrenLoadStateById.get(id);
            const expandable = children.length > 0 || (load !== undefined && load.status !== 'loaded');
            if (expandable && !state.expandedIds.includes(id)) perform({ kind: 'expand', id });
            else if (state.expandedIds.includes(id) && children.length) move(children[0]);
          } else if (state.expandedIds.includes(id) && itemElements.get(id)?.hasAttribute('aria-expanded')) {
            perform({ kind: 'expand', id });
          } else move(parents.get(id));
          break;
        }
        case ' ':
        case 'Spacebar':
          event.preventDefault();
          if (selection.type !== 'none') {
            if (!tree.isItemDisabled(id)) perform({ kind: 'select', id });
          }
          break;
        case 'Enter': {
          event.preventDefault();
          const load = tree.getState().childrenLoadStateById.get(id);
          if (load?.status === 'error') perform({ kind: 'retry', id });
          else if (options.onItemClick) invokeItemClick(id);
          else if (itemElements.get(id)?.hasAttribute('aria-expanded')) perform({ kind: 'expand', id });
          break;
        }
      }
    } catch (error) { reportError(error); }
  }
  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    unsubscribe?.();
    unsubscribe = undefined;
    root.removeEventListener('click', handleClick);
    root.removeEventListener('focusin', handleFocus);
    root.removeEventListener('keydown', handleKeyDown);
    inputs.clear();
    itemElements.clear();
    labels.clear();
    parents.clear();
    visibleIds = [];
    activeId = undefined;
    root.remove();
  }

  try {
    unsubscribe = tree.subscribe(schedule);
    render();
    root.addEventListener('click', handleClick);
    root.addEventListener('focusin', handleFocus);
    root.addEventListener('keydown', handleKeyDown);
    container.appendChild(root);
  } catch (error) {
    destroy();
    throw error;
  }
  return { destroy };
}
