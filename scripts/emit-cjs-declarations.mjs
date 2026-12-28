import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Mirror the emitted declaration graph with CommonJS extensions. Relative
// .cjs specifiers resolve to the corresponding .d.cts files in Node16.
async function emitDirectory(source, destination) {
  await mkdir(destination, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const input = join(source, entry.name);
    if (entry.isDirectory()) {
      await emitDirectory(input, join(destination, entry.name));
    } else if (entry.name.endsWith('.d.ts')) {
      const declaration = await readFile(input, 'utf8');
      const commonjs = declaration.replace(/(['"])(\.{1,2}\/[^'"]+)\.js\1/g, '$1$2.cjs$1');
      await writeFile(join(destination, entry.name.replace(/\.d\.ts$/, '.d.cts')), commonjs);
    }
  }
}

await emitDirectory('dist/types', 'dist/types-cjs');
