// Turns the user's choices into a VPK: one texture per (image, quality) pair, one sprite particle per projectile.
import { encodeVtex } from "./vtex.js";
import { encodeVpcf, double, int } from "./vpcf.js";
import { resource } from "./kv3.js";
import { buildVpk } from "./vpk.js";

// Built from the game's own single-sprite particle (hornet_mark_projectile_preview), children removed.
// animSeconds: one pass through the texture's sprite sheet, for animated images.
// opacity: 0..1, the particles' alpha (the 4th value of their constant colour).
export function spriteParticle(texturePath, radius, animSeconds = 0, opacity = 1) {
  return {
    _class: "CParticleSystemDefinition",
    m_bShouldHitboxesFallbackToRenderBounds: false,
    m_nMaxParticles: int(1),
    m_flConstantRadius: double(radius),
    m_ConstantColor: [int(255), int(255), int(255), int(Math.round(255 * Math.min(1, Math.max(0, opacity))))],
    m_Renderers: [{
      _class: "C_OP_RenderSprites",
      m_bBlendFramesSeq0: false,
      // fixed rate, not in FPS: the rate is passes through the sequence per second
      ...(animSeconds > 0 ? { m_flAnimationRate: double(1 / animSeconds) } : {}),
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

// jobs: [{path: "particles/...vpcf", size, speed, opacity, quality, image: {id}}] (speed: animation multiplier, opacity: percent)
// rasterize(image, q) -> {rgba, width, height, sheet?: [{time, rect}]} (sheet for animated images)
// extra: ready-made files to pack as-is, [{path, data}] (the skeleton easter egg)
export async function buildMod(jobs, rasterize, progress = () => {}, extra = []) {
  const files = [...extra], textures = new Map();
  for (const j of jobs) {
    const key = `${j.image.id}_${j.quality}`;
    if (!textures.has(key)) {
      progress(`Making texture ${textures.size + 1}…`);
      await new Promise((r) => setTimeout(r)); // let the UI repaint
      const tex = `materials/truejectiles/${key}.vtex`;
      const r = await rasterize(j.image, j.quality);
      files.push({ path: tex + "_c", data: encodeVtex(r.rgba, r.width, r.height, r.sheet ? { mipmaps: false, sheet: r.sheet } : {}) });
      textures.set(key, { tex, seconds: r.sheet ? r.sheet.reduce((s, f) => s + f.time, 0) : 0 });
    }
    const t = textures.get(key);
    files.push({ path: j.path + "_c", data: encodeVpcf(spriteParticle(t.tex, j.size, t.seconds / (j.speed || 1), (j.opacity ?? 100) / 100), { name: j.path }) });
  }
  progress("Packing VPK…");
  return buildVpk(files);
}
