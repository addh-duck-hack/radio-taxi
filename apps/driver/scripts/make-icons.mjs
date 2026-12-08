// Genera los íconos PNG de la PWA sin dependencias: fondo amarillo con un letrero de taxi.
// Uso: node apps/driver/scripts/make-icons.mjs  (los PNG quedan en apps/driver/public/icons)
import { Buffer } from 'node:buffer';
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

const YELLOW = [245, 179, 1];
const DARK = [29, 29, 27];
const WHITE = [255, 255, 255];

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x / size, y / size);
      const i = y * (size * 3 + 1) + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const inRoundRect = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
// Letrero: rectángulo oscuro con dos filas de cuadros blancos/oscuros (patrón de taxi),
// todo dentro de la zona segura de los íconos "maskable" (80 % central).
function pixel(x, y) {
  const x0 = 0.24,
    x1 = 0.76,
    y0 = 0.34,
    y1 = 0.66;
  if (!inRoundRect(x, y, x0, y0, x1, y1, 0.05)) return YELLOW;
  const ix = 0.28,
    iy = 0.4175,
    cell = 0.055;
  const col = Math.floor((x - ix) / cell);
  const row = Math.floor((y - iy) / cell);
  if (col >= 0 && col < 8 && row >= 0 && row < 3) return (col + row) % 2 ? DARK : WHITE;
  return DARK;
}
const out = resolve(import.meta.dirname, '../public/icons');
for (const [name, size] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
]) {
  writeFileSync(resolve(out, name), png(size, pixel));
}
process.stdout.write(`Íconos listos en ${out}\n`);
