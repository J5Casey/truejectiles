// Round-trip test: encode -> Source2Viewer-CLI decode to PNG -> compare pixels.
// Run: node truejectiles/test/vtex.test.mjs
import { encodeVtex } from '../src/vtex.js';
import { inflateSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(root, 'tools/s2v/Source2Viewer-CLI');
const scratch = mkdtempSync(join(tmpdir(), 'vtex-'));

function decodePng(buf) {
  let p = 8, w, h, ct, idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; if (d[8] !== 8 || d[12]) throw new Error('unsupported png'); }
    if (type === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
  if (!ch) throw new Error('unsupported colour type ' + ct);
  const raw = inflateSync(Buffer.concat(idat)), stride = w * ch, out = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? line[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      let v = line[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[i] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const s = x * ch, o = (y * w + x) * 4;
      if (ch === 4) line.copy(out, o, s, s + 4);
      else if (ch === 3) { line.copy(out, o, s, s + 3); out[o + 3] = 255; }
      else { out[o] = out[o + 1] = out[o + 2] = line[s]; out[o + 3] = ch === 2 ? line[s + 1] : 255; }
    }
    prev = line;
  }
  return { w, h, data: out };
}

function resizeBox(src, sw, sh, dw, dh) { // simple area resampler
  const out = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    const y0 = Math.floor(y * sh / dh), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sh / dh));
    const x0 = Math.floor(x * sw / dw), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sw / dw));
    const s = [0, 0, 0, 0]; let n = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++, n++) for (let c = 0; c < 4; c++) s[c] += src[(yy * sw + xx) * 4 + c];
    for (let c = 0; c < 4; c++) out[(y * dw + x) * 4 + c] = Math.round(s[c] / n);
  }
  return out;
}

function roundTrip(name, rgba, w, h, opts) {
  const dir = join(scratch, name);
  const file = join(scratch, name + '.vtex_c');
  writeFileSync(file, encodeVtex(rgba, w, h, opts));
  execFileSync(CLI, ['-i', file, '-d', '-o', dir, '-q'], { stdio: 'pipe' });
  const png = readdirSync(dir, { recursive: true }).find((f) => f.endsWith('.png'));
  if (!png) throw new Error(name + ': no png produced');
  const d = decodePng(readFileSync(join(dir, png)));
  if (d.w !== w || d.h !== h) throw new Error(`${name}: size ${d.w}x${d.h} != ${w}x${h}`);
  let bad = 0;
  for (let i = 0; i < w * h; i++) {
    // fully transparent pixels may lose colour in a viewer; compare colour only where alpha > 0
    const a = rgba[i * 4 + 3];
    for (let c = 0; c < 4; c++) if (d.data[i * 4 + c] !== rgba[i * 4 + c] && !(a === 0 && c < 3)) { bad++; break; }
  }
  if (bad) throw new Error(`${name}: ${bad}/${w * h} pixels differ`);
  console.log(`ok  ${name} ${w}x${h} mips=${opts?.mipmaps === false ? 'off' : 'on'}`);
}

try {
  const q = new Uint8Array(256 * 256 * 4);
  const cols = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const c = cols[(y >= 128 ? 2 : 0) + (x >= 128 ? 1 : 0)], o = (y * 256 + x) * 4;
    q[o] = (c[0] * (x + 1)) >> 8; q[o + 1] = (c[1] * (y + 1)) >> 8; q[o + 2] = c[2] ? 255 - (x >> 1) : 40; q[o + 3] = 255 - (x ^ y) % 100;
  }
  roundTrip('quadrants', q, 256, 256);
  roundTrip('quadrants-nomip', q, 256, 256, { mipmaps: false });
  roundTrip('one', new Uint8Array([12, 200, 99, 255]), 1, 1);
  const r = new Uint8Array(64 * 16 * 4).map((_, i) => (i * 37 + (i >> 5)) & 255);
  roundTrip('64x16', r, 64, 16);

  const big = decodePng(readFileSync(join(root, 'mods/truejectiles/src/true.png')));
  console.log(`true.png ${big.w}x${big.h}`);
  roundTrip('true1024', resizeBox(big.data, big.w, big.h, 1024, 1024), 1024, 1024);

  // mip order check: header says smallest first, so the last bytes are the base level
  const t = encodeVtex(q, 256, 256), base = q.subarray(0, 4);
  const off = t.length - 256 * 256 * 4;
  if (!base.every((v, i) => t[off + i] === v)) throw new Error('base mip is not stored last');
  console.log('ok  mip order (smallest first)');
  console.log('ALL PASSED');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
