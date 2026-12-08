// Turns the user's choices into a VPK: one texture per (image, quality) pair, one sprite particle per projectile.
import { encodeVtex } from "./vtex.js";
import { encodeVpcf, double, int } from "./vpcf.js";
import { resource } from "./kv3.js";
import { buildVpk } from "./vpk.js";

// Built from the game's own single-sprite particle (hornet_mark_projectile_preview), children removed.
export function spriteParticle(texturePath, radius) {
  return {
    _class: "CParticleSystemDefinition",
    m_bShouldHitboxesFallbackToRenderBounds: false,
    m_nMaxParticles: int(1),
    m_flConstantRadius: double(radius),
    m_ConstantColor: [int(255), int(255), int(255), int(255)],
    m_Renderers: [{
      _class: "C_OP_RenderSprites",
      m_bBlendFramesSeq0: false,
      m_vecTexturesInput: [{ m_hTexture: resource(texturePath) }],
    }],
    m_Operators: [
      { _class: "C_OP_PositionLock" },
      { _class: "C_OP_Decay", m_nOpEndCapState: "PARTICLE_ENDCAP_ENDCAP_ON" },
    ],
    m_Initializers: [{ _class: "C_INIT_CreateWithinSphereTransform" }],
    m_Emitters: [{ _class: "C_OP_InstantaneousEmitter" }],
    m_controlPointConfigurations: [{
      m_name: "preview",
      m_drivers: [{ m_iAttachType: "PATTACH_WORLDORIGIN", m_entityName: "self" }],
    }],
    m_nBehaviorVersion: int(12),
  };
}

// jobs: [{path: "particles/...vpcf", size, quality, image: {id}}]
// rasterize(image, q) -> Uint8Array RGBA of q*q pixels
export async function buildMod(jobs, rasterize, progress = () => {}) {
  const files = [], textures = new Map();
  for (const j of jobs) {
    const key = `${j.image.id}_${j.quality}`;
    if (!textures.has(key)) {
      progress(`Making texture ${textures.size + 1}…`);
      await new Promise((r) => setTimeout(r)); // let the UI repaint
      const tex = `materials/deadlock_image/${key}.vtex`;
      files.push({ path: tex + "_c", data: encodeVtex(await rasterize(j.image, j.quality), j.quality, j.quality) });
      textures.set(key, tex);
    }
    files.push({ path: j.path + "_c", data: encodeVpcf(spriteParticle(textures.get(key), j.size), { name: j.path }) });
  }
  progress("Packing VPK…");
  return buildVpk(files);
}
