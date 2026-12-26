# Tree List — طراحی API عمومی نسخهٔ اول

## ۱. هدف و دامنه

Tree List یک کتابخانهٔ TypeScript برای نمایش و مدیریت داده‌های سلسله‌مراتبی به‌شکل Tree View است. هدف ساخت Generic List، Grid یا File Explorer نیست.

نسخهٔ اول شامل ساختار درخت، Nested و Flat Data، Expansion، Checkbox و Radio، Cascade Selection، Disabled Items، Controlled و Uncontrolled State، Lazy Loading، عملیات داده، traversal، UI پیش‌فرض قابل سفارشی‌سازی، Keyboard Navigation، ARIA، تست و مستندات است.

Search، Filter، Drag & Drop، Virtualization، Indeterminate State، Viewهای دیگر و Adapterهای React/Vue خارج از محدودهٔ نسخهٔ اول‌اند.

## ۲. مرز معماری و ورودی‌های package

- `tree-list`: Core خالص TypeScript و مستقل از DOM، Browser API و Framework.
- `tree-list/ui`: لایهٔ UI مبتنی بر DOM؛ مسئول Render، رویدادهای DOM، Keyboard Navigation، ARIA و وضعیت‌های نمایشی Loading، Error و Empty.
- UI از Core استفاده می‌کند و منطق ساختار درخت، selection، expansion و loading را دوباره پیاده‌سازی نمی‌کند.
- هیچ API از React، Vue، JSX یا framework hooks در این دو قرارداد نسخهٔ اول وجود ندارد.

نام subpathها پیشنهاد نهایی طراحی‌اند؛ در زمان پیاده‌سازی باید به exportهای package افزوده شوند.

## ۳. مدل داده و ورودی

### شناسه و آیتم

```ts
export type TreeListItemId = string | number;

export type DeepReadonly<T> = T extends (...args: infer TArgs) => infer TResult
  ? (...args: TArgs) => TResult
  : T extends readonly (infer TItem)[]
    ? readonly DeepReadonly<TItem>[]
    : T extends object
      ? { readonly [TKey in keyof T]: DeepReadonly<T[TKey]> }
      : T;

export interface TreeListBaseOptions<TItem> {
  items: readonly TItem[];
  getItemId: (item: TItem) => TreeListItemId;
}
```

`TItem` ساختار ثابت ندارد. `getItemId` برای تمام آیتم‌ها لازم است و باید ID پایدار و یکتا بدهد. ترتیب خواهر/برادرها حفظ می‌شود. آرایهٔ ورودی خالی معتبر است.

### Nested Data — حالت پیش‌فرض

```ts
type NestedDataOptions<TItem> = {
  getParentId?: never;
  rootId?: never;
} & (
  TItem extends { children?: readonly unknown[] }
    ? { getChildren?: (item: TItem) => readonly TItem[] | undefined }
    : { getChildren: (item: TItem) => readonly TItem[] | undefined }
);
```

بدون `getParentId`، داده Nested است. به‌صورت پیش‌فرض فرزندها از `children` خوانده می‌شوند؛ برای property دیگری مثل `kids`، `getChildren(item)` الزامی است. `getChildren` فقط فرزندان مستقیم را می‌دهد.

### Flat Data

```ts
type FlatDataOptions<TItem> = {
  getParentId: (
    item: TItem,
  ) => TreeListItemId | null | undefined;
  getChildren?: never;
  rootId?: TreeListItemId;
};
```

تعریف `getParentId` حالت Flat را فعال می‌کند. استفادهٔ هم‌زمان از `getParentId` و accessor ورودی `getChildren` نامعتبر است. Root یک والد مجازی است؛ `rootId` پیش‌فرض `-1` است و نباید با ID واقعی آیتمی برابر باشد. `null`، `undefined` و `rootId` همگی والد Root را نشان می‌دهند. در ingest اولیه، `getParentId(item)` مرجع تعیین و اعتبارسنجی parent هر آیتم است؛ parent ناموجود خطاست و به Root تبدیل نمی‌شود. پس از ingest، رابطهٔ داخلی Core مرجع عملیات و getterهاست؛ Core فیلد parent آیتم‌های برنامه را برای بازنویسی رابطه تغییر نمی‌دهد. اگر برنامه فیلد parent جداگانه‌ای نگه می‌دارد، همگام‌سازی آن با `addItem` و `moveItem` بر عهدهٔ برنامه است.

ترتیب هر گروه از خواهر/برادرها با ترتیب آرایهٔ ورودی تعیین می‌شود، حتی اگر آیتم فرزند پیش از والد آمده باشد. در ورودی اولیه، ID تکراری، self-parenting و هر circular reference با خطای مشخص رد می‌شوند.

### Options کامل

```ts
export type TreeListOptions<TItem> = TreeListBaseOptions<TItem> &
  (NestedDataOptions<TItem> | FlatDataOptions<TItem>) &
  TreeListStateOptions<TItem> &
  LazyLoadingConfig<TItem>;

export declare function createTreeList<TItem>(
  options: TreeListOptions<TItem>,
): TreeList<TItem>;
```

## ۴. تنظیم Selection و Disabled

```ts
export type TreeSelectionOptions =
  | false
  | {
      type: 'checkbox';
      mode?: 'independent' | 'cascade';
    }
  | {
      type: 'radio';
      scope?: 'siblings' | 'tree';
    };

export interface TreeListStateOptions<TItem> {
  selection?: TreeSelectionOptions;
  isItemDisabled?: (item: TItem) => boolean;
  defaultSelectedIds?: readonly TreeListItemId[];
  selectedIds?: readonly TreeListItemId[];
  defaultExpandedIds?: readonly TreeListItemId[];
  expandedIds?: readonly TreeListItemId[];
  onSelectedIdsChange?: (
    event: TreeListSelectionChange<TItem>,
  ) => void;
  onExpandedIdsChange?: (
    event: TreeListExpansionChange<TItem>,
  ) => void;
}
```

- حذف `selection` یعنی Checkbox/Independent. `selection: false` انتخاب را خاموش می‌کند.
- در Radio، scope پیش‌فرض `tree` است و حداکثر یک آیتم در کل درخت انتخاب می‌شود. در `siblings`، هر گروه با parent مشترک حداکثر یک انتخاب دارد. گروه‌های متفاوت، حتی در یک سطح، می‌توانند هم‌زمان انتخاب داشته باشند. آیتم‌های Root یک گروه‌اند.
- در اعتبارسنجی اولیهٔ `selectedIds` و `defaultSelectedIds`، بیش از یک ID در محدودهٔ `tree` یا بیش از یک ID با parent مشترک در محدودهٔ `siblings` خطای `ConfigurationError` است.
- ارائهٔ هم‌زمان `selectedIds` و `defaultSelectedIds` خطای `ConfigurationError` است.
- ترکیب `selection: false` با `selectedIds` یا `defaultSelectedIds` نامعتبر است.
- هر ID در `selectedIds` یا `defaultSelectedIds` که هنگام ساخت در دادهٔ اولیه موجود نباشد، خطای `ConfigurationError` می‌دهد.
- هر ID در `expandedIds` یا `defaultExpandedIds` که هنگام ساخت در دادهٔ اولیه موجود نباشد نیز خطای `ConfigurationError` می‌دهد.
- `isItemDisabled` در نبود callback برای همهٔ آیتم‌ها false است.
- Disabled بودن آیتم به‌تنهایی باعث نامعتبر شدن ID آن در `selectedIds` یا `defaultSelectedIds` نمی‌شود. در Checkbox/Independent و Radio، انتخاب اولیهٔ صریح آن آیتم پذیرفته می‌شود؛ Disabled بودن مانع تغییر مستقیم انتخاب از طریق عملیات runtime است. در Checkbox/Cascade، انتخاب اولیه طبق قواعد Cascade اعمال می‌شود و از نود Disabled و تمام زیر‌درخت آن عبور نمی‌کند.

### قواعد Selection

