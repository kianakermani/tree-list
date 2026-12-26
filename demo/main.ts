import { createTreeList, type TreeList, type TreeSelectionOptions } from 'tree-list';
import { mountTreeList, type MountedTreeList } from 'tree-list/ui';
import 'tree-list/ui/style.css';
import './demo.css';

interface WorkspaceItem {
  id: string;
  name: string;
  disabled?: boolean;
  lazy?: 'archive' | 'reports';
  children?: readonly WorkspaceItem[];
}

function workspace(): readonly WorkspaceItem[] {
  return [
    { id: 'workspace', name: 'Workspace', children: [
      { id: 'design', name: 'Design', children: [
        { id: 'guidelines', name: 'Brand guidelines', children: [] },
        { id: 'research', name: 'Research', children: [
          { id: 'interviews', name: 'Interview notes', children: [] },
          { id: 'journeys', name: 'Customer journey maps', children: [] },
        ] },
        { id: 'accessibility', name: 'Accessibility review and internationalization notes for the upcoming release', children: [] },
      ] },
      { id: 'engineering', name: 'Engineering', children: [
        { id: 'platform', name: 'Platform services', children: [
          { id: 'api', name: 'API reference', children: [] },
          { id: 'runtime', name: 'Runtime guides', children: [] },
        ] },
        { id: 'legacy', name: 'Legacy systems (read-only)', disabled: true, children: [
          { id: 'migration', name: 'Migration archive', children: [] },
        ] },
        { id: 'quality', name: 'Quality engineering', children: [
          { id: 'testplans', name: 'Test plans', children: [] },
          { id: 'release', name: 'Release notes', children: [] },
        ] },
      ] },
      { id: 'operations', name: 'Operations', children: [
        { id: 'runbooks', name: 'Runbooks', children: [] },
        { id: 'oncall', name: 'On-call schedule', children: [] },
        { id: 'restricted', name: 'Restricted documents', disabled: true, children: [] },
      ] },
      { id: 'archive', name: 'Shared archive', lazy: 'archive' },
      { id: 'reports', name: 'Remote reports', lazy: 'reports' },
    ] },
    { id: 'personal', name: 'Personal workspace', children: [
      { id: 'drafts', name: 'Drafts', children: [] },
      { id: 'favorites', name: 'Favorites', children: [] },
    ] },
  ];
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error('Missing demo element: ' + id);
  return found as T;
}

const theme = element<HTMLSelectElement>('theme');
const checkboxMode = element<HTMLSelectElement>('checkbox-mode');
const radioScope = element<HTMLSelectElement>('radio-scope');

function applyTheme(): void {
  const value = theme.value;
  document.documentElement.dataset.pageTheme = value;
  for (const root of document.querySelectorAll<HTMLElement>('.tree-list')) {
    if (value === 'system') root.removeAttribute('data-tree-list-theme');
    else root.dataset.treeListTheme = value;
  }
}

function createExample(hostId: string, outputId: string, selection: TreeSelectionOptions) {
  const host = element(hostId);
  const output = element<HTMLOutputElement>(outputId);
  const attempts = new Map<string, number>();
  const tree: TreeList<WorkspaceItem> = createTreeList<WorkspaceItem>({
    items: workspace(),
    getItemId: item => item.id,
    selection,
    isItemDisabled: item => item.disabled === true,
    defaultExpandedIds: ['workspace', 'design', 'engineering'],
    defaultSelectedIds: ['guidelines'],
    hasChildren: item => item.lazy !== undefined,
    async loadChildren(item) {
      const attempt = (attempts.get(item.id) ?? 0) + 1;
      attempts.set(item.id, attempt);
      await new Promise<void>(resolve => setTimeout(resolve, 900));
      if (item.lazy === 'reports' && attempt === 1) throw new Error('Simulated local load failure');
      if (item.lazy === 'archive') return [
        { id: 'archive-2025', name: '2025 collection', children: [
          { id: 'archive-notes', name: 'Planning notes', children: [] },
          { id: 'archive-assets', name: 'Archived assets', children: [] },
        ] },
        { id: 'archive-index', name: 'Archive index', children: [] },
      ];
      return [{ id: 'report-q1', name: 'Quarterly report', children: [] },
        { id: 'report-q2', name: 'Delivery summary', children: [] }];
    },
  });
  const view: MountedTreeList = mountTreeList(host, tree, {
    ariaLabel: hostId === 'checkbox-tree' ? 'Workspace checkbox tree' : 'Workspace radio tree',
    getItemLabel: item => item.name,
  });
  const update = () => { output.textContent = tree.getState().selectedIds.join(', ') || 'None'; };
  update();
  const unsubscribe = tree.subscribe(update);
  applyTheme();
  return () => { unsubscribe(); view.destroy(); };
}

let stopCheckbox = () => {};
let stopRadio = () => {};

function resetCheckbox(): void {
  stopCheckbox();
  const mode = checkboxMode.value === 'independent' ? 'independent' : 'cascade';
  stopCheckbox = createExample('checkbox-tree', 'checkbox-selection', { type: 'checkbox', mode });
}

function resetRadio(): void {
  stopRadio();
  const scope = radioScope.value === 'tree' ? 'tree' : 'siblings';
  stopRadio = createExample('radio-tree', 'radio-selection', { type: 'radio', scope });
}

theme.addEventListener('change', applyTheme);
checkboxMode.addEventListener('change', resetCheckbox);
radioScope.addEventListener('change', resetRadio);
element('reset-checkbox').addEventListener('click', resetCheckbox);
element('reset-radio').addEventListener('click', resetRadio);
window.addEventListener('pagehide', event => {
  if (!event.persisted) { stopCheckbox(); stopRadio(); }
});
resetCheckbox();
resetRadio();
