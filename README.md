# Tree List

Tree List is a framework-independent TypeScript library for hierarchical data. The DOM-free Core owns the tree and interaction state. An optional vanilla DOM UI renders it in a browser.

## Package entry points

| Import | Purpose |
| --- | --- |
| `tree-list` | Core, types and errors |
| `tree-list/ui` | DOM mounting and UI types |
| `tree-list/ui/style.css` | Optional default stylesheet |

The package is private and is not published to npm. For local development, run `npm ci` and `npm run build` in this repository. A separate local project can install the built directory with `npm install /path/to/tree-list`. Rebuild after changing the library.

## Core

```ts
import { createTreeList } from 'tree-list';

interface Folder {
  id: string;
  name: string;
  children?: readonly Folder[];
}

const tree = createTreeList<Folder>({
  items: [{ id: 'docs', name: 'Documents', children: [
    { id: 'notes', name: 'Notes', children: [] },
  ] }],
  getItemId: item => item.id,
  selection: { type: 'checkbox', mode: 'cascade' },
  defaultExpandedIds: ['docs'],
});

tree.selectItem('docs');
console.log(tree.getState().selectedIds);
const unsubscribe = tree.subscribe(() => console.log(tree.getState()));
tree.addItem({ id: 'draft', name: 'Draft', children: [] }, 'docs');
unsubscribe();
```

Nested data uses `children` by default; provide `getChildren` for another shape. For Flat data, provide `getParentId` alongside `getItemId`. IDs must be unique. Selection and expansion can each be controlled with `selectedIds` or `expandedIds` and `setControlledState`.

## DOM UI

```ts
import { createTreeList } from 'tree-list';
import { mountTreeList } from 'tree-list/ui';
import 'tree-list/ui/style.css';

interface Item { id: string; name: string; children?: readonly Item[] }
const tree = createTreeList<Item>({
  items: [{ id: 'root', name: 'Workspace', children: [
    { id: 'file', name: 'Notes', children: [] },
  ] }],
  getItemId: item => item.id,
  defaultExpandedIds: ['root'],
});

const container = document.querySelector<HTMLElement>('#tree');
if (!container) throw new Error('Missing #tree container');
const view = mountTreeList(container, tree, {
  ariaLabel: 'Workspace',
  getItemLabel: item => item.name,
});
// Call view.destroy() when the view is no longer needed.
```

Mounting creates a tree inside the container. Call `view.destroy()` to unsubscribe and remove that view. The Core remains usable. Use arrow keys, Home and End to navigate, Space to select, and Enter to activate or retry.

The CSS import requires a bundler with CSS support. If TypeScript reports an unknown CSS side-effect import, add an ambient declaration for *.css in your application. The stylesheet follows the system color preference by default. To choose a theme, set `data-tree-list-theme` to `light` or `dark` on the mounted `.tree-list` root. Override `--tree-list-*` variables on that root for custom colors and spacing. See [the API guide](docs/api-design.md) for options and callbacks.

## Local development

```sh
npm ci
npm run demo
```

Open http://127.0.0.1:4173 for the interactive playground. It includes independent checkbox and radio trees, theme switching and local lazy-load/retry examples.

```sh
npm test
npm run typecheck
npm run build
npm run test:consumers
npm run typecheck:demo
```

The build produces ESM, CommonJS, declarations for both module formats and the stylesheet in `dist/`. Consumer checks build first and verify Node16 and NodeNext TypeScript resolution.

## Scope

The library supports read traversal, add/update/remove, controlled or uncontrolled selection and expansion, checkbox independent/cascade, radio tree/siblings, disabled items, lazy loading and reload. Moving existing nodes, search, virtualization, drag and drop, indeterminate selection and framework-specific adapters are not implemented. Payloads are retained by reference; use Core operations to change the tree.

See [API design](docs/api-design.md), [architecture](docs/architecture.md) and [Phase 0](docs/phase-0.md).