- Checkbox/Independent فقط همان آیتم را عوض می‌کند.
- Checkbox/Cascade فقط از والد به پایین اعمال می‌شود. انتخاب فرزند والد یا نیاکان را انتخاب نمی‌کند.
- Cascade از نود Disabled و تمام زیر‌درخت آن عبور نمی‌کند. درخواست مستقیم select/deselect برای Disabled item بدون تغییر می‌ماند؛ استثنا، `deselectItem` برنامه‌ای برای انتخاب موجود در Radio است که می‌تواند selection آن را پاک کند.
- تغییر Disabled به‌وسیلهٔ `updateItem` انتخاب موجود را پاک نمی‌کند؛ اگر آیتم دوباره Enabled شود، آن انتخاب قبلی حفظ است.
- `selectItem` در Radio با scope `tree` انتخاب قبلی در کل درخت را جایگزین می‌کند. در scope `siblings` فقط انتخاب قبلی همان parent جایگزین می‌شود و انتخاب گروه‌های دیگر حفظ می‌شود. IDهای stale مربوط به آیتم‌های حذف‌شده هنگام جایگزینی حذف و در `removedIds` گزارش می‌شوند.
- `deselectItem` در Radio فقط انتخاب همان آیتم را پاک می‌کند. انتخاب آیتم‌های گروه‌های دیگر حفظ می‌شود.
- اگر آیتمی که در Radio mode از قبل انتخاب شده با `updateItem` Disabled شود، انتخاب فعلی آن حفظ می‌شود. انتخاب مستقیم دوبارهٔ آن Disabled item رد می‌شود، اما انتخاب آیتم واجدشرایط دیگری در همان scope انتخاب قبلی را جایگزین می‌کند و `deselectItem` نیز می‌تواند انتخاب فعلی را صریحاً پاک کند.
- کلیک UI روی Radio انتخاب‌شده آن را لغو نمی‌کند؛ `deselectItem` از طریق API می‌تواند selection را خالی کند.
- نسخهٔ اول Indeterminate ندارد.
- اگر والد پیش از Lazy Loading انتخاب Cascade شده باشد، فرزندان واجدشرایطی که بعداً بارگذاری می‌شوند انتخاب می‌شوند.
- Move، Cascade را دوباره محاسبه نمی‌کند.
- `defaultSelectedIds` در حالت Cascade در آغاز با همان قواعد بالا گسترش داده می‌شود و Disabledها و زیر‌درختشان را رد می‌کند.

## ۵. Controlled و Uncontrolled State

Selection و Expansion مستقل از هم Controlled می‌شوند:

- `selectedIds` یا `expandedIds` اگر در options ارائه شود، مقدار فعلی Controlled است.
- در نبود property کنترل‌شده، `defaultSelectedIds` و `defaultExpandedIds` مقدار آغازین Uncontrolled هستند؛ مقدار پیش‌فرض هر دو خالی است.
- برای هر وضعیت، ارائهٔ هم‌زمان مقدار Controlled و مقدار `default*` متناظر ممنوع و خطای `ConfigurationError` است.
- مقدار `default*` فقط هنگام ساخت خوانده می‌شود.
- در Controlled mode، عملیات Core/UI فقط درخواست را از callback اعلام می‌کند؛ Core آرایهٔ مالک را تغییر نمی‌دهد.
- mode هر state در طول عمر instance ثابت است.
- IDهای مقداردهی اولیه باید در دادهٔ اولیه وجود داشته باشند؛ پس از ساخت، IDهای کنترل‌شدهٔ آیتم‌هایی که حذف می‌شوند می‌توانند در آرایه بمانند و UI آن‌ها را نادیده می‌گیرد.
- همین اعتبارسنجی اولیه برای `selectedIds`, `defaultSelectedIds`, `expandedIds` و `defaultExpandedIds` اعمال می‌شود. پس از ساخت، IDی که در درخت فعلی وجود دارد پذیرفته می‌شود؛ IDی که در دادهٔ اولیه وجود داشته ولی بعداً حذف شده می‌تواند به‌عنوان ID کنترل‌شدهٔ stale باقی بماند. IDی که نه در دادهٔ اولیه بوده و نه اکنون در درخت است، `ConfigurationError` می‌دهد. اعتبارسنجی Selection و Expansion مستقل است.
- `setControlledState` یک partial update است. فیلد حذف‌شده بدون تغییر می‌ماند؛ آرایهٔ خالی مقدار معتبر برای پاک‌کردن است.
- `setControlledState` آرایه‌های ورودی را mutate نمی‌کند و callbackهای تغییر را دوباره اجرا نمی‌کند.
- هر ID در فیلد ارسالی که اکنون در درخت هست معتبر است. IDی که در درخت اولیه وجود داشته ولی بعداً حذف شده می‌تواند stale باقی بماند و UI آن را نادیده می‌گیرد؛ IDی که نه در درخت اولیه بوده و نه اکنون وجود دارد `ConfigurationError` می‌دهد. این اعتبارسنجی برای selection و expansion جداگانه است.
- در `setControlledState`، Radio با scope `tree` حداکثر یک selected ID، از جمله stale، می‌پذیرد. در `siblings`، آیتم‌های موجود بر اساس parent مشترک اعتبارسنجی می‌شوند و هر گروه حداکثر یک انتخاب می‌پذیرد. IDهای stale در درخت فعلی گروهی ندارند و طبق قاعدهٔ بالا معتبر می‌مانند. نقض محدودیت scope خطای `ConfigurationError` می‌دهد.
- ارسال فیلدی که از ابتدا Uncontrolled بوده به `setControlledState`، `InvalidOperationError` می‌دهد.

```ts
export interface TreeListControlledState {
  selectedIds?: readonly TreeListItemId[];
  expandedIds?: readonly TreeListItemId[];
}

export interface TreeList<TItem> {
  setControlledState(state: TreeListControlledState): void;
}
```

Callback درخواست را اعلام می‌کند. مصرف‌کننده پس از پذیرفتن تغییر، مقدار جدید را با `setControlledState` می‌دهد؛ این sync دوباره callback را اجرا نمی‌کند.

`subscribe(listener)` در API عمومی ثبت‌نام listenerهای framework-agnostic را فراهم می‌کند. Listener پس از commit هر تغییر واقعی وضعیت فراخوانی می‌شود؛ خطا یا عملیات موفق بدون تغییر notification ندارد. در شروع هر notification، Core snapshot listenerهای ثبت‌شده را می‌گیرد؛ ثبت یا unsubscribe حین dispatch فقط از notification بعدی اثر می‌گذارد و همهٔ listenerهای snapshot فرصت دریافت notification جاری را دارند. خطای یک listener مانع اجرای بقیه نمی‌شود؛ پس از اجرای همه، اگر یک یا چند خطا رخ داده باشد caller یک `AggregateError` شامل خطاهای رخ‌داده می‌گیرد. خطای subscriber تغییر commitشده را rollback نمی‌کند. تابع unsubscribe ثبت همان listener را حذف می‌کند و فراخوانی چندبارهٔ آن بی‌خطر است. Subscription به DOM وابسته نیست.

در Uncontrolled mode، حذف آیتم، IDهای آن را از selection و expansion داخلی پاک می‌کند. در Controlled mode، IDهای حذف‌شده در ورودی مالک باقی می‌مانند ولی UI آن‌ها را روی آیتمی اعمال نمی‌کند. Core هیچ آرایهٔ مصرف‌کننده را تغییر نمی‌دهد.

اگر همان ID بعداً با `addItem` دوباره اضافه شود، Controlled `selectedIds` و `expandedIds` موجود دوباره روی آیتم اعمال می‌شوند؛ stale ID دیگر stale نیست و UI انتخاب/Expansion را نشان می‌دهد. چون آرایهٔ درخواستی عوض نشده، این re-add به‌تنهایی `onSelectedIdsChange` یا `onExpandedIdsChange` اجرا نمی‌کند، هرچند `subscribe` از تغییر ساختار مطلع می‌شود. در Uncontrolled mode، ID حذف‌شده قبلاً prune شده و آیتم افزوده‌شده به‌صورت پیش‌فرض انتخاب‌نشده و بسته است.

## ۶. Snapshot و متدهای خواندنی

```ts
export interface TreeListState {
  readonly rootIds: readonly TreeListItemId[];
  readonly expandedIds: readonly TreeListItemId[];
  readonly selectedIds: readonly TreeListItemId[];
  readonly childrenLoadStateById: ReadonlyMap<
    TreeListItemId,
    TreeListChildrenLoadState
  >;
}

export interface TreeList<TItem> {
  getState(): TreeListState;
  getItem(itemId: TreeListItemId): DeepReadonly<TItem>;
  getChildren(parentId: TreeListItemId | null): readonly DeepReadonly<TItem>[] | undefined;
  getAllItems(): readonly DeepReadonly<TItem>[];
  getParentId(itemId: TreeListItemId): TreeListItemId | null | undefined;
  getAncestors(itemId: TreeListItemId): readonly TreeListItemId[];
  getDescendants(itemId: TreeListItemId): readonly DeepReadonly<TItem>[];
  getSiblings(itemId: TreeListItemId): readonly DeepReadonly<TItem>[];
  getDepth(itemId: TreeListItemId): number;
  getSelectedItems(): readonly DeepReadonly<TItem>[];
}
```

