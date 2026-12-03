// main.ts — "Sum up 3 December's world news in one image" (make.fun, news-image-20261203)
// Plain JavaScript syntax (runs as-is under Node 22 type-stripping and plain node).
// Node stdlib only. No network. Fully deterministic: no Date, no Math.random.
//
// Real contest contract: there is NO /input brief. The day's news (Thursday
// 3 December 2026) is researched by the entrant and baked into this file
// (BRIEF below, the single source of truth). The program renders the
// infographic and writes ONLY /output/entry.png (MAKEFUN_OUTPUT_DIR stands
// in for /output outside the grader). The judge is a vision model with no
// news feed: the image names its day prominently and stays legible at
// about 300 pixels across.
//
// Rendering is from scratch: own PNG encoder (zlib + CRC32), SDF rasterizer,
// and an embedded vector stroke font (simplex-style glyphs defined below).

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const CANVAS_W = 1024;
const CANVAS_H = 1024;

const COL = {
  bg: [250, 247, 242],       // warm off-white
  ink: [26, 26, 28],         // near-black
  body: [52, 50, 54],        // summary text
  muted: [105, 100, 94],     // secondary text
  faint: [150, 143, 133],    // tertiary text
  accent: [166, 25, 46],     // editorial crimson
  accentDark: [128, 16, 34],
  rule: [216, 210, 200],     // hairlines
  panel: [255, 255, 255],
  panelEdge: [228, 222, 211],
  chipBg: [166, 25, 46],
  chipText: [255, 255, 255],
  stripBg: [34, 32, 38],     // also-today strip
  stripText: [242, 238, 230],
  stripAccent: [238, 128, 148],
};

// ---------------------------------------------------------------------------
// PNG encoder (RGB, 8-bit) with per-row filter choice; deterministic.
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function encodePNG(img) {
  const { w, h, data } = img;
  const stride = w * 3;
  const raw = Buffer.alloc(h * (stride + 1));
  const signedAbs = (b) => (b < 128 ? b : 256 - b);
  for (let y = 0; y < h; y++) {
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    // Choose filter 0 (None), 1 (Sub) or 2 (Up) minimizing sum of |signed bytes|.
    let bestType = 0, bestScore = Infinity;
    for (let f = 0; f <= 2; f++) {
      if (f === 2 && y === 0) continue;
      let score = 0;
      for (let x = 0; x < stride; x++) {
        const cur = data[rowOff + x];
        let v = cur;
        if (f === 1) v = (cur - (x >= 3 ? data[rowOff + x - 3] : 0)) & 0xFF;
        else if (f === 2) v = (cur - data[prevOff + x]) & 0xFF;
        score += signedAbs(v);
      }
      if (score < bestScore) { bestScore = score; bestType = f; }
    }
    const outOff = y * (stride + 1);
    raw[outOff] = bestType;
    for (let x = 0; x < stride; x++) {
      const cur = data[rowOff + x];
      let v = cur;
      if (bestType === 1) v = (cur - (x >= 3 ? data[rowOff + x - 3] : 0)) & 0xFF;
      else if (bestType === 2) v = (cur - data[prevOff + x]) & 0xFF;
      raw[outOff + 1 + x] = v;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Raster image with SDF-based anti-aliased drawing
// ---------------------------------------------------------------------------
class Img {
  constructor(w, h, bg) {
    this.w = w; this.h = h;
    this.data = new Uint8ClampedArray(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      this.data[i * 3] = bg[0]; this.data[i * 3 + 1] = bg[1]; this.data[i * 3 + 2] = bg[2];
    }
  }
  blend(x, y, col, cov) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || cov <= 0) return;
    if (cov > 1) cov = 1;
    const i = (y * this.w + x) * 3;
    const d = this.data;
    d[i] = col[0] * cov + d[i] * (1 - cov);
    d[i + 1] = col[1] * cov + d[i + 1] * (1 - cov);
    d[i + 2] = col[2] * cov + d[i + 2] * (1 - cov);
  }
  setPx(x, y, col) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.data[i] = col[0]; this.data[i + 1] = col[1]; this.data[i + 2] = col[2];
  }
  fillRect(x, y, w, h, col) {
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.w, Math.round(x + w)), y1 = Math.min(this.h, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++)
      for (let xx = x0; xx < x1; xx++) this.setPx(xx, yy, col);
  }
  // Vertical gradient rect (deterministic interpolation)
  gradRect(x, y, w, h, cTop, cBot) {
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.w, Math.round(x + w)), y1 = Math.min(this.h, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) {
      const t = h <= 1 ? 0 : (yy - y) / h;
      const col = [
        Math.round(cTop[0] + (cBot[0] - cTop[0]) * t),
        Math.round(cTop[1] + (cBot[1] - cTop[1]) * t),
        Math.round(cTop[2] + (cBot[2] - cTop[2]) * t),
      ];
      for (let xx = x0; xx < x1; xx++) this.setPx(xx, yy, col);
    }
  }
  // SDF rounded rect: fill where sdf<=0, AA edge. Optional stroke ring if ring>0.
  roundRect(x, y, w, h, r, col, ring) {
    const pad = 2;
    const x0 = Math.max(0, Math.floor(x - pad)), y0 = Math.max(0, Math.floor(y - pad));
    const x1 = Math.min(this.w - 1, Math.ceil(x + w + pad)), y1 = Math.min(this.h - 1, Math.ceil(y + h + pad));
    const cx = x + w / 2, cy = y + h / 2, hx = w / 2 - r, hy = h / 2 - r;
    for (let yy = y0; yy <= y1; yy++) {
      for (let xx = x0; xx <= x1; xx++) {
        const qx = Math.abs(xx + 0.5 - cx) - hx;
        const qy = Math.abs(yy + 0.5 - cy) - hy;
        const ax = Math.max(qx, 0), ay = Math.max(qy, 0);
        const sdf = Math.sqrt(ax * ax + ay * ay) + Math.min(Math.max(qx, qy), 0) - r;
        let cov;
        if (ring && ring > 0) cov = Math.max(0, Math.min(1, ring / 2 + 0.5 - Math.abs(sdf + ring / 2)));
        else cov = Math.max(0, Math.min(1, 0.5 - sdf));
        if (cov > 0) this.blend(xx, yy, col, cov);
      }
    }
  }
  circle(cx, cy, r, col) {
    const x0 = Math.max(0, Math.floor(cx - r - 1)), y0 = Math.max(0, Math.floor(cy - r - 1));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + r + 1)), y1 = Math.min(this.h - 1, Math.ceil(cy + r + 1));
    for (let yy = y0; yy <= y1; yy++)
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx + 0.5 - cx, dy = yy + 0.5 - cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        const cov = Math.max(0, Math.min(1, r + 0.5 - d));
        if (cov > 0) this.blend(xx, yy, col, cov);
      }
  }
  // Thick AA line segment with round caps (distance-to-segment coverage).
  seg(x1, y1, x2, y2, radius, col) {
    const pad = radius + 1.5;
    const x0 = Math.max(0, Math.floor(Math.min(x1, x2) - pad));
    const y0 = Math.max(0, Math.floor(Math.min(y1, y2) - pad));
    const xE = Math.min(this.w - 1, Math.ceil(Math.max(x1, x2) + pad));
    const yE = Math.min(this.h - 1, Math.ceil(Math.max(y1, y2) + pad));
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    for (let yy = y0; yy <= yE; yy++) {
      for (let xx = x0; xx <= xE; xx++) {
        const px = xx + 0.5, py = yy + 0.5;
        let t = len2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = x1 + t * dx - px, qy = y1 + t * dy - py;
        const d = Math.sqrt(qx * qx + qy * qy);
        const cov = radius + 0.5 - d;
        if (cov > 0) this.blend(xx, yy, col, cov >= 1 ? 1 : cov);
      }
    }
  }
  hline(x, y, w, thickness, col) { this.fillRect(x, y - thickness / 2, w, thickness, col); }
}

