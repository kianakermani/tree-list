# معماری Tree List

## هدف و مرز لایه‌ها

Tree List یک کتابخانهٔ TypeScript برای داده‌های سلسله‌مراتبی است. API عمومی در [راهنمای API](api-design.md) توضیح داده شده است.

- **Core (`src/core/`)** مدل درخت، اعتبارسنجی، خواندن و تغییر داده، Selection، Expansion و Lazy Loading را مدیریت می‌کند. این لایه به DOM یا فریم‌ورک وابسته نیست.
- **Types (`src/types/`)** قراردادهای داده و وضعیت مشترک را نگه می‌دارد.
- **UI (`src/ui/`)** با DOM، رویدادهای صفحه‌کلید، ARIA و CSS کار می‌کند. وضعیت تعاملی از Core خوانده می‌شود و عملیات از طریق API آن انجام می‌گیرند.
- **Tests (`tests/`)** شامل تست‌های Core در Node، تست‌های UI در jsdom و fixtureهای مصرف‌کنندهٔ TypeScript است.
- **Demo (`demo/`)** دو نمونهٔ مستقل را با exportهای عمومی بسته اجرا می‌کند.

جهت وابستگی از UI به API و typeهای Core است. Core هیچ import از UI ندارد. Adapterهای React و Vue در نسخهٔ فعلی ارائه نمی‌شوند.

## Build و خروجی بسته

`src/index.ts` ورودی Core و `src/ui/index.ts` ورودی UI است. مسیر `tree-list/ui/style.css` به stylesheet خروجی اشاره می‌کند.

TypeScript با تنظیمات strict بررسی و declarationهای `dist/types/` را تولید می‌کند. اسکریپت `emit-cjs-declarations.mjs` گراف متناظر CommonJS را با پسوند `.d.cts` در `dist/types-cjs/` می‌سازد. شرط‌های import و require در `package.json` به declarationهای متناظر اشاره می‌کنند.

esbuild خروجی‌های ESM و CommonJS هر دو ورودی را می‌سازد. `scripts/clean.mjs` خروجی قبلی را پاک می‌کند و `copy-ui-css.mjs` stylesheet را کپی می‌کند. فرمان `npm run test:consumers` پس از build، مصرف بسته را با Node16 و NodeNext بررسی می‌کند.

## تست

Vitest در حالت پیش‌فرض Node است. تست‌های UI با annotation فایل از jsdom استفاده می‌کنند. `npm test` تست‌های واقعی را اجرا می‌کند و نبود تست موفقیت محسوب نمی‌شود.

## مسیر توسعهٔ نسخهٔ اول

ترتیب برنامه‌ریزی‌شده شامل مدل Nested و Flat، خواندن، Expansion و Selection، CRUD و Traversal، Lazy Loading، UI و دسترس‌پذیری، و در پایان تست و مستندات بود. این قابلیت‌ها اکنون در محدودهٔ API فعلی پیاده‌سازی شده‌اند. جابه‌جایی نود موجود، Virtualization و Adapterهای فریم‌ورکی ارائه نمی‌شوند.

تصمیم‌های اولیهٔ دامنه در [سند فاز صفر](phase-0.md) حفظ شده‌اند.