`getState()` snapshot مستقل و Readonly می‌دهد؛ collectionهای snapshot از جمله آرایه‌ها و Map ساختار مستقل از collectionهای داخلی دارند، پس تغییر آن‌ها—حتی از طریق cast—ساختار Core را تغییر نمی‌دهد. اطلاعات درخت کامل در state snapshot قرار نمی‌گیرد و از getterها گرفته می‌شود. خروجی collectionها Readonly و مستقل از collectionهای داخلی است. `DeepReadonly<TItem>` در سطح TypeScript، propertyهای قابل مشاهدهٔ objectهای داده‌ای و عناصر آرایه‌های تو‌در‌تو را به‌صورت بازگشتی readonly می‌کند؛ immutability زمان اجرا را تضمین نمی‌کند. این تضمین برای payloadهای plain object و array است. `Date`, `Map`, `Set`, TypedArray و instanceهای class ممکن است methodهای تغییردهنده یا state داخلی قابل تغییر داشته باشند و در نسخهٔ اول immutability آن‌ها تضمین نمی‌شود؛ mutation این موارد مسئولیت برنامه است. Core نباید objectهای اصلی برنامه را mutate کند.

برای payloadها، Core همان object referenceهای آیتم‌های ورودی `items`، `addItem` و نتیجهٔ Loader را نگه می‌دارد؛ container آرایهٔ ورودی را به‌عنوان منبع mutable نگه نمی‌دارد و آیتم‌ها را clone نمی‌کند. `getItem` و سایر getterهای آیتم همان referenceهای مدیریت‌شده را با قرارداد compile-time `DeepReadonly<TItem>` برمی‌گردانند. اگر برنامه بیرون از Core یک object را mutate کند، getterهای payload همان mutation را نشان می‌دهند، اما Core شناسه یا parent-child relationship داخلی را دوباره ingest، reindex یا تغییر نمی‌دهد و notificationی هم صادر نمی‌کند. پس mutation بیرونیِ آیتم مدیریت‌شده پشتیبانی نمی‌شود؛ تغییر داده باید با API کتابخانه انجام شود. `updateItem` با Shallow Merge یک object جدید برای همان آیتم می‌سازد و reference قبلی یا object ورودی برنامه را mutate نمی‌کند؛ referenceهای nested که در merge تغییر نکرده‌اند همچنان مشترک می‌مانند.

- `getItem`, `getAncestors`, `getDescendants`, `getSiblings` و `getDepth` اگر ID لازم موجود نباشد `ItemNotFoundError` می‌دهند.
- `getChildren(null)` در Nested و Flat mode فرزندان مستقیم Root را برمی‌گرداند؛ Root مجازی است و هیچ‌وقت به‌عنوان item برگردانده نمی‌شود. `getChildren(itemId)` برای آیتم موجود فقط فرزندان مستقیم و بارگذاری‌شده را با ترتیب ذخیره‌شده می‌دهد؛ برای برگ آرایهٔ خالی است. ID والد ناموجود `undefined` می‌دهد. این getter Lazy Load را آغاز نمی‌کند. `rootId` فقط برای تفسیر parent referenceهای ورودی Flat است و برای دسترسی خواندنی به Root لازم نیست.
- `getAllItems` همهٔ آیتم‌های فعلی و بارگذاری‌شده را به‌شکل Flat و Depth-First Preorder می‌دهد.
- `getParentId` برای آیتم Root مقدار `null`، برای فرزند شناسهٔ والد و برای ID ناموجود `undefined` می‌دهد.
- `getAncestors` فقط ID والدها را از Root تا نزدیک‌ترین والد می‌دهد؛ خود آیتم در خروجی نیست.
- `getDescendants` همهٔ نوادگان را به ترتیب Depth-First Preorder می‌دهد.
- `getSiblings` سایر آیتم‌های هم‌والد را به‌جز خود آیتم می‌دهد؛ آیتم‌های Root خواهر/برادر محسوب می‌شوند.
- عمق Root-level برابر صفر است.
- `getSelectedItems` آیتم‌های موجود در selection را به ترتیب Depth-First Preorder می‌دهد؛ ID کنترل‌شدهٔ ناموجود در این خروجی آیتمی ندارد.
- همهٔ متدهای خواندنی فقط دادهٔ حاضر را می‌خوانند و Lazy Load یا Expansion را trigger نمی‌کنند. `getParentId` و `getChildren` برای ID ناموجود `undefined` می‌دهند؛ getterهای دیگر که به وجود آیتم نیاز دارند `ItemNotFoundError` می‌دهند.

## ۷. Expansion

```ts
export interface TreeListExpansionChange<TItem> {
  readonly expandedIds: readonly TreeListItemId[];
  readonly itemId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
  readonly expanded: boolean;
}
```

همهٔ نودها ابتدا بسته‌اند، مگر در `defaultExpandedIds` یا مقدار Controlled خلاف آن آمده باشد. متدهای `expandItem` و `collapseItem` هم‌زمان و با خروجی `void` برای کنترل برنامه‌ای هستند و callback، آرایهٔ کامل IDهای درخواستی را می‌دهد. تغییر واقعی Expansion از طریق `subscribe` و `onExpandedIdsChange` قابل مشاهده است؛ Lazy Loading ممکن است پس از بازگشت `expandItem` به‌صورت async ادامه پیدا کند. ترتیب Expansion این است: Core state نهایی Expansion و در صورت نیاز `loading` را commit می‌کند؛ `onChildrenLoadStart` اجرا می‌شود (خطایش جذب می‌شود)؛ Loader فراخوانی می‌شود؛ `onExpandedIdsChange` اجرا می‌شود؛ سپس subscriberها notification می‌گیرند. خطای callback Expansion از caller همان فراخوانی به‌صورت synchronous propagate می‌شود، اما Loader شروع‌شده را لغو نمی‌کند و subscriberها همچنان مطلع می‌شوند. برای Controlled، درخواست `expandItem` به‌تنهایی load را شروع نمی‌کند؛ load پس از پذیرش درخواست در `setControlledState` شروع می‌شود و آن setter callback Expansion را اجرا نمی‌کند. نودهایی که در state اولیه باز هستند نیز هنگام ساخت load را آغاز می‌کنند. وضعیت Loading/Success/Error از snapshot و callbackهای Lazy قابل مشاهده است. درخواست‌های چندباره برای یک نود درخواست موازی تکراری ایجاد نمی‌کنند. کلیک روی expand control در UI همین رفتار را صدا می‌زند. ID ناموجود `ItemNotFoundError` می‌دهد؛ Disabled بودن مانع Expansion نیست.

## ۸. Selection و Callbackها

```ts
export interface TreeListSelectionChange<TItem> {
  readonly selectedIds: readonly TreeListItemId[];
  readonly addedIds: readonly TreeListItemId[];
  readonly removedIds: readonly TreeListItemId[];
  readonly itemId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
}

export interface TreeList<TItem> {
  selectItem(itemId: TreeListItemId): void;
  deselectItem(itemId: TreeListItemId): void;
}
```

`selectedIds` در callback، کل مجموعهٔ درخواستی پس از اعمال قواعد mode را می‌دهد؛ `addedIds` و `removedIds` delta همان عملیات‌اند. در Cascade چند ID می‌تواند در delta باشد. در Radio با scope `siblings`، انتخاب گروه‌های دیگر در `selectedIds` حفظ می‌شود و در delta نمی‌آید. انتخاب قبلی جایگزین‌شده در `removedIds` می‌آید. ID ناموجود `ItemNotFoundError` می‌دهد. درخواست تغییر مستقیم آیتم Disabled بدون تغییر است و callback تغییر اجرا نمی‌شود؛ استثنا، `deselectItem` برنامه‌ای برای انتخاب موجود در Radio است. `selectItem` و `deselectItem` synchronous هستند: callback selection در همان فراخوانی، پس از commit اجرا می‌شود و خطای آن از همان متد به caller می‌رسد؛ selection commitشده rollback نمی‌شود.

## ۹. Lazy Loading

```ts
export type TreeListChildrenLoadState =
  | { readonly status: 'unloaded' }
  | { readonly status: 'loading' }
  | { readonly status: 'loaded' }
  | { readonly status: 'error'; readonly error: unknown };

export interface LazyLoadingOptions<TItem> {
  hasChildren: (item: TItem) => boolean;
  loadChildren: (item: TItem) => Promise<readonly TItem[]>;
  onChildrenLoadStart?: (
    event: TreeListChildrenLoadEvent<TItem>,
  ) => void;
  onChildrenLoadSuccess?: (
    event: TreeListChildrenLoadSuccessEvent<TItem>,
  ) => void;
  onChildrenLoadError?: (
    event: TreeListChildrenLoadErrorEvent<TItem>,
  ) => void;
}

export type LazyLoadingConfig<TItem> =
  | { hasChildren?: never; loadChildren?: never }
  | LazyLoadingOptions<TItem>;
```

