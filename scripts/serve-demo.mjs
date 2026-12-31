import { context } from 'esbuild';
import { createServer } from 'node:http';
import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

const clients = new Set();
let outputs = new Map();
function broadcast(event) {
  for (const client of clients) client.write('data: ' + event + '\n\n');
}

// Resolve the same public entry points to source while developing.
const entries = new Map([
  ['tree-list', resolve('src/index.ts')],
  ['tree-list/ui', resolve('src/ui/index.ts')],
  ['tree-list/ui/style.css', resolve('src/ui/tree-list.css')],
]);
const builder = await context({
  entryPoints: ['demo/main.ts'],
  outdir: 'demo/.build',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  sourcemap: true,
  write: false,
  logLevel: 'info',
  plugins: [{
    name: 'demo-live-updates',
    setup(build) {
      build.onResolve({ filter: /^tree-list(?:\/ui(?:\/style\.css)?)?$/ }, args => ({
        path: entries.get(args.path),
      }));
      build.onEnd(result => {
        if (result.errors.length || !result.outputFiles) return;
        const next = new Map(result.outputFiles.map(file => [basename(file.path), file.contents]));
        const changed = name => !outputs.has(name) ||
          !Buffer.from(outputs.get(name)).equals(Buffer.from(next.get(name) ?? []));
        const event = changed('main.js') ? 'reload' : changed('main.css') ? 'css' : undefined;
        outputs = next;
        if (event) broadcast(event);
      });
    },
  }],
});

const liveScript = `const events = new EventSource('/__live');
events.onmessage = ({ data }) => {
  if (data === 'reload') location.reload();
  if (data === 'css') {
    const link = document.querySelector('link[href*="/.build/main.css"]');
    if (link) {
      const next = link.cloneNode();
      next.href = '/.build/main.css?t=' + Date.now();
      next.onload = () => link.remove();
      link.after(next);
    }
  }
};`;

const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? '/', 'http://localhost').pathname;
  response.setHeader('Cache-Control', 'no-store');
  if (path === '/__live') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
    response.write(': connected\n\n');
    clients.add(response);
    response.on('close', () => clients.delete(response));
    return;
  }
  if (path === '/__live.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript' });
    response.end(liveScript);
    return;
  }
  try {
    if (path === '/' || path === '/index.html') {
      const html = await readFile('demo/index.html', 'utf8');
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(html.replace('</body>', '<script src="/__live.js"></script></body>'));
      return;
    }
    const match = /^\/\.build\/(main\.(?:js|css)(?:\.map)?)$/.exec(path);
    const content = match && outputs.get(match[1]);
    if (content) {
      const type = path.endsWith('.map') ? 'application/json' :
        path.endsWith('.css') ? 'text/css' : 'text/javascript';
      response.writeHead(200, { 'Content-Type': type });
      response.end(content);
      return;
    }
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
    return;
  }
  response.writeHead(404).end();
});

let htmlWatcher;
try {
  await builder.rebuild();
  await builder.watch();
  htmlWatcher = watch('demo', (_, filename) => {
    if (filename === 'index.html') broadcast('reload');
  });
  server.listen(4173, '127.0.0.1', () => console.log('Tree List demo: http://127.0.0.1:4173'));
} catch (error) {
  await builder.dispose();
  throw error;
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    htmlWatcher?.close();
    for (const client of clients) client.end();
    server.close();
    await builder.dispose();
    process.exit(0);
  });
}