// ---------------------------------------------------------------------------
// Embedded vector stroke font (simplex-style, hand-defined polylines).
// Grid: baseline y=12, cap top y=2, x-height top y=6, descender bottom y=16.
// Each glyph: [advanceWidth, [stroke, ...]] where a stroke is a flat
// [x1,y1,x2,y2,...] polyline. Rendered with round caps + AA coverage.
// ---------------------------------------------------------------------------
const FONT = {
  ' ': [4.2, []],
  'A': [9, [[0,12,4,2,8,12],[1.7,8.5,6.3,8.5]]],
  'B': [8.6, [[0,2,0,12],[0,2,4.5,2,6.5,3.5,6.5,5.5,4.5,7,0,7],[0,7,5,7,7,8.5,7,10.5,5,12,0,12]]],
  'C': [8.6, [[7.5,4.5,6,2.5,3.5,2,1.5,3.5,0.5,6,0.5,8,1.5,10.5,3.5,12,6,11.5,7.5,9.5]]],
  'D': [9, [[0,2,0,12],[0,2,4,2,6.5,4,7.5,7,6.5,10,4,12,0,12]]],
  'E': [8, [[7,2,0,2,0,12,7,12],[0,7,5.5,7]]],
  'F': [7.6, [[7,2,0,2,0,12],[0,7,5,7]]],
  'G': [9, [[7.5,4.5,6,2.5,3.5,2,1.5,3.5,0.5,6,0.5,8,1.5,10.5,3.5,12,6,12,7.5,10.5,7.5,8,5,8]]],
  'H': [9, [[0,2,0,12],[8,2,8,12],[0,7,8,7]]],
  'I': [4, [[2,2,2,12],[0,2,4,2],[0,12,4,12]]],
  'J': [7, [[6,2,6,10,5,11.5,3,12,1,11,0.5,9.5]]],
  'K': [8.6, [[0,2,0,12],[7,2,0.5,7.5],[2,6,7.5,12]]],
  'L': [7.6, [[0,2,0,12,7,12]]],
  'M': [11, [[0,12,0,2,5,8,10,2,10,12]]],
  'N': [9, [[0,12,0,2,8,12,8,2]]],
  'O': [9, [[4,2,6.5,3,8,5.5,8,8.5,6.5,11,4,12,1.5,11,0,8.5,0,5.5,1.5,3,4,2]]],
  'P': [8.6, [[0,12,0,2,5,2,7,3.5,7,5.5,5,7,0,7]]],
  'Q': [9.4, [[4,2,6.5,3,8,5.5,8,8.5,6.5,11,4,12,1.5,11,0,8.5,0,5.5,1.5,3,4,2],[5.5,9.5,8.5,12.5]]],
  'R': [8.6, [[0,12,0,2,5,2,7,3.5,7,5.5,5,7,0,7],[4,7,7.5,12]]],
  'S': [8, [[7,3.5,5.5,2.2,3,2,1.2,3.2,1,5,2,6.5,5.5,7.5,6.8,8.8,6.5,10.8,4.5,12,2,11.8,0.8,10.5]]],
  'T': [8.6, [[0,2,8,2],[4,2,4,12]]],
  'U': [9, [[0,2,0,9,1.5,11.5,4,12,6.5,11.5,8,9,8,2]]],
  'V': [8.6, [[0,2,4,12,8,2]]],
  'W': [11, [[0,2,2.5,12,5,4.5,7.5,12,10,2]]],
  'X': [8.6, [[0,2,8,12],[8,2,0,12]]],
  'Y': [8.6, [[0,2,4,7,8,2],[4,7,4,12]]],
  'Z': [8.6, [[0,2,8,2,0,12,8,12]]],
  'a': [8, [[6,12,6,6,3.5,6,1.5,8,1.5,10,3.5,12,6,12]]],
  'b': [8, [[0,2,0,12],[0,8,1.5,6.5,4,6,6,7.5,6,10,4.5,12,1.5,12,0,10.5]]],
  'c': [7, [[6,7.5,4.5,6.2,2.5,6.5,1,8.5,1,10,2.5,11.8,4.5,12,6,11]]],
  'd': [8, [[6,2,6,12],[6,8,4.5,6.5,2,6,0,7.5,0,10,1.5,12,4.5,12,6,10.5]]],
  'e': [7.6, [[1,9,6.5,9,6,7,4,6,2,6.5,1,9,1.2,10.5,2.5,12,4.5,12,6.5,11]]],
  'f': [5, [[4.5,3,3,2,2,3.5,2,12],[0.5,6.5,4,6.5]]],
  'g': [8, [[6,12,6,6,3.5,6,1.5,8,1.5,10,3.5,12,6,12],[6,11,6,14.5,4.5,16,2,15.5]]],
  'h': [8, [[0,2,0,12],[0,8,1.5,6.5,4,6,5.5,7,6,9,6,12]]],
  'i': [3.6, [[1.5,6,1.5,12],[1.5,3.1,1.5,3.9]]],
  'j': [4.6, [[3,6,3,13.5,2,15.5,0.5,15],[3,3.1,3,3.9]]],
  'k': [7.6, [[0,2,0,12],[6,6,0.5,10],[2,8.5,6.5,12]]],
  'l': [3.6, [[1.5,2,1.5,12]]],
  'm': [11, [[0,12,0,6],[0,8,1.5,6.5,3.5,6,4.5,7,5,9,5,12],[5,8,6.5,6.5,8.5,6,9.5,7,10,9,10,12]]],
  'n': [8, [[0,12,0,6],[0,8,1.5,6.5,4,6,5.5,7,6,9,6,12]]],
  'o': [8, [[3.5,6,5.5,7,6.5,9,5.5,11,3.5,12,1.5,11,0.5,9,1.5,7,3.5,6]]],
  'p': [8, [[0,6,0,16],[0,8,1.5,6.5,4,6,6,7.5,6,10,4.5,12,1.5,12,0,10.5]]],
  'q': [8, [[6,6,6,16],[6,8,4.5,6.5,2,6,0,7.5,0,10,1.5,12,4.5,12,6,10.5]]],
  'r': [5.6, [[0,12,0,6],[0,8,1.5,6.5,3.5,6,5,6.5]]],
  's': [6.6, [[5.5,7.2,4,6.2,2.2,6.2,1,7.2,1.2,8.5,3,9.3,5,10,5.5,11,4.5,12,2.2,12,0.8,11.2]]],
  't': [5, [[2,3.5,2,11,3,12,4.5,12],[0.5,6.5,4,6.5]]],
  'u': [8, [[0,6,0,10,1.5,12,4,12,6,10.5,6,6],[6,10,6,12]]],
  'v': [7.6, [[0,6,3.5,12,7,6]]],
  'w': [10.6, [[0,6,2.2,12,4.5,7,6.8,12,9,6]]],
  'x': [7, [[0,6,6,12],[6,6,0,12]]],
  'y': [7.6, [[0,6,3.5,11,7,6],[3.5,11,2.5,14.5,1,16,0,15.5]]],
  'z': [6.6, [[0,6,6,6,0,12,6,12]]],
  '0': [8.6, [[4,2,6,3,7.5,5.5,7.5,8.5,6,11,4,12,2,11,0.5,8.5,0.5,5.5,2,3,4,2]]],
  '1': [5.6, [[1,4,3,2,3,12],[0.5,12,5,12]]],
  '2': [8, [[1,4,2.5,2.2,5,2,6.5,3.5,6.5,5.5,0.5,12,7,12]]],
  '3': [8, [[1,3.5,3,2,5.5,2.2,6.5,4,5.5,6,3,6.5],[3,6.5,5.5,6.8,6.8,8.5,6,11,3.5,12,1,11]]],
  '4': [8.6, [[5.5,12,5.5,2,0.5,9.5,8,9.5]]],
  '5': [8, [[6.5,2,1,2,1,6.5,3.5,6,6,7,6.5,9.5,5,11.8,2.5,12,0.8,10.8]]],
  '6': [8, [[6,3.5,4,2.2,2,3.5,0.8,7,1,10,2.5,11.8,4.5,12,6.5,10.8,6.5,8.5,5,7,2.5,7.2,1,8.5]]],
  '7': [7.6, [[0.5,2,7,2,3.5,12]]],
  '8': [8, [[4,6.8,2,6,1.2,4,2,2.3,4,2,6,2.3,6.8,4,6,6,4,6.8,2,7.5,1.2,9.5,2,11.5,4,12,6,11.5,6.8,9.5,6,7.5,4,6.8]]],
  '9': [8, [[2,10.5,4,11.8,6,10.5,7.2,7,7,4,5.5,2.2,3.5,2,1.5,3.2,1.5,5.5,3,7,5.5,6.8,7,5.5]]],
  '.': [3.6, [[1.5,11.4,1.5,12]]],
  ',': [3.6, [[1.8,11,1.2,13.2]]],
  ';': [3.6, [[1.5,7.4,1.5,8],[1.8,11,1.2,13.2]]],
  ':': [3.6, [[1.5,7.4,1.5,8],[1.5,11.4,1.5,12]]],
  '!': [3.6, [[1.5,2,1.5,9],[1.5,11.4,1.5,12]]],
  '?': [7.6, [[1,4,2.5,2.2,5,2,6.5,3.5,6,5.5,3.8,7.5,3.8,9],[3.8,11.4,3.8,12]]],
  "'": [3, [[1.5,2,1.2,4.5]]],
  '"': [5.6, [[1.2,2,1,4.5],[4,2,3.8,4.5]]],
  '-': [5, [[0.5,8,4.5,8]]],
  '–': [6.6, [[0.5,8,6,8]]],
  '—': [9, [[0.5,8,8.5,8]]],
  '(': [5, [[4,2,2.5,4,1.8,7,2.5,10,4,12]]],
  ')': [5, [[1,2,2.5,4,3.2,7,2.5,10,1,12]]],
  '/': [6, [[5.5,2,0.5,12]]],
  '&': [9, [[7,11,3,7.5,1.5,5.5,2,3,4,2,5.5,3,5,5,2,8,1,10.5,2.5,12,5,11.5,7.5,9.5],[5,10,7.5,12]]],
  '%': [10, [[2.5,2,4,3,4,5,2.5,6,1,5,1,3,2.5,2],[9,2,1,12],[7.5,8,9,9,9,11,7.5,12,6,11,6,9,7.5,8]]],
  '$': [8, [[6.5,3.5,5,2.2,2.8,2,1.2,3.2,1,5,2,6.5,5.5,7.5,6.8,8.8,6.5,10.8,4.5,12,2,11.8,0.8,10.5],[3.8,1,3.8,13]]],
  '€': [8, [[7,4,5.5,2.5,3,2,1.2,3.5,0.5,6,0.5,8,1.2,10.5,3,12,5.5,11.5,7,10],[0,6,4.5,6],[0,8.5,4.5,8.5]]],
  '£': [7.6, [[6,4,4.5,2.5,2.5,3,2,5,2,12,6.5,12],[0.5,8.5,4,8.5]]],
  '+': [7, [[3.5,5,3.5,11],[0.5,8,6.5,8]]],
  '=': [7, [[0.5,6.5,6.5,6.5],[0.5,9.5,6.5,9.5]]],
  '*': [6, [[3,3,3,9],[1,4.5,5,7.5],[5,4.5,1,7.5]]],
  '#': [8.6, [[2.5,2,1.5,12],[6,2,5,12],[0,6,8,6],[0,9.5,8,9.5]]],
  '@': [10, [[8,10.5,6.5,12,3,12,1,10,0.5,7,1.5,4,4,2.5,6.5,3,7.5,5,7,8,6,9.5,4.5,9.5,3.8,8,4.2,6.5,5.5,6,7,7,8,9]]],
  '<': [7, [[6,3.5,1,7,6,10.5]]],
  '>': [7, [[1,3.5,6,7,1,10.5]]],
  '[': [4.6, [[3.5,2,1.5,2,1.5,12,3.5,12]]],
  ']': [4.6, [[1,2,3,2,3,12,1,12]]],
  '_': [7, [[0,13.5,7,13.5]]],
  '|': [3, [[1.5,2,1.5,12]]],
  '•': [4, [[2,7.7,2,8.3]]],
  '…': [9, [[1,11.4,1,12],[4,11.4,4,12],[7,11.4,7,12]]],
  '°': [4, [[2,2.5,3,3.5,2,4.5,1,3.5,2,2.5]]],
  '·': [3.6, [[1.5,7.7,1.5,8.3]]],
  '×': [7, [[1,5,6,11],[6,5,1,11]]],
};
// Typographic aliases
FONT['‘'] = FONT["'"]; FONT['’'] = FONT["'"];
FONT['“'] = FONT['"']; FONT['”'] = FONT['"'];
FONT['«'] = FONT['"']; FONT['»'] = FONT['"'];
FONT[' '] = FONT[' '];

