/* Generates the app icons in public/icons with no dependencies: `node make-icons.mjs`.
 * Design: a microchip (white body with pins) on the trainer's blue tile (the same gradient as the sidebar logo). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const OUT = new URL('./public/icons/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const BLUE = [59, 130, 246], DEEP = [29, 78, 216], WHITE = [255, 255, 255];

const inRect = (x, y, x0, y0, x1, y1, r = 0) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
// chip body 0.30..0.70, die window 0.40..0.60, three pins per side
const PINS = [0.38, 0.5, 0.62];
function sample(x, y, maskable) {
  if (!maskable && !inRect(x, y, 0, 0, 1, 1, 0.22)) return null;
  const t = (x + y) / 2, bg = BLUE.map((c, i) => Math.round(c + (DEEP[i] - c) * t));
  if (inRect(x, y, 0.40, 0.40, 0.60, 0.60, 0.03)) return bg;                 // die window
  if (inRect(x, y, 0.30, 0.30, 0.70, 0.70, 0.05)) return WHITE;               // package
  for (const p of PINS) {
    const h = 0.025;
    if (inRect(x, y, p - h, 0.20, p + h, 0.31, 0.012) || inRect(x, y, p - h, 0.69, p + h, 0.80, 0.012) ||
        inRect(x, y, 0.20, p - h, 0.31, p + h, 0.012) || inRect(x, y, 0.69, p - h, 0.80, p + h, 0.012)) return WHITE;
  }
  return bg;
}
function render(size, maskable) {
  const SS = 4, px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const c = sample((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size, maskable);
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
    }
    const o = (y * size + x) * 4;
    if (a) { px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a); }
    px[o + 3] = Math.round((a / (SS * SS)) * 255);
  }
  return png(size, px);
}
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const stride = size * 4 + 1, raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

for (const [name, size, maskable] of [['icon-192.png', 192, false], ['icon-512.png', 512, false], ['icon-maskable-512.png', 512, true], ['apple-touch-icon.png', 180, true]]) {
  writeFileSync(new URL(name, OUT), render(size, maskable));
  console.log('wrote public/icons/' + name);
}
const pins = PINS.flatMap((p) => [[p - 0.025, 0.20, 0.05, 0.11], [p - 0.025, 0.69, 0.05, 0.11], [0.20, p - 0.025, 0.11, 0.05], [0.69, p - 0.025, 0.11, 0.05]])
  .map(([x, y, w, h]) => `<rect x="${x * 100}" y="${y * 100}" width="${w * 100}" height="${h * 100}" rx="1.2" fill="#fff"/>`).join('');
writeFileSync(new URL('icon.svg', OUT), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b82f6"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient></defs><rect width="100" height="100" rx="22" fill="url(#g)"/>${pins}<rect x="30" y="30" width="40" height="40" rx="5" fill="#fff"/><rect x="40" y="40" width="20" height="20" rx="3" fill="url(#g)"/></svg>\n`);
console.log('wrote public/icons/icon.svg');