اگر `loadChildren` تنظیم شود، `hasChildren` هم الزامی است. `hasChildren(item) === false` یعنی برای آن آیتم بارگذاری تازه‌ای لازم نیست. در Nested mode، inline children array (حتی آرایهٔ خالی) یعنی فرزندان مشخص و بارگذاری‌شده‌اند؛ مقدار خالی یعنی در آن لحظه فرزندی نیست و مانع loader است، حتی اگر `hasChildren` مقدار true بدهد. مقدار `undefined` یعنی children مشخص نشده‌اند و اگر `hasChildren` true باشد، آن نود واجد lazy loading است.

```ts
export interface TreeListChildrenLoadEvent<TItem> {
  readonly parentId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
}

export interface TreeListChildrenLoadSuccessEvent<TItem>
  extends TreeListChildrenLoadEvent<TItem> {
  readonly children: readonly DeepReadonly<TItem>[];
}

export interface TreeListChildrenLoadErrorEvent<TItem>
  extends TreeListChildrenLoadEvent<TItem> {
  readonly error: unknown;
}

export interface TreeList<TItem> {
  reloadChildren(parentId: TreeListItemId): Promise<void>;
}
```

رفتار بارگذاری:

- وقتی effective expanded state یک نود lazy به true می‌رسد، اگر children آن unloaded باشد `loadChildren(item)` اجرا می‌شود؛ این شامل Expansion اولیه و پذیرش Controlled expansion هم هست.
- Loader در هر دو data mode آرایهٔ فرزندان مستقیم parent درخواست‌شده را می‌دهد. در Nested mode، descendants توکار هر آیتم نیز طبق accessor و قواعد Nested data به‌صورت بازگشتی ingest می‌شوند. در Flat mode، Core فرزندان مستقیم برگشتی را به‌صورت داخلی به parent درخواست‌شده متصل می‌کند؛ فیلد parent آیتم‌ها برای این اتصال بازنویسی نمی‌شود و ممکن است با رابطهٔ داخلی تفاوت داشته باشد. در Flat mode، accessor ورودی `getChildren` وجود ندارد؛ بااین‌حال متد عمومی `tree.getChildren(parentId)` همچنان فرزندان رابطهٔ داخلی Core را برمی‌گرداند. descendants بیشتر باید از طریق بارگذاری همان parentهای داخلی دریافت شوند. نتیجهٔ موفق در ساختار داخلی cache می‌شود. objectهای مصرف‌کننده mutate نمی‌شوند.
- از لحظهٔ ingest اولیه به بعد، ساختار داخلی Core مرجع رابطهٔ پدر/فرزند است. accessor تنظیمی `getChildren(item)` منبع live رابطه نیست؛ برای ingest اولیه/subtree جدید و validation candidate در `updateItem` به‌کار می‌رود. getter عمومی `tree.getChildren(parentId)` همیشه فرزندان مؤثر داخلی را می‌دهد.
- ID تکراری، رابطهٔ داخلی نامعتبر، parent داخلی ناموجود، self-parenting، چرخه یا هر خطای ساختاری دیگر نتیجه را نامعتبر می‌کند؛ Promise با خطای validation رد می‌شود و بارگذاری هیچ تغییر جزئی در ساختار نمی‌گذارد. پس از اعتبارسنجی کامل، ساختار درخت و load state با هم به‌روز می‌شوند. در Flat mode، آیتم‌های مستقیم نتیجه به parent درخواست‌شده متصل‌اند حتی اگر accessor `getParentId(item)` از payload برنامه مقدار دیگری گزارش کند؛ این اختلاف خطا نیست، Core فیلدهای آیتم را تغییر نمی‌دهد و رابطهٔ داخلی معیار عملیات و getterهاست.
- درخواست‌های هم‌زمان یک ID ادغام می‌شوند و همان Promise فعال را استفاده می‌کنند؛ نودهای متفاوت می‌توانند هم‌زمان بارگذاری شوند.
- Expand مجدد یا `reloadChildren` تا پایان درخواست فعال، درخواست موازی نمی‌سازد.
- بستن نود، Disable شدن آن، update یا move درخواست فعال را لغو یا بی‌اعتبار نمی‌کند.
- حذف نود حین بارگذاری درخواست را الزاماً لغو نمی‌کند، ولی نتیجهٔ دیررس آن نادیده گرفته می‌شود.
- Loading و Error فرزندان موفق قبلی را پاک نمی‌کنند. Reload موفق، زیر‌درخت cacheشدهٔ قبلی را جایگزین می‌کند؛ reload ناموفق Promise را با همان خطای loader یا validation رد می‌کند، زیر‌درخت قبلی را حفظ و load state را error می‌کند.
- Reload برای نود ناموجود `ItemNotFoundError` و برای نودی که lazy loading روی آن فعال نیست `InvalidOperationError` می‌دهد.
- اگر `hasChildren` از true به false تغییر کند، فرزندان بارگذاری‌شده حذف نمی‌شوند. تغییر هنگام Loading درخواست فعال را لغو نمی‌کند؛ اگر هنگام بازگشت false باشد درخواست تازه‌ای شروع نمی‌شود.
- پس از reload، selection و expansion نودهایی که در نتیجهٔ جدید هنوز وجود دارند حفظ می‌شوند. Entryهای load state برای descendantهای حذف‌شده پاک می‌شوند و برای IDهای حفظ‌شده باقی می‌مانند؛ نودهای جدید طبق eligibility، entry لازم را می‌گیرند. نودهای جدید بسته و انتخاب‌نشده‌اند، مگر Cascade والد آن‌ها را انتخاب کند. IDهای Uncontrolled نودهای حذف‌شده پاک می‌شوند؛ IDهای Controlled نزد مصرف‌کننده می‌مانند و در UI نادیده گرفته می‌شوند.

`childrenLoadStateById` فقط nodeهای واجد lazy loading یا nodeهایی را شامل می‌شود که در lazy loading شرکت کرده‌اند. Children شناخته‌شده در ورودی (inline در Nested یا رابطهٔ موجود در Flat)، از جمله inline `[]`، به entry نیاز ندارد. در Nested mode، children برابر `undefined` به‌همراه `hasChildren(item) === true` یک entry با وضعیت `unloaded` می‌سازد؛ در Flat mode نیز node بدون فرزند داخلی شناخته‌شده و با `hasChildren(item) === true` همین entry را می‌گیرد. نبود child شناخته‌شده همراه `hasChildren(item) === false` entry نمی‌سازد. شروع load وضعیت را `loading`، موفقیت را `loaded` و شکست را `error` می‌کند.

اگر `hasChildren` پس از ساخت از false به true تغییر کند و child داخلی شناخته‌شده‌ای وجود نداشته باشد (در Nested، children همچنان `undefined` باشد)، entry با وضعیت `unloaded` ساخته می‌شود. از true به false، entry صرفاً unloaded حذف می‌شود چون node دیگر واجد load نیست؛ request در حال اجرا لغو نمی‌شود و با پایان به `loaded` یا `error` می‌رسد. Entryهای `loaded` یا `error` برای nodeهایی که قبلاً در load شرکت کرده‌اند حفظ می‌شوند و تغییر `hasChildren` فرزندان موجود را حذف نمی‌کند.

Callbackهای start/success/error فقط پس از commit تغییر state اجرا می‌شوند. اگر `loadChildren` یا validation نتیجه شکست بخورد، load state به `error` می‌رود و زیر‌درخت قبلی حفظ می‌شود. سپس `onChildrenLoadError` اجرا می‌شود و Promise بارگذاری با خطای اصلی Loader یا Validation reject می‌شود. خطای پرتاب‌شده از هر Lazy Loading callback (start/success/error) توسط Core جذب و نادیده گرفته می‌شود: نتیجهٔ load را عوض نمی‌کند و در این نسخه کانال گزارش جداگانه‌ای ندارد. پرتاب synchronous خود `loadChildren` نیز مانند Promise rejected به مسیر خطای Loader می‌رود. بنابراین خطای `onChildrenLoadError` خطای اصلی Promise را نمی‌پوشاند و هیچ callback exceptionای state commitشده را rollback نمی‌کند.

## ۱۰. CRUD و جابه‌جایی

