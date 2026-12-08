// Source 2 compiled particle system (.vpcf_c) writer. Dependency free, no DOM or Node APIs.
//
// Layout mirrors shipped Deadlock particles: resource header v12 / resource version 1, blocks
// RERL (external references, omitted when there are none), RED2 (edit info, binary KV3 "generic"),
// DATA (binary KV3 "vpcf61"), non-RERL blocks 16 byte aligned, no trailing padding.

import { encodeKV3, collectFlaggedStrings, Flag, int, double } from './kv3.js';

// MurmurHash64B (seed 0xEDABCDEF) of the lowercase resource name = the RERL resource id.
// Verified against shipped files (e.g. particles/weapon_fx/inferno/inferno_tracer_track.vpcf).
export function resourceId(name) {
  const b = new TextEncoder().encode(name.toLowerCase());
  const m = 0x5bd1e995;
  const len = b.length;
  let h1 = (0xEDABCDEF ^ len) >>> 0;
  let h2 = 0;
  const rd = (o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const mix = (k) => { k = Math.imul(k, m) >>> 0; k = (k ^ (k >>> 24)) >>> 0; return Math.imul(k, m) >>> 0; };
  let i = 0;
  for (; len - i >= 8; i += 8) {
    h1 = (Math.imul(h1, m) ^ mix(rd(i))) >>> 0;
    h2 = (Math.imul(h2, m) ^ mix(rd(i + 4))) >>> 0;
  }
  if (len - i >= 4) { h1 = (Math.imul(h1, m) ^ mix(rd(i))) >>> 0; i += 4; }
  const r = len - i;
  if (r === 3) h2 ^= b[i + 2] << 16;
  if (r >= 2) h2 ^= b[i + 1] << 8;
  if (r >= 1) { h2 ^= b[i]; h2 = Math.imul(h2, m) >>> 0; }
  h1 = (h1 ^ (h2 >>> 18)) >>> 0; h1 = Math.imul(h1, m) >>> 0;
  h2 = (h2 ^ (h1 >>> 22)) >>> 0; h2 = Math.imul(h2, m) >>> 0;
  h1 = (h1 ^ (h2 >>> 17)) >>> 0; h1 = Math.imul(h1, m) >>> 0;
  h2 = (h2 ^ (h1 >>> 19)) >>> 0; h2 = Math.imul(h2, m) >>> 0;
  return (BigInt(h1) << 32n) | BigInt(h2);
}

function encodeRERL(names) {
  const enc = new TextEncoder();
  const n = names.length;
  const strs = names.map((s) => enc.encode(s));
  const strBytes = strs.reduce((a, s) => a + s.length + 1, 0);
  const out = new Uint8Array(12 + 16 * n + strBytes);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 12, true); // offset of entries from this field
  dv.setUint32(4, n, true);
  dv.setUint32(8, 0, true);
  let sp = 12 + 16 * n;
  for (let i = 0; i < n; i++) {
    const e = 12 + 16 * i;
    dv.setBigUint64(e, resourceId(names[i]), true);
    dv.setUint32(e + 8, sp - (e + 8), true);
    dv.setUint32(e + 12, 0, true);
    out.set(strs[i], sp);
    sp += strs[i].length + 1;
  }
  return out;
}

function editInfo(sourceName) {
  return {
    m_InputDependencies: [{
      m_RelativeFilename: sourceName, m_SearchPath: 'citadel', m_nFileCRC: int(0),
      m_bOptional: false, m_bFileExists: true, m_bIsGameFile: false,
    }],
    m_AdditionalInputDependencies: [],
    m_ArgumentDependencies: [{
      m_ParameterName: '___OverrideInputData___', m_ParameterType: 'BinaryBlobArg',
      m_nFingerprint: int(0), m_nFingerprintDefault: int(0),
    }],
    m_SpecialDependencies: [
      { m_String: 'KV3 Compiler Version', m_CompilerIdentifier: 'CompileParticle', m_nFingerprint: int(2), m_nUserData: int(0) },
      { m_String: 'Particle Compiler Version', m_CompilerIdentifier: 'CompileParticle', m_nFingerprint: int(2), m_nUserData: int(0) },
    ],
    m_AdditionalRelatedFiles: [],
    m_ChildResourceList: [],
    m_WeakReferenceList: [],
    m_SearchableUserData: { IsChildResource: int(0) },
    m_SubassetReferences: null,
    m_SubassetDefinitions: null,
  };
}

/**
 * Encode a particle system definition as a complete .vpcf_c file.
 * @param {object} kv3Object  value tree using kv3.js wrappers (root has _class = "CParticleSystemDefinition")
 * @param {{name?: string, format?: string, compression?: 'none'|'lz4', editInfo?: boolean}} [opts]
 *   format: FORMATS key or guid of the vpcf schema version (default vpcf61); shipped files use vpcf61..vpcf66
 *   name: source path stored in the edit info block (default particles/truejectiles/generated.vpcf)
 * @returns {Uint8Array}
 */
export function encodeVpcf(kv3Object, opts = {}) {
  const compression = opts.compression || 'none';
  const names = [...collectFlaggedStrings(kv3Object, Flag.RESOURCE)].sort();

  const blocks = [];
  if (names.length) blocks.push(['RERL', encodeRERL(names)]);
  if (opts.editInfo !== false) {
    blocks.push(['RED2', encodeKV3(editInfo(opts.name || 'particles/truejectiles/generated.vpcf'), { format: 'generic', compression })]);
  }
  blocks.push(['DATA', encodeKV3(kv3Object, { format: opts.format || 'vpcf61', compression })]);

  const tableEnd = 16 + 12 * blocks.length;
  let pos = tableEnd;
  const placed = blocks.map(([tag, bytes], i) => {
    if (i > 0) pos = (pos + 15) & ~15;
    const at = pos;
    pos += bytes.length;
    return { tag, bytes, at };
  });
  const out = new Uint8Array(pos);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, pos, true);
  dv.setUint16(4, 12, true); // header version
  dv.setUint16(6, 1, true); // resource version (vpcf)
  dv.setUint32(8, 8, true);
  dv.setUint32(12, blocks.length, true);
  placed.forEach(({ tag, bytes, at }, i) => {
    const e = 16 + 12 * i;
    for (let k = 0; k < 4; k++) out[e + k] = tag.charCodeAt(k);
    dv.setUint32(e + 4, at - (e + 4), true);
    dv.setUint32(e + 8, bytes.length, true);
    out.set(bytes, at);
  });
  return out;
}

export { Flag, int, double };
