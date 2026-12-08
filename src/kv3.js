// Binary KeyValues3 (Source 2) encoder. Dependency free, no DOM or Node APIs.
//
// Output variant: KV3 version 4 ("KV3\x04" magic), uncompressed by default
// (compression method 0, which the game itself uses for some resources), with an
// optional LZ4 mode that emits a literal-only LZ4 block (valid LZ4, no size gain)
// to mirror the compression method used by shipped particle files.
//
// JS value mapping
//   null, true/false, string        -> null, bool, string
//   integer number                  -> int   (INT32, or INT64 if it does not fit; 0/1 use the compact opcodes)
//   non-integer number              -> double
//   Array                           -> array (homogeneous non-empty arrays are written as typed arrays, like the game does)
//   plain object                    -> object (insertion order kept)
//   int(n) uint(n) int64 uint64 float(n) double(n) resource(name) flagged(v, flag) -> explicit wrappers

export const Flag = Object.freeze({
  RESOURCE: 1, // text: resource:"..."
  RESOURCE_NAME: 2, // text: resource_name:"..."
  PANORAMA: 8,
  SOUNDEVENT: 16,
  SUBCLASS: 32, // text: subclass:{...}
});

class Num {
  constructor(kind, value) { this.kind = kind; this.value = value; }
}
class Flagged {
  constructor(value, flag) { this.value = value; this.flag = flag; }
}

export const int = (n) => new Num('int', n); // int32 if it fits else int64
export const uint = (n) => new Num('uint', n); // uint32 if it fits else uint64
export const int64 = (n) => new Num('int64', n);
export const uint64 = (n) => new Num('uint64', n);
export const float = (n) => new Num('float', n); // 32 bit float
export const double = (n) => new Num('double', n);
export const flagged = (value, flag) => new Flagged(value, flag);
export const resource = (name) => new Flagged(String(name), Flag.RESOURCE);
export const resourceName = (name) => new Flagged(String(name), Flag.RESOURCE_NAME);
// Collect every string carrying `flag` anywhere in a value tree (used to build resource reference lists).
export function collectFlaggedStrings(v, flag, out = new Set()) {
  if (v instanceof Flagged) {
    if (v.flag === flag && typeof v.value === 'string') out.add(v.value);
    collectFlaggedStrings(v.value, flag, out);
  } else if (Array.isArray(v)) {
    for (const x of v) collectFlaggedStrings(x, flag, out);
  } else if (v && typeof v === 'object' && !(v instanceof Num)) {
    for (const k of Object.keys(v)) collectFlaggedStrings(v[k], flag, out);
  }
  return out;
}
export const subclass = (obj) => new Flagged(obj, Flag.SUBCLASS);

// Node type ids
const T = {
  NULL: 1, BOOL: 2, INT64: 3, UINT64: 4, DOUBLE: 5, STRING: 6, ARRAY: 8, OBJECT: 9,
  INT32: 11, UINT32: 12, TRUE: 13, FALSE: 14, I64_0: 15, I64_1: 16, D0: 17, D1: 18,
  FLOAT: 19, ARR_TYPED: 10, ARR_BYTE_LEN: 24, U32_0: 26, U32_1: 27,
};

class Lane {
  constructor() { this.buf = new Uint8Array(256); this.dv = new DataView(this.buf.buffer); this.len = 0; }
  need(n) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const nb = new Uint8Array(cap);
    nb.set(this.buf);
    this.buf = nb; this.dv = new DataView(nb.buffer);
  }
  u8(v) { this.need(1); this.buf[this.len++] = v; }
  i16(v) { this.need(2); this.dv.setInt16(this.len, v, true); this.len += 2; }
  i32(v) { this.need(4); this.dv.setInt32(this.len, v, true); this.len += 4; }
  u32(v) { this.need(4); this.dv.setUint32(this.len, v, true); this.len += 4; }
  f32(v) { this.need(4); this.dv.setFloat32(this.len, v, true); this.len += 4; }
  f64(v) { this.need(8); this.dv.setFloat64(this.len, v, true); this.len += 8; }
  i64(v) { this.need(8); this.dv.setBigInt64(this.len, BigInt(v), true); this.len += 8; }
  u64(v) { this.need(8); this.dv.setBigUint64(this.len, BigInt(v), true); this.len += 8; }
  bytes(a) { this.need(a.length); this.buf.set(a, this.len); this.len += a.length; }
  align(a) { while (this.len % a) this.u8(0); }
  view() { return this.buf.subarray(0, this.len); }
}

const utf8 = new TextEncoder();
const I32_MIN = -2147483648, I32_MAX = 2147483647;
const fitsI32 = (v) => typeof v === 'bigint' ? v >= -2147483648n && v <= 2147483647n : v >= I32_MIN && v <= I32_MAX;
const fitsU32 = (v) => typeof v === 'bigint' ? v >= 0n && v <= 4294967295n : v >= 0 && v <= 4294967295;

