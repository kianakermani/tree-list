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

// Both languages use the same stable IDs and hierarchy.
const persianNames: Record<string, string> = {
  workspace: 'محصولات', design: 'کالای دیجیتال', guidelines: 'موبایل',
  research: 'لپ‌تاپ', interviews: 'لپ‌تاپ‌های سبک', journeys: 'لپ‌تاپ‌های حرفه‌ای',
  accessibility: 'راهنمای کامل انتخاب و مقایسهٔ محصولات دیجیتال برای استفادهٔ روزمره',
  engineering: 'خانه و آشپزخانه', platform: 'لوازم برقی', api: 'قهوه‌ساز', runtime: 'مخلوط‌کن',
  legacy: 'محصولات قدیمی (فقط خواندنی)', migration: 'بایگانی محصولات',
  quality: 'لوازم آشپزی', testplans: 'قابلمه', release: 'ماهیتابه',
  operations: 'پوشاک', runbooks: 'مردانه', oncall: 'زنانه', restricted: 'کالای محدود',
  archive: 'بایگانی مشترک', reports: 'گزارش‌های راه دور',
  'archive-2025': 'مجموعهٔ ۱۴۰۴', 'archive-notes': 'یادداشت‌ها',
  'archive-assets': 'تصاویر بایگانی', 'archive-index': 'فهرست بایگانی',
  'report-q1': 'گزارش سه‌ماهه', 'report-q2': 'خلاصهٔ عرضه',
  personal: 'کتاب و آموزش', drafts: 'برنامه‌نویسی', favorites: 'طراحی',
};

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

const translations: Record<string, string> = {
  language: 'زبان', theme: 'پوسته', system: 'سیستم', light: 'روشن', dark: 'تاریک',
  eyebrow: 'محیط تعاملی', title: 'آشنایی با Tree List',
  intro: 'نمای درختی مستقل از فریم‌ورک با انتخاب، پیمایش صفحه‌کلید و بارگذاری تدریجی. دو نمونهٔ مستقل را بررسی کنید.',
  example1: 'نمونهٔ ۰۱', example2: 'نمونهٔ ۰۲', checkbox: 'انتخاب چک‌باکس', radio: 'انتخاب رادیویی',
  lazyHelp: 'بایگانی مشترک را باز کنید. گزارش‌های راه دور بار اول خطا می‌دهد و امکان تلاش مجدد دارد.',
  radioHelp: 'در هر گروه یا کل درخت یک آیتم را انتخاب کنید. شاخه‌های غیرفعال همچنان باز می‌شوند.',
  mode: 'حالت', cascade: 'آبشاری', independent: 'مستقل', state: 'وضعیت',
  uncontrolled: 'داخلی', controlled: 'کنترل‌شده', reset: 'بازنشانی',
  scope: 'محدوده', siblings: 'هم‌گروه‌ها', tree: 'درخت', selected: 'موارد انتخاب‌شده',
  keyboard: 'با کلیدهای جهت حرکت کنید و با فاصله انتخاب کنید. برای تلاش مجدد، روی آیتم خطادار بروید و Enter را بزنید.',
};

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error('Missing demo element: ' + id);
  return found as T;
}
const language = element<HTMLSelectElement>('language');
const theme = element<HTMLSelectElement>('theme');
const checkboxMode = element<HTMLSelectElement>('checkbox-mode');
const radioScope = element<HTMLSelectElement>('radio-scope');
const checkboxState = element<HTMLSelectElement>('checkbox-state');
const radioState = element<HTMLSelectElement>('radio-state');
const english = new Map([...document.querySelectorAll<HTMLElement>('[data-i18n]')]
  .map(node => [node.dataset.i18n!, node.textContent ?? '']));
const isPersian = () => language.value === 'fa';
const label = (item: Readonly<WorkspaceItem>) => isPersian() ? persianNames[item.id] ?? item.name : item.name;

function applyTheme(): void {
  document.documentElement.dataset.pageTheme = theme.value;
  for (const root of document.querySelectorAll<HTMLElement>('.tree-list')) {
    if (theme.value === 'system') root.removeAttribute('data-tree-list-theme');
    else root.dataset.treeListTheme = theme.value;
  }
}

function createExample(kind: 'checkbox' | 'radio', selection: TreeSelectionOptions, controlled: boolean) {
  const host = element(kind + '-tree');
  const output = element(kind + '-selection');
  const attempts = new Map<string, number>();
  const initialExpanded = ['workspace', 'design', 'engineering'];
  const initialSelected = ['guidelines'];
  const tree: TreeList<WorkspaceItem> = createTreeList<WorkspaceItem>({
    items: workspace(), getItemId: item => item.id, selection,
    isItemDisabled: item => item.disabled === true,
    ...(controlled
      ? { expandedIds: initialExpanded, selectedIds: initialSelected }
      : { defaultExpandedIds: initialExpanded, defaultSelectedIds: initialSelected }),
    onExpandedIdsChange: event => { if (controlled) tree.setControlledState({ expandedIds: event.expandedIds }); },
    onSelectedIdsChange: event => { if (controlled) tree.setControlledState({ selectedIds: event.selectedIds }); },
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
  let view: MountedTreeList | undefined;
  function update(): void {
    output.textContent = tree.getState().selectedIds.map(id => label(tree.getItem(id))).join(isPersian() ? '، ' : ', ')
      || (isPersian() ? 'هیچ موردی انتخاب نشده' : 'None selected');
  }
  function refreshLanguage(): void {
    view?.destroy();
    const name = kind === 'checkbox' ? 'انتخاب چک‌باکس' : 'انتخاب رادیویی';
    view = mountTreeList(host, tree, {
      ariaLabel: isPersian() ? name : kind + ' tree',
      dir: isPersian() ? 'rtl' : 'ltr', getItemLabel: label,
    });
    applyTheme();
    update();
  }
  const unsubscribe = tree.subscribe(update);
  refreshLanguage();
  return { refreshLanguage, destroy() { unsubscribe(); view?.destroy(); } };
}

let checkbox: ReturnType<typeof createExample> | undefined;
let radio: ReturnType<typeof createExample> | undefined;
function resetCheckbox(): void {
  checkbox?.destroy();
  checkbox = createExample('checkbox', { type: 'checkbox', mode: checkboxMode.value === 'independent' ? 'independent' : 'cascade' }, checkboxState.value === 'controlled');
}
function resetRadio(): void {
  radio?.destroy();
  radio = createExample('radio', { type: 'radio', scope: radioScope.value === 'tree' ? 'tree' : 'siblings' }, radioState.value === 'controlled');
}
function applyLanguage(): void {
  document.documentElement.lang = language.value;
  document.documentElement.dir = isPersian() ? 'rtl' : 'ltr';
  for (const node of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = node.dataset.i18n!;
    node.textContent = (isPersian() ? translations[key] : english.get(key)) ?? '';
  }
  checkbox?.refreshLanguage();
  radio?.refreshLanguage();
}
theme.addEventListener('change', applyTheme);
language.addEventListener('change', applyLanguage);
checkboxMode.addEventListener('change', resetCheckbox);
checkboxState.addEventListener('change', resetCheckbox);
radioScope.addEventListener('change', resetRadio);
radioState.addEventListener('change', resetRadio);
element('reset-checkbox').addEventListener('click', resetCheckbox);
element('reset-radio').addEventListener('click', resetRadio);
window.addEventListener('pagehide', event => {
  if (!event.persisted) { checkbox?.destroy(); radio?.destroy(); }
});
resetCheckbox();
resetRadio();
