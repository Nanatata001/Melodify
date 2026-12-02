// Serve the built app (web/dist) to phones on the same Wi-Fi, for testing on-device transcription.
//   npm run build && node scripts/serve-lan.mjs [port] [host]   (host 127.0.0.1 = this PC only)
// Static files only: no /api, so nothing from the PC server (jobs, audio, answer keys) is reachable.
// Plain http: transcription works, but install, offline and the microphone need https.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../dist/", import.meta.url));
const port = Number(process.argv[2] ?? 8080);
const host = process.argv[3] ?? "0.0.0.0";

// dist/_headers (Cloudflare Pages / Netlify format): "/path" or "/prefix/*" lines, then indented "Name: value".
const rules = [];
if (existsSync(join(root, "_headers"))) {
  for (const line of readFileSync(join(root, "_headers"), "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) rules.push({ pattern: line.trim(), headers: {} });
    else if (rules.length) {
      const i = line.indexOf(":");
      rules[rules.length - 1].headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
  }
}
const matches = (pattern, url) => (pattern.endsWith("*") ? url.startsWith(pattern.slice(0, -1)) : url === pattern);
function headersFor(url) {
  const out = {};
  for (const r of rules) if (matches(r.pattern, url)) for (const [k, v] of Object.entries(r.headers)) out[k] = out[k] ? `${out[k]}, ${v}` : v;
  return out;
}
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".wasm": "application/wasm", ".onnx": "application/octet-stream", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml",
};

createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  const extra = headersFor(path);
  if (path.endsWith("/")) path += "index.html";
  const file = normalize(join(root, path));
  if (!file.startsWith(root.endsWith(sep) ? root : root + sep) || req.method !== "GET" || path.endsWith("/_headers")) {
    res.writeHead(404).end();
    return;
  }
  let size;
  try {
    const st = statSync(file);
    if (!st.isFile()) throw new Error();
    size = st.size;
  } catch {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "cache-control": "no-cache", ...extra, "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-length": size });
  createReadStream(file).pipe(res);
  console.log(new Date().toLocaleTimeString(), req.socket.remoteAddress, path);
}).listen(port, host, () => {
  if (host !== "0.0.0.0") return console.log(`Melodify (static only): http://${host}:${port}/`);
  console.log("Melodify (static only) — open on a phone on the same Wi-Fi:");
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) console.log(`  http://${a.address}:${port}/`);
});
