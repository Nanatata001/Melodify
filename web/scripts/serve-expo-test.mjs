import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';

const root = resolve(process.env.MELODIFY_EXPO_EXPORT ?? join(tmpdir(), 'melodify-expo-production-test'));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

createServer((request, response) => {
  let url;
  try { url = decodeURIComponent(new URL(request.url, 'http://localhost').pathname); }
  catch { response.writeHead(400).end(); return; }
  let path = resolve(root, '.' + url);
  if (path !== root && !path.startsWith(root + sep)) { response.writeHead(403).end(); return; }
  if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
  if (!existsSync(path)) {
    const dynamic = url.match(/^\/(section|project|share|s)\/[^/]+\/?$/);
    path = dynamic ? join(root, dynamic[1], '[id].html') : path + '.html';
    if (dynamic?.[1] === 's') path = join(root, 's', '[token].html');
  }
  if (!existsSync(path) || !statSync(path).isFile()) { response.writeHead(404).end(); return; }
  response.setHeader('Content-Type', mime[extname(path)] ?? 'application/octet-stream');
  createReadStream(path).pipe(response);
}).listen(4181, '127.0.0.1', () => console.log('Expo export test server on 4181'));
