/**
 * Generate the PWA icon set without any image dependency.
 *
 *   node scripts/generate-icons.mjs
 *
 * Draws a paper-plane glyph on a dark rounded square and encodes the pixels as
 * PNG with `node:zlib`. Outputs live in `public/icons/`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const OUT_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "public",
  "icons",
);

const BACKGROUND = [23, 23, 23];
const FOREGROUND = [250, 250, 250];

// Paper-plane silhouette, normalised to a 0..1 square.
const GLYPH = [
  [0.24, 0.30],
  [0.80, 0.50],
  [0.24, 0.70],
  [0.40, 0.50],
];

function insidePolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    const crosses = yi > y !== yj > y;
    if (crosses && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function insideRoundedSquare(x, y, radius) {
  if (x < radius && y < radius) {
    return (x - radius) ** 2 + (y - radius) ** 2 <= radius ** 2;
  }
  if (x > 1 - radius && y < radius) {
    return (x - (1 - radius)) ** 2 + (y - radius) ** 2 <= radius ** 2;
  }
  if (x < radius && y > 1 - radius) {
    return (x - radius) ** 2 + (y - (1 - radius)) ** 2 <= radius ** 2;
  }
  if (x > 1 - radius && y > 1 - radius) {
    return (x - (1 - radius)) ** 2 + (y - (1 - radius)) ** 2 <= radius ** 2;
  }
  return true;
}

function render(size, { maskable = false } = {}) {
  const samples = 4;
  const radius = maskable ? 0 : 0.22;
  const glyphScale = maskable ? 0.72 : 1;
  const pixels = Buffer.alloc(size * size * 4);

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let bg = 0;
      let fg = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const x = (px + (sx + 0.5) / samples) / size;
          const y = (py + (sy + 0.5) / samples) / size;
          if (maskable || insideRoundedSquare(x, y, radius)) bg += 1;
          const gx = (x - 0.5) / glyphScale + 0.5;
          const gy = (y - 0.5) / glyphScale + 0.5;
          if (insidePolygon(gx, gy, GLYPH)) fg += 1;
        }
      }

      const total = samples * samples;
      const alpha = bg / total;
      const glyph = Math.min(fg / total, alpha);
      const offset = (py * size + px) * 4;
      pixels[offset] = Math.round(
        FOREGROUND[0] * glyph + BACKGROUND[0] * (1 - glyph),
      );
      pixels[offset + 1] = Math.round(
        FOREGROUND[1] * glyph + BACKGROUND[1] * (1 - glyph),
      );
      pixels[offset + 2] = Math.round(
        FOREGROUND[2] * glyph + BACKGROUND[2] * (1 - glyph),
      );
      pixels[offset + 3] = Math.round(alpha * 255);
    }
  }
  return pixels;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const scanlines = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    scanlines[rowStart] = 0; // filter: none
    rgba.copy(scanlines, rowStart + 1, y * size * 4, (y + 1) * size * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(scanlines, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function writeIcon(name, size, options) {
  writeFileSync(join(OUT_DIR, name), encodePng(size, render(size, options)));
  console.log(`wrote public/icons/${name}`);
}

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="mailpilot">
  <rect width="512" height="512" rx="112" fill="#171717"/>
  <polygon points="123,154 410,256 123,358 205,256" fill="#fafafa"/>
</svg>
`;

mkdirSync(OUT_DIR, { recursive: true });
writeIcon("icon-192.png", 192);
writeIcon("icon-512.png", 512);
writeIcon("icon-maskable-512.png", 512, { maskable: true });
writeIcon("apple-touch-icon.png", 180);
writeFileSync(join(OUT_DIR, "icon.svg"), SVG);
console.log("wrote public/icons/icon.svg");
