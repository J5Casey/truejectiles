// Minimal text KV3 parser (the dialect printed by Source2Viewer / the Valve tools), producing the JS value model of kv3.js.
//
//   parseKV3Text(text) -> { format: '<format guid>' | null, value }
//
// Numbers with '.' or an exponent become double(), other numbers int(); flagged strings (resource:"..")
// and objects (subclass:{..}) become flagged(). Binary blobs (#[ .. ]) are not supported.

import { int, double, flagged, Flag } from './kv3.js';

const FLAGS = {
  resource: Flag.RESOURCE, resource_name: Flag.RESOURCE_NAME,
  panorama: Flag.PANORAMA, soundevent: Flag.SOUNDEVENT, subclass: Flag.SUBCLASS,
};

export function parseKV3Text(text) {
  let i = 0;
  let format = null;
  const m = /^\s*<!--[^]*?format:\w+:version\{([0-9a-fA-F-]+)\}[^]*?-->/.exec(text);
  if (m) { format = m[1]; i = m[0].length; }

  const err = (msg) => { throw new SyntaxError(`kv3text: ${msg} at offset ${i}: ${JSON.stringify(text.slice(i, i + 30))}`); };

  function ws() {
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text.startsWith('//', i)) { while (i < text.length && text[i] !== '\n') i++; continue; }
      if (text.startsWith('/*', i)) { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 2; continue; }
      return;
    }
  }

  function str() {
    // at opening quote
    if (text.startsWith('"""', i)) {
      const e = text.indexOf('"""', i + 3);
      if (e < 0) err('unterminated multiline string');
      let s = text.slice(i + 3, e);
      if (s.startsWith('\n')) s = s.slice(1);
      i = e + 3;
      return s;
    }
    i++;
    let s = '';
    while (i < text.length && text[i] !== '"') {
      let c = text[i++];
      if (c === '\\') {
        c = text[i++];
        s += c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c;
      } else s += c;
    }
    if (text[i] !== '"') err('unterminated string');
    i++;
    return s;
  }

  function ident() {
    const s = i;
    while (i < text.length && /[A-Za-z0-9_.\-+]/.test(text[i])) i++;
    return text.slice(s, i);
  }

  function value() {
    ws();
    const c = text[i];
    if (c === '{') return object();
    if (c === '[') return array();
    if (c === '"') return str();
    if (c === '#' && text[i + 1] === '[') err('binary blobs unsupported');
    const w = ident();
    if (!w) err('unexpected token');
    if (text[i] === ':' && w in FLAGS) {
      i++;
      ws();
      return flagged(text[i] === '{' ? object() : value(), FLAGS[w]);
    }
    if (w === 'true') return true;
    if (w === 'false') return false;
    if (w === 'null') return null;
    if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(w)) {
      return /[.eE]/.test(w) ? double(Number(w)) : int(/^-?\d{16,}$/.test(w) ? BigInt(w) : Number(w));
    }
    i -= w.length;
    return err('bad value ' + w);
  }

  function array() {
    i++;
    const out = [];
    for (;;) {
      ws();
      if (text[i] === ']') { i++; return out; }
      out.push(value());
      ws();
      if (text[i] === ',') i++;
    }
  }

  function object() {
    i++;
    const out = {};
    for (;;) {
      ws();
      if (text[i] === '}') { i++; return out; }
      const key = text[i] === '"' ? str() : ident();
      if (!key) err('bad key');
      ws();
      if (text[i] !== '=') err('expected =');
      i++;
      out[key] = value();
      ws();
      if (text[i] === ',') i++;
    }
  }

  const v = value();
  return { format, value: v };
}
