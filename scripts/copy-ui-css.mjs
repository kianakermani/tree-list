import { copyFile } from 'node:fs/promises';

await copyFile(new URL('../src/ui/tree-list.css', import.meta.url), new URL('../dist/tree-list.css', import.meta.url));