const BASELINE = 12; // grid units
const CAP_UNITS = 10; // cap height in grid units (12-2)

function normalizeText(s) {
  if (s == null) return '';
  s = String(s);
  // Strip diacritics so accented Latin maps onto base glyphs.
  try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* keep */ }
  s = s.replace(/[\u2010-\u2012]/g, '-').replace(/\u00a0/g, ' ');
  // Drop characters we cannot render (keep layout honest rather than guessing).
  let out = '';
  for (const ch of s) out += FONT[ch] ? ch : (ch === '\t' ? ' ' : '');
  return out.replace(/\s+/g, ' ').trim();
}

function glyphOf(ch) { return FONT[ch] || FONT[' ']; }

// sizePx = cap height in pixels. tracking = extra grid units per char.
function textWidth(str, sizePx, tracking) {
  const scale = sizePx / CAP_UNITS;
  let w = 0;
  for (const ch of str) w += glyphOf(ch)[0] + (tracking || 0);
  return w * scale;
}

// Draw one line; yBase is the baseline pixel row. weight multiplies stroke width.
// Stroke factor tuned so type stays solid when the 1024px image is seen at ~300px.
function drawText(img, str, x, yBase, sizePx, col, opts) {
  opts = opts || {};
  const scale = sizePx / CAP_UNITS;
  const tracking = opts.tracking || 0;
  const radius = Math.max(0.7, sizePx * 0.058 * (opts.weight || 1));
  let cx = x;
  for (const ch of str) {
    const g = glyphOf(ch);
    const strokes = g[1];
    for (let s = 0; s < strokes.length; s++) {
      const pts = strokes[s];
      for (let i = 0; i + 3 < pts.length + 1 && i + 2 < pts.length; i += 2) {
        if (i + 3 >= pts.length) break;
        const x1 = cx + pts[i] * scale, y1 = yBase + (pts[i + 1] - BASELINE) * scale;
        const x2 = cx + pts[i + 2] * scale, y2 = yBase + (pts[i + 3] - BASELINE) * scale;
        img.seg(x1, y1, x2, y2, radius, col);
      }
      // Single-point stroke (dots): draw a tiny segment so caps render it.
      if (pts.length === 2) {
        img.seg(cx + pts[0] * scale, yBase + (pts[1] - BASELINE) * scale,
                cx + pts[0] * scale, yBase + (pts[1] - BASELINE) * scale, radius, col);
      }
    }
    cx += (g[0] + tracking) * scale;
  }
  return cx - x;
}