```ts
export interface TreeList<TItem> {
  addItem(
    item: TItem,
    parentId?: TreeListItemId | null,
    index?: number,
  ): DeepReadonly<TItem>;
  updateItem(
    itemId: TreeListItemId,
    updates: Partial<TItem>,
  ): DeepReadonly<TItem>;
  removeItem(itemId: TreeListItemId): readonly DeepReadonly<TItem>[];
  moveItem(
    itemId: TreeListItemId,
    newParentId?: TreeListItemId | null,
    index?: number,
  ): DeepReadonly<TItem>;
}
```

### addItem

- بدون `parentId` یا با `null` به Root اضافه می‌شود؛ با ID والد به فرزندان مستقیم آن می‌رود. در Flat mode، `rootId` مجازی نیز برای مشخص‌کردن Root پذیرفته است. در Flat `addItem`، `parentId` آرگومان مرجع placement و validation است؛ مقدار بازگردانده‌شده از accessor `getParentId(item)` placement را عوض نمی‌کند و Core فیلد parent payload را بازنویسی نمی‌کند. Root آیتم واقعی نیست و هیچ ID واقعی نباید با `rootId` تداخل داشته باشد.
- بدون `index` به انتهای فرزندان می‌رود. `index` عدد صحیح و `0 <= index <= تعداد فعلی فرزندان` است؛ index نامعتبر خودکار clamp نمی‌شود و `InvalidOperationError` می‌دهد.
- والد ناموجود `InvalidParentError` و ID تکراری `DuplicateIdError` می‌دهد.
- آیتم اضافه‌شده به‌صورت `DeepReadonly<TItem>` بازگردانده می‌شود.
- افزودن به والد lazy که children آن هنوز بارگذاری نشده یا loading است `InvalidOperationError` می‌دهد؛ به والد دارای فرزندان بارگذاری‌شده مجاز است.
- در Nested mode، subtree توکار آیتم جدید با `getChildren` خوانده و وارد می‌شود. در Flat mode parent داخلی با آرگومان `parentId` تعیین می‌شود.
- عملیات atomic است. state تغییر می‌کند و subscriberها پس از موفقیت مطلع می‌شوند.

### updateItem

- فقط اطلاعات همان آیتم با Shallow Merge تغییر می‌کند و روابط والد/فرزندی موجود حفظ می‌شود. `updateItem` نمی‌تواند فرزندان را اضافه، حذف، جایگزین یا جابه‌جا کند؛ تغییر ساختار فقط با `addItem`, `removeItem` و `moveItem` انجام می‌شود.
- در Nested mode، Core child relationship حاصل از accessor پیکربندی‌شده (پیش‌فرض `children`) را هنگام ingest اولیه و ingest subtree جدید می‌گیرد. پس از ingest رابطهٔ داخلی مرجع است و accessor برای live reads یا نگهداری relationship فراخوانی نمی‌شود. هنگام `updateItem`، accessor فقط برای اعتبارسنجی candidate نسبت به child ID sequence فعلی اجرا می‌شود؛ اگر توالی تغییر کند، `InvalidOperationError` می‌دهد؛ اگر دقیقاً یکسان باشد، update مجاز است و رابطهٔ داخلی/زیرشاخه‌های Core تغییر نمی‌کنند. هیچ descendant از property آپدیت‌شده دوباره ingest نمی‌شود.
- در Flat mode، رابطهٔ داخلی پدر/فرزند مرجع است و `updateItem` آن را تغییر نمی‌دهد، حتی اگر payload فیلد parent برنامه را عوض کند.
- Core نام property نگهدارندهٔ ID را فرض نمی‌کند. پس از Shallow Merge، `getItemId` روی آیتم حاصل اجرا می‌شود؛ اگر ID حاصل با ID اصلی فرق داشته باشد، `InvalidOperationError` داده می‌شود و هیچ تغییری commit نمی‌شود. اگر ID یکسان بماند، update مجاز است. برای تغییر ID، آیتم را حذف و دوباره اضافه کنید.
- دادهٔ ناسازگار با `getItemId` یا ساختار مورد انتظار خطا می‌دهد و هیچ بخشی از state را تغییر نمی‌دهد.
- تغییر Disabled انتخاب قبلی را حذف نمی‌کند.
- تغییر `hasChildren` یا payload در حین Loading درخواست فعال را لغو نمی‌کند.
- اگر Shallow Merge هیچ تغییری ندهد، عملیات موفق بدون تغییر است و callback تغییر اجرا نمی‌شود.
- آیتم به‌روزشده به‌صورت `DeepReadonly<TItem>` بازگردانده می‌شود.

### removeItem

- آیتم و تمام subtree آن حذف می‌شوند. خروجی، آیتم‌های حذف‌شده در ترتیب Depth-First Preorder است.
- ID ناموجود `ItemNotFoundError` می‌دهد.
- در Uncontrolled، selection و expansion تمام IDهای حذف‌شده پاک می‌شوند. Controlled arrays mutate نمی‌شوند و ID ناموجود فقط در UI نادیده گرفته می‌شود.
- نتیجهٔ Lazy Load مربوط به نودی که حذف شده پس از بازگشت کنار گذاشته می‌شود.
- Entryهای `childrenLoadStateById` برای تمام نودهای حذف‌شده پاک می‌شوند؛ load state دیررسِ نتیجهٔ نودی که دیگر وجود ندارد دوباره ثبت نمی‌شود.

### moveItem

- آیتم به همراه تمام subtree منتقل می‌شود. حذف `newParentId` یا `null` یعنی Root؛ در Flat mode می‌توان `rootId` مجازی را نیز داد.
- والد ناموجود `InvalidParentError` و انتقال زیر یکی از descendants خود `CircularReferenceError` می‌دهد.
- بدون index به انتهای فرزندان مقصد می‌رود. index موقعیت نهایی در لیست مقصد است و باید عدد صحیح در بازهٔ `0..تعداد فعلی فرزندان مقصد` باشد؛ در جابه‌جایی داخل همان parent، شمارش پس از خارج‌کردن آیتم از موقعیت فعلی انجام می‌شود. مقدار نامعتبر `InvalidOperationError` می‌دهد.
- انتقال به همان parent و موقعیت، بدون تغییر موفق است و callbackی اجرا نمی‌شود.
- selection و expansion کل subtree حفظ می‌شود. Cascade پس از Move دوباره محاسبه نمی‌شود.
- درخواست Lazy Load فعال با Move ادامه می‌یابد و نتیجه زیر همان node در parent جدید ثبت می‌شود.
- تمام عملیات ساختاری atomic هستند.
- آیتم منتقل‌شده به‌صورت `DeepReadonly<TItem>` بازگردانده می‌شود.

## ۱۱. Traversal

```ts
export type TreeListTraversalCallback<TItem> = (
  item: DeepReadonly<TItem>,
  depth: number,
  parentId: TreeListItemId | null,
) => unknown;

export interface TreeList<TItem> {
  traverse(callback: TreeListTraversalCallback<TItem>): void;
}
```

تنها Depth-First Preorder پشتیبانی می‌شود. Postorder و Breadth-First خارج از محدوده‌اند. `depth` برای Root برابر صفر و `parentId` آن `null` است. `traverse` فقط داده‌هایی را می‌بیند که هنگام شروع در Core بارگذاری شده‌اند؛ باعث Expand یا Lazy Load نمی‌شود. فرزندها با ترتیب ذخیره‌شده پیمایش می‌شوند. فقط بازگشت دقیق `false` پیمایش را متوقف می‌کند؛ هر مقدار دیگر ادامه می‌دهد. traversal از snapshot روابط لحظهٔ شروع استفاده می‌کند، پس تغییر ساختار در callback روی همین پیمایش اثر ندارد و در پیمایش بعدی دیده می‌شود.

## ۱۲. UI و تعامل

```ts
export interface TreeListRenderContext<TItem> {
  readonly itemId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
  readonly depth: number;
  readonly expanded: boolean;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly loadState: TreeListChildrenLoadState | undefined;
}

export interface TreeListUIClassNames {
  root?: string;
  item?: string;
  row?: string;
  group?: string;
  expandControl?: string;
  selectionControl?: string;
  label?: string;
  status?: string;
}

export interface TreeListUIOptions<TItem> {
  ariaLabel: string;
  getItemLabel: (item: DeepReadonly<TItem>) => string;
  dir?: 'ltr' | 'rtl' | 'auto';
  classNames?: TreeListUIClassNames;
  renderItem?: (item: DeepReadonly<TItem>, context: TreeListRenderContext<TItem>) => Node | string;
  onItemClick?: (event: { readonly itemId: TreeListItemId; readonly item: DeepReadonly<TItem> }) => void;
  onError?: (error: unknown) => void;
}

export interface MountedTreeList {
  destroy(): void;
}

export declare function mountTreeList<TItem>(
  container: HTMLElement,
  tree: TreeList<TItem>,
  options: TreeListUIOptions<TItem>,
): MountedTreeList;
```

