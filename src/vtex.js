// Dependency-free Source 2 .vtex_c writer (RGBA8888), modelled on Deadlock's
// materials/particle/warp_circle_convex_01.vtex_c. Works in browsers and Node 18+.
//
// File layout (all little-endian):
//   0x00 u32 size of everything before the mip data, u16 header ver 12, u16 ver 1,
//        u32 block table offset (8), u32 block count (2)
//   0x10 block table: [RED2, DATA], each = 4cc, u32 offset (relative to the offset field), u32 size
//   0x30 RED2 block (binary KV3, build-tool metadata, copied from the reference), data starts 16-aligned
//   DATA block: VTEX header, extra data (fallback bits, metadata), then outside the block the
//   mip pixels, SMALLEST mip first, uncompressed.

const RED2_B64 = 'BDNWS3wWEnTpBphGr/LmPrWQN+cBAAAAAAAAQAMAAACWAAAAAAAAAJkDAAATAAcA/QUAAGQDAAAAAAAAAAAAAAAAAAAAAAAAogMLAwAtAAAACgABAPANBgAAAAEAAAACAAAAAwAAAAQAAAAFAAAAZfsrkRwAVwcAAAAIKAAbCSgAT8JO0q8oAAEbCigASEjPhzgoABMLgAATDCQA9wYNAAAADgAAAA8AAAAQAAAAEQAAABIcABMTHAAuFAAcAB8VHAAIHxYcAAgfFxwACBMYHAAuGQAcABMCHAAfGhwACA/EAAEfG1QACBscHABTAACASRIIAAQkAC4dAEAAEx5EANMfAAAAIAAAACEAAAAiIAAAZAEXIyAAGyQgAAgcAB4lHAABwAETJqgBEycIABMoCAATKegBkyoAAAArAAAALBgA8F1tX0lucHV0RGVwZW5kZW5jaWVzAG1fUmVsYXRpdmVGaWxlbmFtZQBtYXRlcmlhbHMvcGFydGljbGUvd2FycF9jaXJjbGVfY29udmV4XzAxLnBzZABtX1NlYXJjaFBhdGgAY2l0YWRlbABtX25OAOBDUkMAbV9iT3B0aW9uYRcAEGIXAGBFeGlzdHMOAFFJc0dhbXkAD3UAFz90eHQtABeydnRleABtX0FkZGmEAA8BAQF8QXJndW1lbhcAoFBhcmFtZXRlck4VAbJfX19PdmVycmlkZUQAaGF0YV9fXygA8gNUeXBlAEJpbmFyeUJsb2JBcmcJAZtuZ2VycHJpbnQPAPAARGVmYXVsdABldGMASW50MABwZmFzdABmaS0B8BBodWVTaGlmdEZpeHVwAGxpZ2h0bWFwTWF4UmVzb2x1zwBRAEZsb2E4AFFJbWFnZXEA8AVheGNvbXBpbGVkdGV4dHVyZXJlcxYAtW1pcHNpemUAbWluCwCLX1NwZWNpYWz5AIJTdHJpbmcAVEAAIiBDUABgciBWZXJzdgAkbV8TALNJZGVudGlmaWVyABMAAzUAAOoAQFVzZXImAQ9JAAaFIE1pcCBCb3ghAOlFbmNvZGUgUXVhbGl0ebgBAaUCIGVkKwIQc4EAQGhpbGQJAXB1cmNlTGlzWwG1V2Vha1JlZmVyZW4UAAKcAkVhYmxljgApSXM9AAAlAHV1YmFzc2V0PQAWcxUAAKUBIWluhQDyAnMACRgJBgYMDg0OBgYMDQ0ODAAQCBUALw8PBAAPIAwMCAABQwBADwYGEAQAwAwICAgJDwEBAN3u/w==';

const FMT_RGBA8888 = 4;
const FLAG_NO_LOD = 8;
const FALLBACK_BYTES = 1024; // 8x8 BC7 blocks = 32x32 thumbnail
const METADATA_BYTES = 128;
const EXTRA_SHEET = 2;

