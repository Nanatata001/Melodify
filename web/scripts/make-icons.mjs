// Draws the app icon (an eighth note on the accent colour) as PNGs with no image library:
//   node scripts/make-icons.mjs   -> public/icons/icon-{180,192,512}.png, icon-maskable-512.png
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const BG = [194, 65, 12]; // --accent (light)
const FG = [255, 255, 255];

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// Signed distance (in unit coords, 0..1) to the note glyph; < 0 inside.
function glyph(x, y, s) {
  // scale the glyph about the centre so the maskable icon keeps a safe zone
  x = 0.5 + (x - 0.5) / s;
  y = 0.5 + (y - 0.5) / s;
  // tilted elliptical head
  const hx = x - 0.42, hy = y - 0.68;
  const a = -0.45;
  const u = (hx * Math.cos(a) - hy * Math.sin(a)) / 0.13;
  const v = (hx * Math.sin(a) + hy * Math.cos(a)) / 0.09;
  const head = (Math.hypot(u, v) - 1) * 0.09;
  // stem
  const stem = Math.max(Math.abs(x - 0.535) - 0.028, Math.max(0.2 - y, y - 0.66));
  // flag: a thick curve from the stem top
  const fx = x - 0.535, fy = y - 0.2;
  const curve = fy - (0.28 * fx - 0.9 * fx * fx);
  const flag = Math.max(Math.abs(curve - 0.07) - 0.05, Math.max(-fx, fx - 0.2));
  return Math.min(head, stem, flag);
}

function icon(size, { maskable = false } = {}) {
  const out = Buffer.alloc(size * size * 4);
  const r = maskable ? 0 : 0.2; // corner radius (maskable: full bleed, the OS crops)
  const scale = maskable ? 0.72 : 0.9;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let cov = 0;
      let bgCov = 0;
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const x = (px + (sx + 0.5) / 4) / size;
        const y = (py + (sy + 0.5) / 4) / size;
        const dx = Math.max(Math.abs(x - 0.5) - (0.5 - r), 0);
        const dy = Math.max(Math.abs(y - 0.5) - (0.5 - r), 0);
        const inBg = Math.hypot(dx, dy) <= r || r === 0;
        if (!inBg) continue;
        bgCov++;
        if (glyph(x, y, scale) < 0) cov++;
      }
      const a = bgCov / 16;
      const g = bgCov ? cov / bgCov : 0;
      const i = (py * size + px) * 4;
      for (let c = 0; c < 3; c++) out[i + c] = Math.round(BG[c] * (1 - g) + FG[c] * g);
      out[i + 3] = Math.round(a * 255);
    }
  }
  return png(size, out);
}

const dir = new URL("../public/icons/", import.meta.url);
mkdirSync(dir, { recursive: true });
for (const s of [180, 192, 512]) writeFileSync(new URL(`icon-${s}.png`, dir), icon(s));
writeFileSync(new URL("icon-maskable-512.png", dir), icon(512, { maskable: true }));
console.log("icons written");