`Node` و `HTMLElement` فقط در subpath UI ظاهر می‌شوند؛ Core هیچ DOM typeای ندارد. `renderItem(item, context)` محتوای آیتم را می‌سازد، نه کنترل‌های expand/selection. UI پیش‌فرض Keyboard Navigation و ARIA را انجام می‌دهد؛ `ariaLabel`, `getItemLabel` و `dir` ورودی‌های دسترس‌پذیری‌اند. CSS theme با stylesheet UI و متغیرهای `--tree-list-*` سفارشی می‌شود.

قواعد تعامل:

- اگر `selection: false` باشد و `onItemClick` تعریف نشده باشد، کلیک روی محتوای ردیف Expansion را toggle می‌کند.
- اگر `onItemClick` تعریف شده باشد، کلیک روی محتوای آیتم فقط callback را اجرا می‌کند و رفتار پیش‌فرض row expansion را متوقف می‌کند.
- با Checkbox یا Radio، کلیک روی محتوای آیتم رفتار پیش‌فرض selection یا expansion ندارد.
- کنترل selection فقط انتخاب و کنترل expansion فقط باز/بسته‌شدن را تغییر می‌دهد.
- کنترل‌های selection و expansion، `onItemClick` را اجرا نمی‌کنند.
- کلیک روی Radio انتخاب‌شده، آن را deselect نمی‌کند.

Core با `getInteractionMetadata()` تنظیم مؤثر و نرمال‌شدهٔ Selection را به‌صورت فقط‌خواندنی برمی‌گرداند. `isItemDisabled(id)` از predicate موجود استفاده می‌کند و برای ID ناموجود خطای `ItemNotFoundError` می‌دهد. متد `getChildIds(null)` شناسه‌های Root را برمی‌گرداند و برای parent ناموجود `undefined` می‌دهد. خروجی کپی است. در مرحلهٔ ۶D، `mountTreeList` ساختار قابل مشاهده و محتوای آیتم‌ها را رندر می‌کند و با تغییر Core به‌روز می‌شود. کنترل‌های انتخاب و Expansion و ناوبری صفحه‌کلید در مراحل بعد پیاده‌سازی می‌شوند. گزینهٔ `onError` برای گزارش خطاهای UI با fallback به `console.error` در نظر گرفته شده است. stylesheet اختیاری از مسیر `tree-list/ui/style.css` در دسترس است.

### CSS و Theme

برای بارگذاری سبک پیش‌فرض، `tree-list/ui/style.css` را در برنامه وارد کنید. ریشهٔ هر View کلاس `tree-list` دارد. کلاس‌های داده‌شده در `classNames` به کلاس‌های پیش‌فرض اضافه می‌شوند. کلاس‌های داخلی `tree-list__item`، `tree-list__row`، `tree-list__group`، `tree-list__expand-control`، `tree-list__selection-control`، `tree-list__label` و `tree-list__status` هستند.

در نبود ویژگی `data-tree-list-theme` روی ریشه، ترجیح سیستم اعمال می‌شود. برای انتخاب صریح، مقدار `light` یا `dark` را روی همان ریشه تنظیم کنید.

متغیرهای قابل بازنویسی روی ریشه

| حوزه | متغیرها |
|---|---|
| متن و سطح | `--tree-list-text`، `--tree-list-muted`، `--tree-list-bg`، `--tree-list-hover-bg`، `--tree-list-selected-bg` |
| وضعیت و حاشیه | `--tree-list-border`، `--tree-list-focus`، `--tree-list-accent`، `--tree-list-disabled`، `--tree-list-error`، `--tree-list-error-bg` |
| اندازه و فاصله | `--tree-list-indent`، `--tree-list-row-height`، `--tree-list-control-size`، `--tree-list-input-size`، `--tree-list-gap`، `--tree-list-padding`، `--tree-list-radius` |
| فوکوس | `--tree-list-focus-width`، `--tree-list-focus-offset` |

## ۱۳. Callbackها، snapshot و Atomicity

ترتیب هر operation تغییردهنده چنین است: اعتبارسنجی، commit اتمیک state نهایی و اثرهای داخلی، اجرای callbackهای عمومی، سپس notification به snapshot subscriberها. در Expansion که load را شروع می‌کند، commit شامل expanded state و `loading` است؛ `onChildrenLoadStart` بعد از commit اجرا می‌شود، سپس Loader فراخوانی می‌شود، بعد `onExpandedIdsChange` و در پایان subscriberها. خطای Lazy callback جذب می‌شود. callback عمومی synchronous است؛ خطایش پس از commit نگه داشته می‌شود تا subscriber snapshot کامل اجرا شود، سپس به caller می‌رسد و state را rollback نمی‌کند. اگر هم callback و هم subscriber خطا دهند، `AggregateError` هر دو نوع را در بر می‌گیرد. خطاهای subscriberها همیشه پس از اجرای تمام listenerهای snapshot در `AggregateError` گزارش می‌شوند. Controlled expansion request که هنوز با `setControlledState` پذیرفته نشده، commit یا load ایجاد نمی‌کند؛ خود setter commit می‌کند و subscribers را خبر می‌دهد، اما callback Expansion را تکرار نمی‌کند.

در پایان Lazy Load نیز ابتدا نتیجه اعتبارسنجی می‌شود؛ موفقیت، ساختار درخت و load state را اتمیک commit می‌کند و شکست، `error` را commit کرده زیر‌درخت قبلی را حفظ می‌کند. سپس callback مربوط به success/error اجرا می‌شود (خطایش جذب می‌شود)، subscriberها notification می‌گیرند و Promise بر اساس نتیجهٔ اصلی Loader یا Validation resolve/reject می‌شود. خطای Lazy callback نتیجهٔ Promise را عوض نمی‌کند. عملیات ناموفق یا no-op موفق notificationی ندارد؛ controlled request به‌تنهایی چون state را تغییر نداده subscription notification نمی‌دهد.

آرایه‌های ID در state و callback برای آیتم‌های موجود با ترتیب Depth-First Preorder ارائه می‌شوند. IDهای Controlled مربوط به آیتم‌های حذف‌شده در ورودی مالک باقی می‌مانند، در درخت فعلی جایگاهی ندارند و UI آن‌ها را نادیده می‌گیرد. در snapshot و payload callback، این IDهای stale پس از IDهای موجود و با ترتیب نسبی ورودی Controlled نمایش داده می‌شوند؛ این نمایش Core را مجاز به تغییر آرایهٔ مصرف‌کننده نمی‌کند. Callback، مجموعهٔ کامل درخواستی را با این تمایز گزارش می‌کند؛ `addedIds` و `removedIds` فقط delta membership همان درخواست هستند: IDهای موجود به ترتیب DFS و IDهای stale به ترتیب نسبی ورودی Controlled. داده‌های ساختاری callbackها Readonly هستند و تغییرشان نمی‌تواند relationship داخلی را تغییر دهد. `getState()` فقط `rootIds`, `expandedIds`, `selectedIds`, و load-state map دارد؛ ساختار کامل از getterها خوانده می‌شود.

هر عملیات تغییردهنده atomic است: اعتبارسنجی پیش از commit انجام می‌شود، و در خطا هیچ تغییر ناقصی در ساختار، selection، expansion یا cache باقی نمی‌ماند. Snapshotهای state مستقل‌اند؛ تغییر container خروجی روی Core اثر ندارد. Core objectهای application را mutate نمی‌کند.

## ۱۴. خطاها

```ts
export class TreeListError extends Error {}
export class ConfigurationError extends TreeListError {}
export class DuplicateIdError extends TreeListError {}
export class ItemNotFoundError extends TreeListError {}
export class InvalidParentError extends TreeListError {}
export class CircularReferenceError extends TreeListError {}
export class InvalidOperationError extends TreeListError {}
```