class Writer {
  constructor() {
    this.b1 = new Lane(); this.b2 = new Lane(); this.b4 = new Lane(); this.b8 = new Lane();
    this.types = new Lane();
    this.strings = new Map();
    this.objects = 0; this.arrays = 0;
    this.b4.u32(0); // string count, patched later
  }
  sid(s) {
    if (s === '') return -1;
    let id = this.strings.get(s);
    if (id === undefined) { id = this.strings.size; this.strings.set(s, id); }
    return id;
  }
  type(t, flag) {
    if (flag) { this.types.u8(t | 0x80); this.types.u8(flag); } else this.types.u8(t);
  }
  value(v, flag = 0) {
    if (v instanceof Flagged) return this.value(v.value, v.flag);
    if (v === null || v === undefined) return this.type(T.NULL, flag);
    if (typeof v === 'boolean') return this.type(v ? T.TRUE : T.FALSE, flag);
    if (typeof v === 'string') { this.type(T.STRING, flag); this.b4.i32(this.sid(v)); return; }
    if (typeof v === 'number' || typeof v === 'bigint') {
      return this.num(typeof v === 'number' && !Number.isInteger(v) ? new Num('double', v) : new Num('int', v), flag);
    }
    if (v instanceof Num) return this.num(v, flag);
    if (Array.isArray(v)) return this.array(v, flag);
    if (typeof v === 'object') { this.type(T.OBJECT, flag); this.objectPayload(v); return; }
    throw new TypeError('kv3: unsupported value ' + String(v));
  }
  num(n, flag) {
    const v = n.value;
    switch (n.kind) {
      case 'int':
        if (v == 0) return this.type(T.I64_0, flag);
        if (v == 1) return this.type(T.I64_1, flag);
        if (fitsI32(v)) { this.type(T.INT32, flag); this.b4.i32(Number(v)); return; }
        this.type(T.INT64, flag); this.b8.i64(v); return;
      case 'uint':
        if (v == 0) return this.type(T.U32_0, flag);
        if (v == 1) return this.type(T.U32_1, flag);
        if (fitsU32(v)) { this.type(T.UINT32, flag); this.b4.u32(Number(v)); return; }
        this.type(T.UINT64, flag); this.b8.u64(v); return;
      case 'int64': this.type(T.INT64, flag); this.b8.i64(v); return;
      case 'uint64': this.type(T.UINT64, flag); this.b8.u64(v); return;
      case 'float': this.type(T.FLOAT, flag); this.b4.f32(v); return;
      case 'double':
        if (Object.is(v, 0)) return this.type(T.D0, flag);
        if (v === 1) return this.type(T.D1, flag);
        this.type(T.DOUBLE, flag); this.b8.f64(v); return;
      default: throw new TypeError('kv3: bad number kind ' + n.kind);
    }
  }
  objectPayload(v) {
    this.objects++;
    const keys = Object.keys(v).filter((k) => v[k] !== undefined);
    this.b4.i32(keys.length);
    for (const k of keys) {
      // reader order: type (types lane), name id (4 byte lane), then the value payload
      this.b4.i32(this.sid(k));
      this.value(v[k]);
    }
  }
  // Payload of one typed-array element whose type (and flag) is stored once for the whole array.
  elem(x, t) {
    x = x instanceof Flagged ? x.value : x;
    const n = x instanceof Num ? x.value : x;
    switch (t) {
      case T.BOOL: this.b1.u8(x ? 1 : 0); break;
      case T.STRING: this.b4.i32(this.sid(x)); break;
      case T.INT32: this.b4.i32(Number(n)); break;
      case T.UINT32: this.b4.u32(Number(n)); break;
      case T.INT64: this.b8.i64(n); break;
      case T.UINT64: this.b8.u64(n); break;
      case T.DOUBLE: this.b8.f64(n); break;
      case T.FLOAT: this.b4.f32(n); break;
      case T.OBJECT: this.objectPayload(x); break;
      default: throw new Error('kv3: bad typed element type ' + t);
    }
  }
  array(a, flag) {
    this.arrays++;
    // The game stores homogeneous arrays as typed arrays: one type for all elements, no per-element type bytes.
    const et = a.length ? typedElementType(a) : null;
    if (et) {
      if (a.length < 256) { this.type(T.ARR_BYTE_LEN, flag); this.b1.u8(a.length); }
      else { this.type(T.ARR_TYPED, flag); this.b4.i32(a.length); }
      this.type(et.t, et.flag);
      for (const x of a) this.elem(x, et.t);
      return;
    }
    this.type(T.ARRAY, flag);
    this.b4.i32(a.length);
    for (const x of a) this.value(x);
  }
}

