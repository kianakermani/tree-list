import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const tsc = resolve(dirname(require.resolve('typescript/package.json')), require('typescript/package.json').bin.tsc);
for (const resolution of ['Node16', 'NodeNext']) {
  execFileSync(process.execPath, [
    tsc, '--ignoreConfig', '--noEmit', '--strict',
    '--noUncheckedIndexedAccess', '--exactOptionalPropertyTypes',
    '--target', 'ES2022', '--module', resolution, '--moduleResolution', resolution,
    'tests/consumers/package.mts', 'tests/consumers/package.cts',
  ], { stdio: 'inherit' });
  console.log(resolution + ' ESM and CommonJS consumers passed');
}