| خطا | مفهوم و شرایط | نمونهٔ کاربرد |
|---|---|---|
| `TreeListError` | Base class همهٔ خطاهای شناخته‌شدهٔ کتابخانه؛ برای catch عمومی. | `try { tree.getItem(id); } catch (error) { if (error instanceof TreeListError) { /* خطای کتابخانه */ } }` |
| `ConfigurationError` | ترکیب optionها یا runtime value نامعتبر، از جمله selection نادرست، ارائهٔ هم‌زمان controlled و default IDs، ID اولیهٔ ناموجود در Selection یا Expansion، بیش از یک انتخاب در scope مربوط به Radio یا تداخل `rootId` با ID واقعی. | ساخت درخت با `selection: false` و `selectedIds` هم‌زمان. |
| `DuplicateIdError` | ID آیتم تکراری در construction، add یا نتیجهٔ Lazy Load. | `tree.addItem({ id: existingId, name: 'Duplicate' });` |
| `ItemNotFoundError` | متدی که وجود آیتم لازم دارد با ID ناموجود فراخوانی شده است. | `tree.removeItem(missingId);` |
| `InvalidParentError` | parent لازم وجود ندارد یا برای ساختار موردنظر مجاز نیست. | `tree.addItem(item, missingParentId);` |
| `CircularReferenceError` | ورودی اولیه، subtree جدید یا move چرخه می‌سازد. | `tree.moveItem('parent', 'its-descendant');` |
| `InvalidOperationError` | index/operation ناسازگار، تغییر ID در update، add به lazy parent هنوز بارگذاری‌نشده/loading، reload غیر-lazy یا ارسال فیلد Uncontrolled به `setControlledState`. | در مدلی با `getItemId: item => item.key`، `tree.updateItem(id, { key: anotherKey });` |

همهٔ این classها مستقیماً از `TreeListError` ارث می‌برند. خطای خود `loadChildren` در load state و `onChildrenLoadError` با همان `unknown` ثبت می‌شود؛ خطای validation نتیجهٔ loader به خطای اختصاصی مناسب تبدیل می‌شود. خطاهای Lazy Loading callbackها جذب می‌شوند تا Promise نتیجهٔ Loader/Validation را حفظ کند؛ خطای callbackهای دیگر rollback ایجاد نمی‌کند و طبق قرارداد بخش Callbackها گزارش می‌شود.

## ۱۵. TypeScript API مرجع یکجا

این بخش ترکیب typeهای عمومی پیشنهادی را نشان می‌دهد؛ در مرحلهٔ طراحی هیچ‌یک به فایل‌های سورس اضافه نشده‌اند.

```ts
export type TreeListItemId = string | number;

export type DeepReadonly<T> = T extends (...args: infer TArgs) => infer TResult
  ? (...args: TArgs) => TResult
  : T extends readonly (infer TItem)[]
    ? readonly DeepReadonly<TItem>[]
    : T extends object
      ? { readonly [TKey in keyof T]: DeepReadonly<T[TKey]> }
      : T;

export type TreeListSelectionMode =
  | { readonly type: 'none' }
  | { readonly type: 'checkbox'; readonly mode: 'independent' | 'cascade' }
  | { readonly type: 'radio'; readonly scope: 'tree' | 'siblings' };

export interface TreeListInteractionMetadata {
  readonly selection: TreeListSelectionMode;
}

export type TreeSelectionOptions =
  | false
  | { type: 'checkbox'; mode?: 'independent' | 'cascade' }
  | { type: 'radio'; scope?: 'siblings' | 'tree' };

export interface TreeListBaseOptions<TItem> {
  items: readonly TItem[];
  getItemId: (item: TItem) => TreeListItemId;
}

export type NestedDataOptions<TItem> = {
  getParentId?: never;
  rootId?: never;
} & (
  TItem extends { children?: readonly unknown[] }
    ? { getChildren?: (item: TItem) => readonly TItem[] | undefined }
    : { getChildren: (item: TItem) => readonly TItem[] | undefined }
);

export interface FlatDataOptions<TItem> {
  getParentId: (item: TItem) => TreeListItemId | null | undefined;
  getChildren?: never;
  rootId?: TreeListItemId;
}

export interface TreeListStateOptions<TItem> {
  selection?: TreeSelectionOptions;
  isItemDisabled?: (item: TItem) => boolean;
  defaultSelectedIds?: readonly TreeListItemId[];
  selectedIds?: readonly TreeListItemId[];
  defaultExpandedIds?: readonly TreeListItemId[];
  expandedIds?: readonly TreeListItemId[];
  onSelectedIdsChange?: (event: TreeListSelectionChange<TItem>) => void;
  onExpandedIdsChange?: (event: TreeListExpansionChange<TItem>) => void;
}

export interface LazyLoadingOptions<TItem> {
  hasChildren: (item: TItem) => boolean;
  loadChildren: (item: TItem) => Promise<readonly TItem[]>;
  onChildrenLoadStart?: (event: TreeListChildrenLoadEvent<TItem>) => void;
  onChildrenLoadSuccess?: (
    event: TreeListChildrenLoadSuccessEvent<TItem>,
  ) => void;
  onChildrenLoadError?: (event: TreeListChildrenLoadErrorEvent<TItem>) => void;
}

export type LazyLoadingConfig<TItem> =
  | { hasChildren?: never; loadChildren?: never }
  | LazyLoadingOptions<TItem>;

export type TreeListOptions<TItem> = TreeListBaseOptions<TItem> &
  (NestedDataOptions<TItem> | FlatDataOptions<TItem>) &
  TreeListStateOptions<TItem> &
  LazyLoadingConfig<TItem>;

export interface TreeListControlledState {
  selectedIds?: readonly TreeListItemId[];
  expandedIds?: readonly TreeListItemId[];
}

export interface TreeListSelectionChange<TItem> {
  readonly selectedIds: readonly TreeListItemId[];
  readonly addedIds: readonly TreeListItemId[];
  readonly removedIds: readonly TreeListItemId[];
  readonly itemId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
}

export interface TreeListExpansionChange<TItem> {
  readonly expandedIds: readonly TreeListItemId[];
  readonly itemId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
  readonly expanded: boolean;
}

export type TreeListChildrenLoadState =
  | { readonly status: 'unloaded' }
  | { readonly status: 'loading' }
  | { readonly status: 'loaded' }
  | { readonly status: 'error'; readonly error: unknown };

export interface TreeListChildrenLoadEvent<TItem> {
  readonly parentId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
}

export interface TreeListChildrenLoadSuccessEvent<TItem>
  extends TreeListChildrenLoadEvent<TItem> {
  readonly children: readonly DeepReadonly<TItem>[];
}

export interface TreeListChildrenLoadErrorEvent<TItem>
  extends TreeListChildrenLoadEvent<TItem> {
  readonly error: unknown;
}

export type TreeListTraversalCallback<TItem> = (
  item: DeepReadonly<TItem>,
  depth: number,
  parentId: TreeListItemId | null,
) => unknown;

export interface TreeListRenderContext<TItem> {
  readonly itemId: TreeListItemId;
  readonly item: DeepReadonly<TItem>;
  readonly depth: number;
  readonly expanded: boolean;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly loadState: TreeListChildrenLoadState | undefined;
}

export interface TreeListUIClassNames {
  root?: string;
  item?: string;
  row?: string;
  group?: string;
  expandControl?: string;
  selectionControl?: string;
  label?: string;
  status?: string;
}

export interface TreeListUIOptions<TItem> {
  ariaLabel: string;
  getItemLabel: (item: DeepReadonly<TItem>) => string;
  dir?: 'ltr' | 'rtl' | 'auto';
  classNames?: TreeListUIClassNames;
  renderItem?: (item: DeepReadonly<TItem>, context: TreeListRenderContext<TItem>) => Node | string;
  onItemClick?: (event: { readonly itemId: TreeListItemId; readonly item: DeepReadonly<TItem> }) => void;
  onError?: (error: unknown) => void;
}

export interface MountedTreeList {
  destroy(): void;
}

export class TreeListError extends Error {}
export class ConfigurationError extends TreeListError {}
export class DuplicateIdError extends TreeListError {}
export class ItemNotFoundError extends TreeListError {}
export class InvalidParentError extends TreeListError {}
export class CircularReferenceError extends TreeListError {}
export class InvalidOperationError extends TreeListError {}

export interface TreeListState {
  readonly rootIds: readonly TreeListItemId[];
  readonly expandedIds: readonly TreeListItemId[];
  readonly selectedIds: readonly TreeListItemId[];
  readonly childrenLoadStateById: ReadonlyMap<
    TreeListItemId,
    TreeListChildrenLoadState
  >;
}

export interface TreeList<TItem> {
  getInteractionMetadata(): TreeListInteractionMetadata;
  isItemDisabled(itemId: TreeListItemId): boolean;
  getState(): TreeListState;
  getItem(itemId: TreeListItemId): DeepReadonly<TItem>;
  getChildIds(parentId: TreeListItemId | null): readonly TreeListItemId[] | undefined;
  getChildren(parentId: TreeListItemId | null): readonly DeepReadonly<TItem>[] | undefined;
  getAllItems(): readonly DeepReadonly<TItem>[];
  getParentId(itemId: TreeListItemId): TreeListItemId | null | undefined;
  getAncestors(itemId: TreeListItemId): readonly TreeListItemId[];
  getDescendants(itemId: TreeListItemId): readonly DeepReadonly<TItem>[];
  getSiblings(itemId: TreeListItemId): readonly DeepReadonly<TItem>[];
  getDepth(itemId: TreeListItemId): number;
  getSelectedItems(): readonly DeepReadonly<TItem>[];
  traverse(callback: TreeListTraversalCallback<TItem>): void;
  expandItem(itemId: TreeListItemId): void;
  collapseItem(itemId: TreeListItemId): void;
  selectItem(itemId: TreeListItemId): void;
  deselectItem(itemId: TreeListItemId): void;
  setControlledState(state: TreeListControlledState): void;
  subscribe(listener: () => void): () => void;
  addItem(item: TItem, parentId?: TreeListItemId | null, index?: number): DeepReadonly<TItem>;
  updateItem(itemId: TreeListItemId, updates: Partial<TItem>): DeepReadonly<TItem>;
  removeItem(itemId: TreeListItemId): readonly DeepReadonly<TItem>[];
  moveItem(
    itemId: TreeListItemId,
    newParentId?: TreeListItemId | null,
    index?: number,
  ): DeepReadonly<TItem>;
  reloadChildren(parentId: TreeListItemId): Promise<void>;
}

export declare function createTreeList<TItem>(
  options: TreeListOptions<TItem>,
): TreeList<TItem>;

export declare function mountTreeList<TItem>(
  container: HTMLElement,
  tree: TreeList<TItem>,
  options: TreeListUIOptions<TItem>,
): MountedTreeList;
```