// Word wrap to maxWidth. Returns array of lines (strings).
function wrapText(str, sizePx, maxWidth, tracking) {
  const words = String(str).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  const fits = (s) => textWidth(s, sizePx, tracking) <= maxWidth;
  for (let word of words) {
    // Break over-long words by characters.
    while (!fits(word) && word.length > 1) {
      let lo = 1, hi = word.length;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (fits(word.slice(0, mid))) lo = mid; else hi = mid - 1;
      }
      const head = word.slice(0, lo);
      if (cur) { lines.push(cur); cur = ''; }
      lines.push(head);
      word = word.slice(lo);
    }
    if (!cur) cur = word;
    else if (fits(cur + ' ' + word)) cur += ' ' + word;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Fit text into maxLines by ellipsizing the last line if needed.
function fitLines(str, sizePx, maxWidth, maxLines, tracking) {
  let lines = wrapText(str, sizePx, maxWidth, tracking);
  if (lines.length <= maxLines) return lines;
  lines = lines.slice(0, maxLines);
  let last = lines[maxLines - 1];
  const ell = '…';
  while (last.length > 0 && textWidth(last + ell, sizePx, tracking) > maxWidth) {
    last = last.replace(/\s*\S+$/, '');
    if (!last) break;
  }
  last = last.replace(/[\s,;:.]+$/, '');
  lines[maxLines - 1] = (last ? last + ell : ell);
  return lines;
}

// Draw a wrapped block. yTop = top of first line's cap. Returns px height used.
function drawBlock(img, str, x, yTop, maxWidth, sizePx, lineH, maxLines, col, opts) {
  opts = opts || {};
  const lines = fitLines(str, sizePx, maxWidth, maxLines, opts.tracking || 0);
  for (let i = 0; i < lines.length; i++) {
    const yBase = yTop + sizePx + i * lineH;
    let lx = x;
    if (opts.align === 'center') lx = x + (maxWidth - textWidth(lines[i], sizePx, opts.tracking || 0)) / 2;
    else if (opts.align === 'right') lx = x + maxWidth - textWidth(lines[i], sizePx, opts.tracking || 0);
    drawText(img, lines[i], lx, yBase, sizePx, col, opts);
  }
  return lines.length * lineH;
}

// ---------------------------------------------------------------------------
// Baked brief — Thursday 3 December 2026 (researched and cross-checked
// across AFP/Reuters-carrying outlets). Single source of truth: every word
// printed on the image comes from this data. Wording is tightened for fit;
// numbers and attributions are never changed or dropped.
// ---------------------------------------------------------------------------
const BRIEF = {
  dateLine: 'Thursday 3 December 2026',
  hero: {
    category: 'CONFLICT',
    source: 'AFP',
    headline: 'Russian strikes kill 24 across Ukraine; German embassy hit in Kyiv',
    summary: "Drone and missile strikes killed at least 24 people and wounded 90, Ukraine's interior minister said. Blasts shattered German embassy windows and damaged the National Opera; six died at a Kharkiv bus station. NATO ministers met in Brussels as Poland urged intercepting Russian missiles over Ukraine.",
  },
  grid: [
    {
      category: 'POLITICS', source: 'AFP',
      headline: "Xi pledges 'steadfast support' to North Korea",
      summary: "Kim will visit China at Xi's invitation, state media reported.",
    },
    {
      category: 'DEFENSE', source: 'AFP',
      headline: 'Pentagon: China recently tested a space weapon',
      summary: "President Trump said the US is 'looking at' the reports.",
    },
    {
      category: 'MIDDLE EAST', source: 'AFP',
      headline: 'Eisenkot confident of forming Israeli government',
      summary: "Bennett said his party won't join a minority government reliant on the Arab-led Joint List.",
    },
    {
      category: 'SCIENCE', source: 'AFP',
      headline: 'Gaia map reveals billions of stars in the Milky Way',
      summary: "The Gaia space telescope's latest map charts billions of stars.",
    },
  ],
  strip: [
    'Extreme rainfall slams Southern California with floods and mudslides',
    "Nvidia's Jensen Huang defends chip sales to China before Congress",
    'Ford recalls 704,000 vehicles in US over carbon monoxide leak risk',
    'Record 1.5 million displaced in Haiti, UN migration agency reports',
    'First Ebola vaccine trial doses given, UN says',
    'Australia beat England by 33 runs in T20; Mitchell Marsh scores 105',
  ],
};

// ---------------------------------------------------------------------------
// Layout (1024x1024). Type is sized for legibility at ~300px across:
// masthead 60px, date 30px, hero headline 37px, grid headlines 27px.
// ---------------------------------------------------------------------------
const LAYOUT_WARNINGS = [];

function drawChip(img, x, y, text, sizePx) {
  const padX = 11, h = sizePx + 13;
  const w = textWidth(text, sizePx, 2.2) + padX * 2;
  img.roundRect(x, y, w, h, 4, COL.chipBg, 0);
  drawText(img, text, x + padX, y + h / 2 + sizePx * 0.36, sizePx, COL.chipText, { tracking: 2.2, weight: 1.25 });
  return w;
}

// Simple line globe for the masthead: outline, meridians, equator, parallels.
function drawGlobe(img, cx, cy, r, col) {
  const N = 72;
  let px = null, py = null;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    if (px !== null) img.seg(px, py, x, y, 1.7, col);
    px = x; py = y;
  }
  for (const f of [0.42, 0.8]) {
    px = null; py = null;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const x = cx + Math.cos(a) * r * f, y = cy + Math.sin(a) * r;
      if (px !== null) img.seg(px, py, x, y, 1.05, col);
      px = x; py = y;
    }
  }
  img.seg(cx, cy - r, cx, cy + r, 1.05, col);
  img.seg(cx - r, cy, cx + r, cy, 1.05, col);
  for (const f of [-0.52, 0.52]) {
    const dy = r * f;
    const half = Math.sqrt(Math.max(0, r * r - dy * dy));
    img.seg(cx - half, cy + dy, cx + half, cy + dy, 1.05, col);
  }
}