// Sprite sheet extra data (VTEX_EXTRA_DATA_SHEET), laid out like the game's animated
// textures (e.g. materials/particle/anime/fire/fire_stylized_d_loop.vtex_c): one looping
// sequence; per frame a display time and one image rect (cropped rect = uncropped rect).
// Offsets are relative to the field that holds them.
//   0  u32 sequences offset (8), u32 sequence count (1)
//   8  sequence: u32 id, u8 clamp, u8 alphaCrop, u8 noColor, u8 noAlpha,
//      u32 frames offset, u32 frame count, f32 total time, u32 name offset,
//      u32 float params offset, u32 float params count
//   40 name "0"
//   44 frames: f32 display time, u32 images offset, u32 image count (12 bytes each)
//   then images: uvCropped min.xy max.xy, uvUncropped min.xy max.xy (32 bytes each)
function sheetBytes(frames) {
  const n = frames.length, total = frames.reduce((s, f) => s + f.time, 0);
  const out = new Uint8Array(44 + n * 44), dv = new DataView(out.buffer);
  dv.setUint32(0, 8, true); dv.setUint32(4, 1, true);
  dv.setUint32(16, 44 - 16, true); dv.setUint32(20, n, true);
  dv.setFloat32(24, total, true);
  dv.setUint32(28, 40 - 28, true);
  out[40] = 0x30; // "0"
  for (let i = 0; i < n; i++) {
    const f = 44 + i * 12, img = 44 + n * 12 + i * 32;
    dv.setFloat32(f, frames[i].time, true);
    dv.setUint32(f + 4, img - (f + 4), true);
    dv.setUint32(f + 8, 1, true);
    for (let k = 0; k < 4; k++) {
      dv.setFloat32(img + k * 4, frames[i].rect[k], true);
      dv.setFloat32(img + 16 + k * 4, frames[i].rect[k], true);
    }
  }
  return out;
}

function b64(s) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Box-filter resample (exact 2x2 average when halving, nearest when enlarging).
function resize(src, sw, sh, dw, dh) {
  const out = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor((y * sh) / dh), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor((x * sw) / dw), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / dw));
      const s = [0, 0, 0, 0];
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++)
          for (let c = 0; c < 4; c++) s[c] += src[(yy * sw + xx) * 4 + c];
      const n = (y1 - y0) * (x1 - x0), o = (y * dw + x) * 4;
      for (let c = 0; c < 4; c++) out[o + c] = Math.round(s[c] / n);
    }
  }
  return out;
}

const W4 = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64];

// Minimal BC7 encoder: mode 6 (one subset, 7-bit RGBA endpoints + p-bit, 4-bit indices).
function bc7Block(px /* 16 RGBA pixels, Uint8Array(64) */) {
  const lo = [255, 255, 255, 255], hi = [0, 0, 0, 0];
  for (let i = 0; i < 16; i++)
    for (let c = 0; c < 4; c++) {
      lo[c] = Math.min(lo[c], px[i * 4 + c]);
      hi[c] = Math.max(hi[c], px[i * 4 + c]);
    }
  const quant = (e) => {
    let p = 0;
    for (let c = 0; c < 4; c++) p += e[c] & 1;
    p = p >= 2 ? 1 : 0;
    return { p, q: e.map((v) => Math.max(0, Math.min(127, Math.round((v - p) / 2)))) };
  };
  let a = quant(lo), b = quant(hi);
  const rec = (e) => e.q.map((q) => (q << 1) | e.p);
  const idxFor = () => {
    const e0 = rec(a), e1 = rec(b), d = e1.map((v, c) => v - e0[c]);
    const dd = d.reduce((s, v) => s + v * v, 0), idx = [];
    for (let i = 0; i < 16; i++) {
      let t = 0;
      if (dd > 0) for (let c = 0; c < 4; c++) t += (px[i * 4 + c] - e0[c]) * d[c];
      t = dd > 0 ? t / dd : 0;
      idx.push(Math.max(0, Math.min(15, Math.round(t * 15))));
    }
    return idx;
  };
  let idx = idxFor();
  if (idx[0] >= 8) { [a, b] = [b, a]; idx = idx.map((v) => 15 - v); }
  const bits = [];
  const put = (v, n) => { for (let i = 0; i < n; i++) bits.push((v >> i) & 1); };
  put(1 << 6, 7);
  for (let c = 0; c < 4; c++) { put(a.q[c], 7); put(b.q[c], 7); }
  put(a.p, 1); put(b.p, 1);
  idx.forEach((v, i) => put(v, i === 0 ? 3 : 4));
  const out = new Uint8Array(16);
  bits.forEach((bit, i) => { out[i >> 3] |= bit << (i & 7); });
  return out;
}

function bc7Image(px, w, h) {
  const out = new Uint8Array((w / 4) * (h / 4) * 16), blk = new Uint8Array(64);
  let o = 0;
  for (let by = 0; by < h; by += 4)
    for (let bx = 0; bx < w; bx += 4) {
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++)
          for (let c = 0; c < 4; c++) blk[(y * 4 + x) * 4 + c] = px[((by + y) * w + bx + x) * 4 + c];
      out.set(bc7Block(blk), o);
      o += 16;
    }
  return out;
}

