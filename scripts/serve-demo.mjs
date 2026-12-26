import { context } from 'esbuild';

const server = await context({
  entryPoints: ['demo/main.ts'],
  outdir: 'demo/.build',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  sourcemap: true,
  logLevel: 'info',
});

try {
  await server.rebuild();
  const address = await server.serve({ servedir: 'demo', host: '127.0.0.1', port: 4173 });
  console.log('Tree List demo: http://127.0.0.1:' + address.port);
} catch (error) {
  await server.dispose();
  throw error;
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await server.dispose();
    process.exit(0);
  });
}