function renderEntry(brief) {
  const img = new Img(CANVAS_W, CANVAS_H, COL.bg);
  const M = 42;
  const CW = CANVAS_W - M * 2; // 940

  // --- Masthead --------------------------------------------------------------
  img.fillRect(M, 26, CW, 3, COL.ink);
  img.fillRect(M, 26, 150, 3, COL.accent);
  drawText(img, 'WORLD NEWS', M, 92, 60, COL.ink, { tracking: 1.4, weight: 1.7 });
  drawGlobe(img, 900, 60, 27, COL.ink);
  drawText(img, brief.dateLine, M, 132, 30, COL.ink, { tracking: 0.3, weight: 1.5 });
  const tag = 'DAILY BRIEFING';
  const tagW = textWidth(tag, 18, 3);
  drawText(img, tag, M + CW - tagW, 132, 18, COL.accent, { tracking: 3, weight: 1.3 });
  img.fillRect(M, 144, CW, 5, COL.ink);
  img.fillRect(M, 153, CW, 1.5, COL.ink);

  let y = 167;

  // --- Hero ------------------------------------------------------------------
  const top = brief.hero;
  const heroPad = 26;
  const heroInnerW = CW - heroPad * 2;
  const heroHeadSize = 37, heroHeadLH = 43;
  const heroSumSize = 20.5, heroSumLH = 26;
  const heroHeadLines = fitLines(top.headline, heroHeadSize, heroInnerW, 3, 0);
  const heroSumLines = fitLines(top.summary, heroSumSize, heroInnerW, 5, 0);
  if (heroHeadLines.length > 2) LAYOUT_WARNINGS.push('hero headline wrapped to ' + heroHeadLines.length + ' lines');
  if (heroSumLines.length > 5) LAYOUT_WARNINGS.push('hero summary wrapped to ' + heroSumLines.length + ' lines');
  const chipSize = 15, chipH = chipSize + 13;
  const heroH = 6 + 17 + chipH + 9 + heroHeadLines.length * heroHeadLH
    + 6 + heroSumLines.length * heroSumLH + 10;
  img.roundRect(M, y, CW, heroH, 8, COL.panel, 0);
  img.roundRect(M, y, CW, heroH, 8, COL.panelEdge, 1.6);
  img.fillRect(M + 3, y, CW - 6, 6, COL.accent);
  let hy = y + 23;
  const chipW = drawChip(img, M + heroPad, hy, top.category, chipSize);
  drawText(img, 'TOP STORY', M + heroPad + chipW + 16, hy + chipH / 2 + 5.5, 15, COL.accent, { tracking: 3, weight: 1.3 });
  const srcW = textWidth(top.source, 14, 1.8);
  drawText(img, top.source, M + CW - heroPad - srcW, hy + chipH / 2 + 5, 14, COL.faint, { tracking: 1.8, weight: 1.2 });
  hy += chipH + 9;
  hy += drawBlock(img, top.headline, M + heroPad, hy, heroInnerW, heroHeadSize, heroHeadLH, 3, COL.ink, { weight: 1.5 });
  hy += 6;
  drawBlock(img, top.summary, M + heroPad, hy, heroInnerW, heroSumSize, heroSumLH, 5, COL.body, { weight: 1.22 });
  y += heroH + 7;

  // --- Secondary grid (2 x 2) --------------------------------------------------
  const grid = brief.grid;
  const cols = 2, gapX = 34;
  const cellW = (CW - gapX) / cols; // 453
  const headSize = 27, headLH = 30, sumSize = 18.5, sumLH = 22;
  const rows = Math.ceil(grid.length / cols);
  const cellH = (s) => {
    const hl = fitLines(s.headline, headSize, cellW, 3, 0).length;
    const sl = fitLines(s.summary, sumSize, cellW, 3, 0).length;
    return 25 + hl * headLH + 2 + sl * sumLH;
  };
  const rowHs = [];
  for (let r = 0; r < rows; r++) {
    let rh = 0;
    for (let c = 0; c < cols; c++) {
      const s = grid[r * cols + c];
      if (s) rh = Math.max(rh, cellH(s));
    }
    rowHs.push(rh);
  }
  const ROW_GAP = 6;
  let gy = y;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const s = grid[idx];
      if (!s) continue;
      const cx = M + c * (cellW + gapX);
      img.fillRect(cx, gy, 32, 3.5, COL.accent);
      img.hline(cx + 32, gy + 1.75, cellW - 32, 1.2, COL.rule);
      const num = String(idx + 2).padStart(2, '0');
      drawText(img, num, cx, gy + 20, 14.5, COL.accent, { weight: 1.4 });
      const catX = cx + textWidth(num, 14.5, 0) + 11;
      drawText(img, s.category, catX, gy + 20, 14.5, COL.accent, { tracking: 2.2, weight: 1.3 });
      const sw = textWidth(s.source, 12.5, 1.6);
      drawText(img, s.source, cx + cellW - sw, gy + 20, 12.5, COL.faint, { tracking: 1.6, weight: 1.2 });
      let cy = gy + 25;
      cy += drawBlock(img, s.headline, cx, cy, cellW, headSize, headLH, 3, COL.ink, { weight: 1.42 });
      cy += 2;
      drawBlock(img, s.summary, cx, cy, cellW, sumSize, sumLH, 3, COL.body, { weight: 1.2 });
    }
    gy += rowHs[r] + ROW_GAP;
  }
  y = gy - ROW_GAP + 5;

  // --- Also-today strip --------------------------------------------------------
  const stripItems = brief.strip;
  const stripTextSize = 18.5, stripLH = 23;
  const stripPadX = 22;
  const stripTextW = CW - stripPadX * 2 - 20;
  let stripLinesTotal = 0;
  for (const item of stripItems) {
    const n = wrapText(item, stripTextSize, stripTextW, 0).length;
    if (n > 1) LAYOUT_WARNINGS.push('strip item wraps to ' + n + ' lines: ' + item);
    stripLinesTotal += n;
  }
  const stripH = 8 + 20 + stripLinesTotal * stripLH + 8;
  if (y + stripH > 992) LAYOUT_WARNINGS.push('strip overflows: bottom at ' + Math.round(y + stripH) + ' (limit 992)');
  img.fillRect(M, y, CW, stripH, COL.stripBg);
  img.fillRect(M, y, CW, 4, COL.accent);
  drawText(img, 'ALSO TODAY', M + stripPadX, y + 26, 16.5, COL.stripAccent, { tracking: 3.2, weight: 1.35 });
  let sy = y + 28;
  for (const item of stripItems) {
    const lines = fitLines(item, stripTextSize, stripTextW, 2, 0);
    img.fillRect(M + stripPadX + 1, sy + 7, 7, 7, COL.stripAccent);
    for (let i = 0; i < lines.length; i++) {
      drawText(img, lines[i], M + stripPadX + 20, sy + stripTextSize + i * stripLH, stripTextSize, COL.stripText, { weight: 1.22 });
    }
    sy += lines.length * stripLH;
  }
  y += stripH;

  // --- Footer ------------------------------------------------------------------
  const fy = CANVAS_H - 26;
  img.hline(M, fy - 14, CW, 1.2, COL.rule);
  drawText(img, 'Sources: AFP, Reuters', M, fy + 4, 13.5, COL.faint, { tracking: 0.6, weight: 1.15 });
  const right = 'WORLD NEWS';
  const rw = textWidth(right, 13.5, 2);
  drawText(img, right, M + CW - rw, fy + 4, 13.5, COL.faint, { tracking: 2, weight: 1.15 });

  return img;
}