## ۱۶. مثال‌ها

### Nested و Cascade

```ts
interface Department {
  id: string;
  name: string;
  disabled?: boolean;
  children?: readonly Department[];
}

const tree = createTreeList<Department>({
  items: departments,
  getItemId: (item) => item.id,
  selection: { type: 'checkbox', mode: 'cascade' },
  defaultSelectedIds: ['engineering'],
  defaultExpandedIds: ['engineering'],
  isItemDisabled: (item) => item.disabled === true,
  onSelectedIdsChange: ({ selectedIds, addedIds, removedIds }) => {
    console.log({ selectedIds, addedIds, removedIds });
  },
});

tree.addItem({ id: 'platform', name: 'Platform' }, 'engineering');
tree.moveItem('platform', undefined, 0);
```

### Flat Data

```ts
interface FlatDepartment {
  id: number;
  parent: number | null;
  name: string;
}

const flatTree = createTreeList<FlatDepartment>({
  items: flatDepartments,
  getItemId: (item) => item.id,
  getParentId: (item) => item.parent,
  rootId: -1,
  selection: { type: 'radio' }, // scope پیش‌فرض tree است.
});

const ancestors = flatTree.getAncestors(12);
const ordered = flatTree.getAllItems();
const roots = flatTree.getChildren(null) ?? [];
```

### Radio با scope برابر siblings

```ts
interface RadioItem {
  id: string;
  children?: readonly RadioItem[];
}

const items: readonly RadioItem[] = [
  { id: 'p1', children: [{ id: 'a' }, { id: 'b' }] },
  { id: 'p2', children: [{ id: 'c' }, { id: 'd' }] },
];

let requestedIds: readonly TreeListItemId[] = [];
const radio = createTreeList<RadioItem>({
  items,
  getItemId: (item) => item.id,
  selection: { type: 'radio', scope: 'siblings' },
  selectedIds: ['a', 'c'],
  onSelectedIdsChange: ({ selectedIds }) => { requestedIds = selectedIds; },
});

radio.selectItem('b');
// requestedIds برابر ['b', 'c'] است.
// در callback مربوط به selectItem:
// addedIds برابر ['b'] و removedIds برابر ['a'] است.

radio.setControlledState({ selectedIds: requestedIds });
// وضعیت Controlled با مقدار درخواستی هماهنگ می‌شود.
// callback دیگری اجرا نمی‌شود.

radio.setControlledState({ selectedIds: ['a', 'b'] });
// خطای ConfigurationError؛ چون a و b هم‌گروه هستند.
```

همین قاعده برای `defaultSelectedIds` نیز برقرار است. انتخاب `a` و `c` معتبر است، زیرا parent مشترک ندارند.

### Controlled state

```ts
let selectedIds: readonly TreeListItemId[] = [];
let expandedIds: readonly TreeListItemId[] = [];
let controlledTree: TreeList<Department> | undefined;

controlledTree = createTreeList<Department>({
  items: departments,
  getItemId: (item) => item.id,
  selectedIds,
  expandedIds,
  onSelectedIdsChange: ({ selectedIds: next }) => {
    selectedIds = next;
    controlledTree?.setControlledState({ selectedIds });
  },
  onExpandedIdsChange: ({ expandedIds: next }) => {
    expandedIds = next;
    controlledTree?.setControlledState({ expandedIds });
  },
});
```

### Lazy Loading و UI

```ts
interface Category {
  id: string;
  name: string;
  hasChildren: boolean;
}

const lazyTree = createTreeList<Category>({
  items: categories,
  getItemId: (item) => item.id,
  getChildren: () => undefined,
  hasChildren: (item) => item.hasChildren,
  loadChildren: async (item) => fetchChildren(item.id),
  onChildrenLoadError: ({ parentId, error }) => {
    console.error('Could not load', parentId, error);
  },
});

const view = mountTreeList(container, lazyTree, {
  ariaLabel: 'Categories',
  getItemLabel: (item) => item.name,
  dir: 'auto',
  renderItem: (item) => item.name,
  onItemClick: ({ item }) => console.log(item.id),
});

await lazyTree.reloadChildren('hardware');
view.destroy();
```

## ۱۷. خارج از محدوده نسخهٔ اول

Search، Filtering، Indeterminate State، Drag & Drop، Virtualization، List/Grid/File Explorer/Column View، Context Menu و Adapterهای React/Vue در API نسخهٔ اول حضور ندارند.

## ۱۸. تصمیم‌های نهایی

### تصمیم‌های تثبیت‌شده

- Tree View تنها محصول این package است.
- Nested Data روش پیش‌فرض است؛ Flat با `getParentId` فعال می‌شود و با accessor ورودی `getChildren` جمع نمی‌شود.
- `TreeListState` فقط state تعاملی و load state را نگه می‌دارد؛ ساختار از getterها خوانده می‌شود.
- Root-level با `getParentId(id) === null` شناخته می‌شود؛ `isRoot` جدا لازم نیست.
- `getChildren(null)` روش مشترک دریافت فرزندان مستقیم Root در هر دو data mode است؛ `rootId` فقط برای تفسیر ورودی Flat است.
- `getDepth` جایگزین `getLevel` است.
- traversal فقط DFS Preorder روی دادهٔ بارگذاری‌شده است.
- فرزندان پیش از parent در Flat input مجازند؛ ترتیب خواهر/برادرهای ورودی حفظ می‌شود.
- Controlled بودن selection و expansion مستقل است؛ داده در نسخهٔ اول توسط instance نگهداری و با CRUD عوض می‌شود.
- Lazy loading هم‌زمان duplicate ندارد، cache می‌شود، خطا و retry دارد و فرزندان قبلی را تا موفقیت refresh حفظ می‌کند.
- در Flat lazy loading، فرزندان مستقیم به‌صورت داخلی به parent درخواست‌شده متصل می‌شوند و payload برنامه بازنویسی نمی‌شود.
- تمام خروجی‌های item از جمله خروجی mutationها `DeepReadonly<TItem>` هستند؛ این قرارداد compile-time است.
- Notificationهای `subscribe` از snapshot listenerهای ابتدای dispatch استفاده می‌کنند؛ unsubscribe حین dispatch فقط برای notification بعدی اعمال می‌شود. تمام listenerهای snapshot اجرا می‌شوند و خطاهایشان پس از dispatch در یک `AggregateError` به caller می‌رسند، بدون rollback.
- در خطای Loader یا validation، `onChildrenLoadError` خطای جداگانه‌ای ایجاد نمی‌کند که Promise اصلی را عوض کند؛ Promise با خطای اصلی reject می‌شود و زیر‌درخت قبلی حفظ می‌شود.
- UI و DOM types فقط در subpath UI هستند؛ Core framework و DOM-free می‌ماند.
- در Radio با scope برابر `siblings`، هر گروه از آیتم‌های هم‌والد حداکثر یک انتخاب دارد و گروه‌های متفاوت می‌توانند هم‌زمان انتخاب داشته باشند.
- Disabled بودن مانع تغییر مستقیم selection در runtime است، اما انتخاب اولیهٔ صریح در Checkbox/Independent و Radio معتبر است؛ در Checkbox/Cascade، نود Disabled و زیر‌درخت آن از گسترش انتخاب اولیه مستثنا هستند.
