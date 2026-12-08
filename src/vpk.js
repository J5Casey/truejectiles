// Minimal Valve VPK v2 writer (single-file *_dir.vpk, all data embedded). No deps, works in browser + Node.
// files: [{path: "particles/foo/bar.vpcf_c", data: Uint8Array}]
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const enc = new TextEncoder();
const cstr = (s) => [...enc.encode(s), 0];

export async function md5(bytes) {
  // Web Crypto has no MD5; tiny implementation.
  const K = new Uint32Array(64).map((_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const len = bytes.length, padLen = ((len + 8) >> 6) * 64 + 64;
  const m = new Uint8Array(padLen); m.set(bytes); m[len] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(padLen - 8, (len * 8) >>> 0, true); dv.setUint32(padLen - 4, Math.floor(len / 2 ** 29), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let o = 0; o < padLen; o += 64) {
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + dv.getUint32(o + g * 4, true)) >>> 0;
      A = D; D = C; C = B;
      const s = S[(i >> 4) * 4 + (i % 4)];
      B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16), ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => ov.setUint32(i * 4, v, true));
  return out;
}

export async function buildVpk(files) {
  // group by extension -> directory -> files
  const tree = new Map();
  for (const f of files) {
    const p = f.path.replace(/\\/g, "/").toLowerCase();
    const slash = p.lastIndexOf("/"), dot = p.lastIndexOf(".");
    const dir = slash < 0 ? " " : p.slice(0, slash);
    const name = p.slice(slash + 1, dot < 0 ? undefined : dot);
    const ext = dot < 0 ? " " : p.slice(dot + 1);
    if (!tree.has(ext)) tree.set(ext, new Map());
    const dirs = tree.get(ext);
    if (!dirs.has(dir)) dirs.set(dir, []);
    dirs.get(dir).push({ name, data: f.data });
  }
  const treeBytes = [], blobs = [];
  let offset = 0;
  for (const [ext, dirs] of tree) {
    treeBytes.push(...cstr(ext));
    for (const [dir, list] of dirs) {
      treeBytes.push(...cstr(dir));
      for (const { name, data } of list) {
        treeBytes.push(...cstr(name));
        const e = new DataView(new ArrayBuffer(18));
        e.setUint32(0, crc32(data), true);
        e.setUint16(4, 0, true);        // preload bytes
        e.setUint16(6, 0x7fff, true);   // archive index: data lives in this _dir file
        e.setUint32(8, offset, true);
        e.setUint32(12, data.length, true);
        e.setUint16(16, 0xffff, true);
        treeBytes.push(...new Uint8Array(e.buffer));
        blobs.push(data); offset += data.length;
      }
      treeBytes.push(0);
    }
    treeBytes.push(0);
  }
  treeBytes.push(0);
  const treeArr = Uint8Array.from(treeBytes);
  const header = new DataView(new ArrayBuffer(28));
  header.setUint32(0, 0x55aa1234, true);
  header.setUint32(4, 2, true);
  header.setUint32(8, treeArr.length, true);
  header.setUint32(12, offset, true); // file data section size
  header.setUint32(16, 0, true);      // archive md5 section
  header.setUint32(20, 48, true);     // other md5 section
  header.setUint32(24, 0, true);      // signature section
  const total = 28 + treeArr.length + offset + 48;
  const out = new Uint8Array(total);
  out.set(new Uint8Array(header.buffer), 0);
  out.set(treeArr, 28);
  let p = 28 + treeArr.length;
  for (const b of blobs) { out.set(b, p); p += b.length; }
  const dataSection = out.subarray(28 + treeArr.length, p);
  out.set(await md5(treeArr), p);
  out.set(await md5(new Uint8Array(0)), p + 16);          // md5 of (empty) archive md5 section
  out.set(await md5(out.subarray(0, p + 32)), p + 32);     // md5 of everything before this
  void dataSection;
  return out;
}