// ---------------------------------------------------------------------------
// Gate self-check (same behavior as the kit starter's picture refusals):
// name on stderr each limit the rendered PNG is past. The gate refuses a
// picture past them, not this program, which writes it either way.
// ---------------------------------------------------------------------------
function pictureRefusals(png, limits) {
  const n = (v) => v.toLocaleString('en-US');
  const found = [];
  if (png.length > limits.max_bytes) found.push('picture cap: entry.png is ' + n(png.length) + ' bytes (max ' + n(limits.max_bytes) + ')');
  const sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
  let w = 0, h = 0;
  if (png.length >= 24 && sig.every((v, i) => png[i] === v) && png.toString('ascii', 12, 16) === 'IHDR') {
    w = png.readUInt32BE(16); h = png.readUInt32BE(20);
  }
  if (!w || !h) found.push('picture: entry.png is not a PNG whose size can be read');
  else if (w > limits.max_width || h > limits.max_height) found.push('picture cap: entry.png is ' + w + 'x' + h + ' pixels (max ' + limits.max_width + 'x' + limits.max_height + ')');
  if (found.length === 0) return [];
  const facts = w ? n(png.length) + ' bytes, ' + w + 'x' + h + ' pixels' : n(png.length) + ' bytes';
  return ['main.ts: wrote entry.png (' + facts + '), but the gate refuses it (' + found.length + (found.length === 1 ? ' reason' : ' reasons') + '):',
    ...found.map((line) => '  ' + line)];
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
function main() {
  const img = renderEntry(BRIEF);
  const png = encodePNG(img);
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'entry.png');
  fs.writeFileSync(outPath, png);
  for (const line of LAYOUT_WARNINGS) console.error('layout: ' + line);
  for (const line of pictureRefusals(png, { max_bytes: 1048576, max_width: 1024, max_height: 1024 })) console.error(line);
  process.stdout.write('Wrote ' + outPath + ' (' + png.length + ' bytes, ' + CANVAS_W + 'x' + CANVAS_H + ')\n');
}

main();