/**
 * @param {Uint8Array} rgba  width*height*4 bytes, straight RGBA, row 0 = top
 * @param {{time: number, rect: number[]}[]} [opts.sheet] animation frames: seconds shown, UV rect [x0, y0, x1, y1]
 * @returns {Uint8Array} .vtex_c file
 */
export function encodeVtex(rgba, width, height, { mipmaps = true, sheet = null } = {}) {
  const ok = (n) => Number.isInteger(n) && n >= 1 && n <= 4096 && (n & (n - 1)) === 0;
  if (!ok(width) || !ok(height)) throw new RangeError('width/height must be powers of two in 1..4096');
  if (rgba.length !== width * height * 4) throw new RangeError('rgba length does not match width*height*4');

  // mip chain, largest first
  const mips = [{ w: width, h: height, d: rgba }];
  while (mipmaps && (mips[mips.length - 1].w > 1 || mips[mips.length - 1].h > 1)) {
    const m = mips[mips.length - 1], w = Math.max(1, m.w >> 1), h = Math.max(1, m.h >> 1);
    mips.push({ w, h, d: resize(m.d, m.w, m.h, w, h) });
  }

  // reflectivity: mean linear RGB + mean alpha
  const lin = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const s = i / 255; lin[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }
  const small = mips[mips.length - 1], refl = [0, 0, 0, 0], n = small.w * small.h;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) refl[c] += lin[small.d[i * 4 + c]];
    refl[3] += small.d[i * 4 + 3] / 255;
  }

  const fallback = bc7Image(resize(rgba, width, height, 32, 32), 32, 32);
  const red2 = b64(RED2_B64);

  const dataStart = Math.ceil((0x30 + red2.length) / 16) * 16;
  const sheetData = sheet ? sheetBytes(sheet) : null;
  const extras = sheetData ? 3 : 2;
  const hdrLen = 40 + extras * 12; // VTEX header + extra-data entries
  const dataSize = hdrLen + FALLBACK_BYTES + METADATA_BYTES + (sheetData?.length ?? 0);
  const headSize = dataStart + dataSize;
  const mipBytes = mips.reduce((s, m) => s + m.w * m.h * 4, 0);
  const out = new Uint8Array(headSize + mipBytes);
  const dv = new DataView(out.buffer);

  dv.setUint32(0, headSize, true);
  dv.setUint16(4, 12, true);
  dv.setUint16(6, 1, true);
  dv.setUint32(8, 8, true);
  dv.setUint32(12, 2, true);
  out.set([0x52, 0x45, 0x44, 0x32], 0x10); // RED2
  dv.setUint32(0x14, 0x30 - 0x14, true);
  dv.setUint32(0x18, red2.length, true);
  out.set([0x44, 0x41, 0x54, 0x41], 0x1c); // DATA
  dv.setUint32(0x20, dataStart - 0x20, true);
  dv.setUint32(0x24, dataSize, true);
  out.set(red2, 0x30);

  let p = dataStart;
  dv.setUint16(p, 1, true);
  dv.setUint16(p + 2, mipmaps ? 0 : FLAG_NO_LOD, true);
  for (let c = 0; c < 4; c++) dv.setFloat32(p + 4 + c * 4, refl[c] / n, true);
  dv.setUint16(p + 20, width, true);
  dv.setUint16(p + 22, height, true);
  dv.setUint16(p + 24, 1, true);
  out[p + 26] = FMT_RGBA8888;
  out[p + 27] = mips.length;
  dv.setUint32(p + 28, 0, true); // picmip0 res
  dv.setUint32(p + 32, 8, true); // extra data offset
  dv.setUint32(p + 36, extras, true); // extra data count
  // entries: offsets are relative to their own offset field
  const e0 = p + 40, e1 = p + 52, fbPos = p + hdrLen, mdPos = fbPos + FALLBACK_BYTES;
  dv.setUint32(e0, 1, true); dv.setUint32(e0 + 4, fbPos - (e0 + 4), true); dv.setUint32(e0 + 8, FALLBACK_BYTES, true);
  dv.setUint32(e1, 3, true); dv.setUint32(e1 + 4, mdPos - (e1 + 4), true); dv.setUint32(e1 + 8, METADATA_BYTES, true);
  out.set(fallback, fbPos);
  if (sheetData) {
    const e2 = p + 64, shPos = mdPos + METADATA_BYTES;
    dv.setUint32(e2, EXTRA_SHEET, true); dv.setUint32(e2 + 4, shPos - (e2 + 4), true); dv.setUint32(e2 + 8, sheetData.length, true);
    out.set(sheetData, shPos);
  }
  // metadata block stays zero (no display rect, range min/max 0), as in the reference

  let o = headSize;
  for (let i = mips.length - 1; i >= 0; i--) { out.set(mips[i].d, o); o += mips[i].d.length; } // smallest first
  return out;
}