// Element type shared by every element of `a`, or null (mixed, nested arrays, nulls, compact 0/1 kinds are not distinguished).
function typedElementType(a) {
  let res = null;
  for (let x of a) {
    let flag = 0;
    if (x instanceof Flagged) { flag = x.flag; x = x.value; }
    let t;
    if (typeof x === 'boolean') t = T.BOOL;
    else if (typeof x === 'string') t = T.STRING;
    else if (typeof x === 'number') t = Number.isInteger(x) ? (fitsI32(x) ? T.INT32 : T.INT64) : T.DOUBLE;
    else if (typeof x === 'bigint') t = fitsI32(x) ? T.INT32 : T.INT64;
    else if (x instanceof Num) {
      switch (x.kind) {
        case 'int': t = fitsI32(x.value) ? T.INT32 : T.INT64; break;
        case 'uint': t = fitsU32(x.value) ? T.UINT32 : T.UINT64; break;
        case 'int64': t = T.INT64; break;
        case 'uint64': t = T.UINT64; break;
        case 'float': t = T.FLOAT; break;
        case 'double': t = T.DOUBLE; break;
        default: return null;
      }
    } else if (x && typeof x === 'object' && !Array.isArray(x)) t = T.OBJECT;
    else return null;
    if (res && (res.t !== t || res.flag !== flag)) return null;
    res = { t, flag };
  }
  return res;
}

// Literal-only LZ4 block: a single sequence holding all bytes, valid for any LZ4 block decoder.
function lz4Literals(src) {
  const n = src.length;
  const ext = n >= 15 ? Math.floor((n - 15) / 255) + 1 : 0;
  const out = new Uint8Array(1 + ext + n);
  out[0] = Math.min(n, 15) << 4;
  let p = 1;
  if (n >= 15) { let r = n - 15; while (r >= 255) { out[p++] = 255; r -= 255; } out[p++] = r; }
  out.set(src, p);
  return out;
}

export function guidBytes(guid) {
  const h = guid.replace(/[{}-]/g, '');
  if (h.length !== 32) throw new Error('bad guid ' + guid);
  const b = new Uint8Array(16);
  for (let i = 0; i < 16; i++) b[i] = parseInt(h.substr(i * 2, 2), 16);
  // Microsoft GUID layout: first three fields little endian
  const sw = (i, j) => { const t = b[i]; b[i] = b[j]; b[j] = t; };
  sw(0, 3); sw(1, 2); sw(4, 5); sw(6, 7);
  return b;
}

// KV3 format ids ("format:vpcf61:version{...}" in the text header)
export const FORMATS = {
  generic: '7412167c-06e9-4698-aff2-e63eb59037e7',
  vpcf61: '39d3ce1d-9442-4407-9b78-8317145b1732', // most common in the game (with m_nBehaviorVersion 12)
  vpcf62: 'c135a90d-ef52-47fa-a9b8-83a382a77471',
  vpcf63: 'a6e6a69e-52d3-4527-8b9c-ff3bb91aca3e',
  vpcf64: 'c95f3434-dfef-4a35-9913-024beddb416a',
  vpcf65: '48e806a9-c210-4cd8-811a-38b5ef63b195',
  vpcf66: 'dd571be4-586e-4f41-8b2d-5bbc969e1c53', // newest seen
};

/**
 * Encode a JS value as a binary KV3 block (version 4).
 * @param {*} root
 * @param {{format?: string, compression?: 'none'|'lz4'}} [opts] format = FORMATS key or guid string
 * @returns {Uint8Array}
 */
export function encodeKV3(root, opts = {}) {
  const fmt = opts.format || 'generic';
  const lz4 = opts.compression === 'lz4';
  const w = new Writer();
  w.value(root);
  w.b4.dv.setUint32(0, w.strings.size, true);

  // Single buffer: lanes (aligned relative to buffer start), strings, types, trailer
  const buf = new Lane();
  buf.bytes(w.b1.view());
  if (w.b2.len) { buf.align(2); buf.bytes(w.b2.view()); }
  buf.align(4); buf.bytes(w.b4.view());
  buf.align(8); buf.bytes(w.b8.view()); // v4 aligns even when empty
  const stringsStart = buf.len;
  for (const s of w.strings.keys()) { buf.bytes(utf8.encode(s)); buf.u8(0); }
  buf.bytes(w.types.view());
  const countTypes = buf.len - stringsStart;
  buf.u32(0xFFEEDD00);

  const raw = buf.view();
  const payload = lz4 ? lz4Literals(raw) : raw;
  const hdr = new Lane();
  hdr.u32(0x4B563304);
  hdr.bytes(guidBytes(FORMATS[fmt] || fmt));
  hdr.u32(lz4 ? 1 : 0);
  hdr.need(4); hdr.dv.setUint16(hdr.len, 0, true); hdr.dv.setUint16(hdr.len + 2, lz4 ? 0x4000 : 0, true); hdr.len += 4;
  hdr.u32(w.b1.len);
  hdr.u32(w.b4.len / 4);
  hdr.u32(w.b8.len / 8);
  hdr.u32(countTypes);
  hdr.need(4); hdr.dv.setUint16(hdr.len, Math.min(w.objects, 65535), true); hdr.dv.setUint16(hdr.len + 2, Math.min(w.arrays, 65535), true); hdr.len += 4;
  hdr.u32(raw.length);
  hdr.u32(payload.length);
  hdr.u32(0); // binary blob count
  hdr.u32(0); // binary blob bytes
  hdr.u32(w.b2.len / 2);
  hdr.u32(0); // block compressed sizes bytes
  hdr.bytes(payload);
  return hdr.view().slice();
}
