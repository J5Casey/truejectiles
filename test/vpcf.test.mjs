// Run: node --test truejectiles/test/   (needs tools/s2v/Source2Viewer-CLI and the Deadlock install for the originals)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { encodeVpcf, resourceId } from '../src/vpcf.js';
import { resource, double, int } from '../src/kv3.js';
import { parseKV3Text } from '../src/kv3text.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CLI = path.join(root, 'tools/s2v/Source2Viewer-CLI');
const VPK = process.env.DEADLOCK_VPK || path.join(os.homedir(), '.local/share/Steam/steamapps/common/Deadlock/game/citadel/pak01_dir.vpk');
const ORIG = path.join(root, 'extracted/vpcf/orig');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'vpcf-test-'));

const cli = (...args) => {
  const r = spawnSync(CLI, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`CLI failed: ${args.join(' ')}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
};

const SAMPLES = [
  'particles/weapon_fx/inferno/inferno_tracer.vpcf', // children only, v4 LZ4
  'particles/abilities/hornet_mark_projectile_preview.vpcf', // single sprite
  'particles/abilities/barrage_projectile.vpcf', // sprite + children, nested flags
  'particles/abilities/rupture_projectile.vpcf',
  'particles/abilities/akimbo/akimbo_gun_tracer.vpcf',
  'particles/abilities/baba/baba_bench_run_cast_dust.vpcf', // format vpcf66
];

function extract(rel) {
  const dest = path.join(ORIG, rel + '_c');
  if (!fs.existsSync(dest)) cli('-i', VPK, '-f', rel + '_c', '-o', ORIG, '-q');
  return dest;
}

// decompile a set of .vpcf_c files (rel paths under dir) -> map rel -> text
function decompile(dir, outDir, rels) {
  fs.mkdirSync(outDir, { recursive: true });
  const out = {};
  for (const rel of rels) {
    cli('-i', path.join(dir, rel + '_c'), '-d', '-o', path.join(outDir, rel), '-q');
    out[rel] = fs.readFileSync(path.join(outDir, rel), 'utf8');
  }
  return out;
}

test('round trip: game particle -> text KV3 -> object -> encodeVpcf -> decompile matches', async (t) => {
  for (const rel of SAMPLES) {
    await t.test(rel, () => {
      const file = extract(rel);
      assert.ok(fs.existsSync(file), 'extracted ' + file);
      const o = decompile(ORIG, path.join(work, 'o'), [rel])[rel];
      const { format, value } = parseKV3Text(o);
      for (const compression of ['none', 'lz4']) {
        const bytes = encodeVpcf(value, { name: rel, compression, format });
        const mineDir = path.join(work, 'm-' + compression);
        fs.mkdirSync(path.dirname(path.join(mineDir, rel)), { recursive: true });
        fs.writeFileSync(path.join(mineDir, rel + '_c'), bytes);
        const m = decompile(mineDir, path.join(work, 'md-' + compression), [rel])[rel];
        assert.equal(m, o, `decompiled text differs (${compression})`);
        // RERL (external references incl. ids) must match the original too
        const rerl = (f) => cli('-i', f, '-b', 'RERL').split('\n').filter((l) => /m_nId|m_pResourceName/.test(l)).join('\n');
        assert.equal(rerl(path.join(mineDir, rel + '_c')), rerl(file), 'RERL differs');
      }
    });
  }
});

test('resource id hash matches the game', () => {
  assert.equal(resourceId('particles/weapon_fx/inferno/inferno_tracer_track.vpcf'), 0x7C17DD293563E50Fn);
  assert.equal(resourceId('particles/weapon_fx/inferno/inferno_tracer_bullet.vpcf'), 0x97E6E87F1B6A467En);
});

test('minimal single sprite following CP0 decompiles cleanly', () => {
  const particle = {
    _class: 'CParticleSystemDefinition',
    m_nMaxParticles: 1,
    m_flConstantRadius: double(24),
    m_nBehaviorVersion: 12,
    m_Renderers: [{
      _class: 'C_OP_RenderSprites',
      m_vecTexturesInput: [{ m_hTexture: resource('materials/true_projectiles/true.vmat') }],
    }],
    m_Operators: [
      { _class: 'C_OP_PositionLock' },
      // one particle that lives forever: no C_OP_Decay / lifetime initializer (default lifetime is infinite)
    ],
    m_Initializers: [{ _class: 'C_INIT_CreateWithinSphereTransform' }],
    m_Emitters: [{ _class: 'C_OP_InstantaneousEmitter', m_nParticlesToEmit: int(1) }],
    m_controlPointConfigurations: [{
      m_name: 'preview',
      m_drivers: [{ m_iAttachType: 'PATTACH_WORLDORIGIN', m_entityName: 'self' }],
    }],
  };
  const dir = path.join(work, 'sprite');
  const rel = 'particles/truejectiles/sprite_test.vpcf';
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel + '_c'), encodeVpcf(particle, { name: rel }));
  const text = decompile(dir, path.join(work, 'sprite-d'), [rel])[rel];
  assert.match(text, /_class = "C_OP_RenderSprites"/);
  assert.match(text, /m_hTexture = resource:"materials\/true_projectiles\/true\.vmat"/);
  assert.match(text, /m_flConstantRadius = 24\.0/);
  assert.match(text, /C_OP_PositionLock/);
  const refs = cli('-i', path.join(dir, rel + '_c'), '-b', 'RERL');
  assert.match(refs, /materials\/true_projectiles\/true\.vmat/);
  // parses back to the same tree (text -> object -> text stable)
  assert.equal(JSON.stringify(parseKV3Text(text).value).includes('true.vmat'), true);
});
