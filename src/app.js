import { findManager, sendToManager } from "./bridge.js";
import { buildMod } from "./build.js";
import { removeSolidBackground, capSize } from "./bg.js";
import { decodeFrames, atlasLayout } from "./frames.js";

const $ = (id) => document.getElementById(id);
const QUALITY_STEPS = Array.from({ length: 12 }, (_, k) => 2 ** k); // 1px .. 2048px
const SIZE_MIN = 2, SIZE_MAX = 600; // game units (sprite radius)
const HERO_HEIGHT = 80; // rough hero height in game units, for the preview scale
const BUILTIN = "freeman"; // the default brush image
const BUILTINS = [
  { id: BUILTIN, name: "True...", url: "data/true.png", bg: { mode: "solid", tol: 40 } },
  { id: "cube", name: "Spinning cube True", url: "data/cube-true.gif", bg: { mode: "solid", tol: 40 } },
];
const isBuiltin = (id) => BUILTINS.some((b) => b.id === id);
const CONFIG_VERSION = 1;

const sizeFromSlider = (v) => Math.round(SIZE_MIN * (SIZE_MAX / SIZE_MIN) ** (v / 1000));
const sliderFromSize = (s) => Math.round((1000 * Math.log(s / SIZE_MIN)) / Math.log(SIZE_MAX / SIZE_MIN));
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));
// animation speed multiplier for animated images: 0.25x .. 3x in quarter steps
const clampSpeed = (v) => Math.min(3, Math.max(0.25, Math.round((Number(v) || 1) * 4) / 4));
const speedText = (s) => `${s}×`;
// opacity in percent, 5..100
const clampOpacity = (v) => Math.min(100, Math.max(5, Math.round((Number(v) || 100) / 5) * 5));

const state = {
  catalog: null,
  hero: null,
  images: [], // {id, name, source: Blob (capped png, or the original animation), original, bitmap, frames, url, bg: {mode, tol}}
  // frames (animated images only): [{original, bitmap, delay ms}]; original/bitmap are then frame 0
  brush: { imageId: BUILTIN, quality: 8, size: 24, speed: 1, opacity: 100 }, // quality = index into QUALITY_STEPS
  assign: new Map(), // particle path -> {imageId, quality, size, speed, opacity}
  paths: new Set(), // every known particle path
};

const imageById = (id) => state.images.find((i) => i.id === id);
const brushImage = () => imageById(state.brush.imageId);

// ── catalog ─────────────────────────────────────────────────────────────
// icons are extracted from the game files into data/icons/ (see tools/extract_icons.py)
const iconUrl = (name) => (typeof name === "string" && /^[a-z0-9_]+\.webp$/i.test(name) ? `data/icons/${name}` : null);
const icon = (name, className) => { const url = iconUrl(name); return url ? el("img", { src: url, alt: "", className, loading: "lazy" }) : null; };

function projectilesOf(heroKey) {
  const rows = [];
  for (const ab of Object.values(state.catalog[heroKey].abilities))
    ab.particles.forEach((path, i) => rows.push({
      path, label: ab.name + (ab.particles.length > 1 ? ` (${i + 1})` : ""),
      file: path.split("/").pop().replace(".vpcf", ""),
      icon: iconUrl(ab.icon),
    }));
  return rows;
}
const sortedHeroes = () => Object.entries(state.catalog).sort((a, b) => a[1].name.localeCompare(b[1].name));

// ── images ──────────────────────────────────────────────────────────────
async function addImage({ id, name, blob, bg }) {
  const decoded = await decodeFrames(blob).catch(() => null);
  // frames never get bigger than 1024px in a sheet, so don't keep them bigger
  const frames = decoded && await Promise.all(decoded.map(async (f) => {
    const original = await capSize(f.image, 1024);
    return { original, bitmap: original, delay: f.delay };
  }));
  const original = frames ? frames[0].original : await capSize(await createImageBitmap(blob));
  let source = null;
  if (isBuiltin(id)) source = null;
  else if (frames) source = blob; // keep the animation itself
  else {
    // keep a capped PNG copy so saved configs stay a sane size
    const c = new OffscreenCanvas(original.width, original.height);
    c.getContext("2d").drawImage(original, 0, 0);
    source = await c.convertToBlob({ type: "image/png" });
  }
  const img = { id, name, source, original, bitmap: original, frames, url: "", bg: bg ?? { mode: "keep", tol: 40 } };
  state.images.push(img);
  await applyBackground(img, { quiet: true });
  if (source) idbDo("readwrite", (s) => s.put(source, "img:" + id)).catch(() => {});
  return img;
}

let bgJob = 0;
async function applyBackground(img, { quiet = false } = {}) {
  const job = ++bgJob;
  try {
    let cut = (b) => b;
    if (img.bg.mode === "solid") cut = (b) => removeSolidBackground(b, img.bg.tol);
    else if (img.bg.mode === "smart") {
      $("bgStatus").textContent = "Loading the cut-out model (first time only)…";
      const { removeBackgroundSmart } = await import("./smartbg.js");
      cut = (b) => removeBackgroundSmart(b, (m) => ($("bgStatus").textContent = m));
    }
    const sources = img.frames ? img.frames.map((f) => f.original) : [img.original];
    const outs = [];
    for (const [k, s] of sources.entries()) {
      if (img.frames && img.bg.mode === "smart") $("bgStatus").textContent = `Cutting out frame ${k + 1} of ${sources.length}…`;
      outs.push(await cut(s));
    }
    if (job === bgJob || quiet) {
      img.bitmap = outs[0];
      img.frames?.forEach((f, k) => (f.bitmap = outs[k]));
    }
    $("bgStatus").textContent = "";
  } catch (err) {
    console.error(err);
    img.bg.mode = "keep"; img.bitmap = img.original;
    img.frames?.forEach((f) => (f.bitmap = f.original));
    $("bgStatus").textContent = "Smart removal isn't available: " + err.message;
  }
  if (img.url) URL.revokeObjectURL(img.url);
  img.url = URL.createObjectURL(await scaleImage(img.bitmap, 128).convertToBlob());
  if (!quiet) { render(); autosave(); }
}

function removeImage(img) {
  const used = [...state.assign.values()].filter((a) => a.imageId === img.id).length;
  if (used && !confirm(`${img.name} is on ${used} projectile(s). Remove it and clear those?`)) return;
  for (const [p, a] of state.assign) if (a.imageId === img.id) state.assign.delete(p);
  state.images = state.images.filter((i) => i !== img);
  if (img.url) URL.revokeObjectURL(img.url);
  idbDo("readwrite", (s) => s.delete("img:" + img.id)).catch(() => {});
  if (state.brush.imageId === img.id) state.brush.imageId = BUILTIN;
  render(); autosave();
}

// Fit an image into a q×q square (transparent padding), downscaling in halving steps for quality.
export function scaleImage(bitmap, q) {
  let src = bitmap, w = bitmap.width, h = bitmap.height;
  const scale = Math.min(q / w, q / h);
  const tw = Math.max(1, Math.round(w * scale)), th = Math.max(1, Math.round(h * scale));
  while (w / 2 > tw && h / 2 > th) {
    const c = new OffscreenCanvas(Math.ceil(w / 2), Math.ceil(h / 2));
    const x = c.getContext("2d"); x.imageSmoothingQuality = "high";
    x.drawImage(src, 0, 0, c.width, c.height);
    src = c; w = c.width; h = c.height;
  }
  const out = new OffscreenCanvas(q, q);
  const x = out.getContext("2d"); x.imageSmoothingQuality = "high";
  x.drawImage(src, Math.floor((q - tw) / 2), Math.floor((q - th) / 2), tw, th);
  return out;
}

// One texture: a q×q still, or for an animation every frame in a grid plus the frame table.
function rasterize(image, q) {
  if (!image.frames) {
    const c = scaleImage(image.bitmap, q);
    return { rgba: new Uint8Array(c.getContext("2d").getImageData(0, 0, q, q).data.buffer), width: q, height: q };
  }
  const L = atlasLayout(image.frames.length, q);
  const c = new OffscreenCanvas(L.width, L.height), x = c.getContext("2d");
  const sheet = image.frames.map((f, k) => {
    const cx = (k % L.cols) * L.fq, cy = Math.floor(k / L.cols) * L.fq;
    x.drawImage(scaleImage(f.bitmap, L.fq), cx, cy);
    // half a texel in from the cell edges so filtering never samples the next frame
    return { time: f.delay / 1000, rect: [(cx + 0.5) / L.width, (cy + 0.5) / L.height, (cx + L.fq - 0.5) / L.width, (cy + L.fq - 0.5) / L.height] };
  });
  return { rgba: new Uint8Array(x.getImageData(0, 0, L.width, L.height).data.buffer), width: L.width, height: L.height, sheet };
}

// The frame of an animated image showing now, and how long until the next one.
function currentFrame(img, speed = 1) {
  const total = img.frames.reduce((s, f) => s + f.delay, 0);
  let t = (performance.now() * speed) % total, k = 0;
  while (k < img.frames.length - 1 && t >= img.frames[k].delay) t -= img.frames[k++].delay;
  return { frame: img.frames[k], wait: (img.frames[k].delay - t) / speed };
}

// ── painting ────────────────────────────────────────────────────────────
function paint(paths) { for (const p of paths) state.assign.set(p, { ...state.brush }); render(); autosave(); popTrue(paths.length); }

// a little "True." floats up from wherever you clicked
const POPS = ["True.", "True...", "So true.", "TRUE.", "Very true."];
let lastPointer = { x: innerWidth / 2, y: innerHeight / 2 };
addEventListener("pointerdown", (e) => { lastPointer = { x: e.clientX, y: e.clientY }; }, { capture: true });
function popTrue(count) {
  if (!count || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const text = count > 1 ? `${count}× ${POPS[3]}` : POPS[Math.floor(Math.random() * POPS.length)];
  const pop = el("div", { className: "true-pop", textContent: text });
  pop.style.left = lastPointer.x + "px";
  pop.style.top = (lastPointer.y - 20) + "px";
  document.body.append(pop);
  pop.addEventListener("animationend", () => pop.remove());
}
function clear(paths) { for (const p of paths) state.assign.delete(p); render(); autosave(); }
function pickUp(path) { const a = state.assign.get(path); if (a) { state.brush = { ...a }; render(); } }

// ── rendering ───────────────────────────────────────────────────────────
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}

function renderHeroes() {
  const filter = $("heroFilter").value.toLowerCase();
  $("heroList").replaceChildren(...sortedHeroes()
    .filter(([, h]) => !filter || h.name.toLowerCase().includes(filter))
    .map(([key, hero]) => {
      const n = projectilesOf(key).filter((p) => state.assign.has(p.path)).length;
      const b = el("button", { type: "button", className: key === state.hero ? "active" : "", onclick: () => { state.hero = key; render(); } },
        ...[icon(hero.icon, "hero-icon"), el("span", { className: "hero-name", textContent: hero.name })].filter(Boolean));
      if (n) b.append(el("span", { className: "badge", textContent: n }));
      return el("li", {}, b);
    }));
}

function renderProjectiles() {
  const name = state.catalog[state.hero].name;
  $("heroName").textContent = "· " + name;
  $("heroName2").textContent = name;
  $("heroName3").textContent = name;
  $("projList").replaceChildren(...projectilesOf(state.hero).map((p) => {
    const a = state.assign.get(p.path);
    const img = a && imageById(a.imageId);
    // painted rows get a clickable thumbnail; default rows just show a plain tracer streak
    // painted: the image (click to load it into the brush) with the ability icon as a corner badge.
    // default: the ability's own icon, or a plain bullet streak for guns.
    const abIcon = p.icon ? el("img", { src: p.icon, alt: "", className: "ab-icon" }) : null;
    const swatch = a
      ? el("button", { type: "button", className: "swatch", title: "Load this look into the brush", onclick: () => pickUp(p.path) })
      : el("div", { className: "swatch empty", title: "Game default effect" }, abIcon ?? el("span", { className: "tracer" }));
    if (img) swatch.append(el("img", { src: img.url, alt: img.name }));
    if (a && abIcon) { abIcon.className = "ab-badge"; swatch.append(abIcon); }
    const info = el("div", { className: "info" }, el("span", { className: "name", textContent: p.label }),
      el("span", { className: "sub", textContent: a ? `${img?.name ?? "?"} · ${QUALITY_STEPS[a.quality]}px · ${a.size} units${img?.frames && (a.speed ?? 1) !== 1 ? " · " + speedText(a.speed) : ""}${(a.opacity ?? 100) < 100 ? ` · ${a.opacity}% opaque` : ""}` : "game default" }));
    const apply = el("button", { type: "button", className: "accent", textContent: "Apply", onclick: () => paint([p.path]) });
    const x = el("button", { type: "button", className: "x", textContent: "×", title: "Back to the game's effect", disabled: !a, onclick: () => clear([p.path]) });
    return el("li", { className: a ? "on" : "" }, swatch, info, apply, x);
  }));
}

function renderBrush() {
  const b = state.brush, img = brushImage();
  $("imageList").replaceChildren(...state.images.map((i) => {
    const btn = el("button", { type: "button", title: i.name, className: i.id === b.imageId ? "active" : "",
      onclick: () => { state.brush.imageId = i.id; render(); } }, el("img", { src: i.url, alt: i.name }));
    const wrap = el("div", { className: "thumb" }, btn);
    if (i.frames) wrap.append(el("span", { className: "anim-badge", textContent: "GIF", title: `Animated, ${i.frames.length} frames` }));
    if (!isBuiltin(i.id)) wrap.append(el("button", { type: "button", className: "del", textContent: "×", title: "Remove image", onclick: () => removeImage(i) }));
    return wrap;
  }));
  if (img) {
    $("bgLabel").textContent = img.name;
    for (const btn of document.querySelectorAll("#bgModes button")) btn.className = btn.dataset.mode === img.bg.mode ? "active" : "";
    $("tolField").hidden = img.bg.mode !== "solid";
    $("tol").value = img.bg.tol;
    $("tolOut").textContent = img.bg.tol;
  }
  $("quality").value = b.quality;
  const fq = img?.frames ? atlasLayout(img.frames.length, QUALITY_STEPS[b.quality]).fq : QUALITY_STEPS[b.quality];
  $("qualityOut").textContent = img?.frames ? `${fq}×${fq} px × ${img.frames.length} frames` : `${fq}×${fq} px`;
  $("speedField").hidden = !img?.frames;
  $("speed").value = b.speed;
  $("speedOut").textContent = speedText(b.speed);
  $("opacity").value = b.opacity;
  $("opacityOut").textContent = `${b.opacity}%`;
  $("size").value = sliderFromSize(b.size);
  $("sizeOut").textContent = `${b.size} units`;
  drawPreview();
}

let previewTimer = 0;
function drawPreview() {
  clearTimeout(previewTimer);
  const img = brushImage(), c = $("previewCanvas"), ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  if (!img) return;
  let bitmap = img.bitmap, q = QUALITY_STEPS[state.brush.quality];
  if (img.frames) {
    const { frame, wait } = currentFrame(img, state.brush.speed);
    bitmap = frame.bitmap; q = atlasLayout(img.frames.length, q).fq;
    previewTimer = setTimeout(drawPreview, Math.max(16, wait));
  }
  const small = scaleImage(bitmap, q);
  const px = Math.max(1, Math.min(160, ((state.brush.size * 2) / HERO_HEIGHT) * 160));
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = state.brush.opacity / 100;
  ctx.drawImage(small, (c.width - px) / 2, c.height - px, px, px);
}

function renderSummary() {
  const on = [...state.assign.values()];
  const pairs = new Set(on.map((a) => a.imageId + "@" + a.quality));
  let bytes = 0;
  for (const k of pairs) {
    const [id, qi] = k.split("@"), q = QUALITY_STEPS[+qi], frames = imageById(id)?.frames;
    if (frames) { const L = atlasLayout(frames.length, q); bytes += L.width * L.height * 4; } // sheets have no mips
    else bytes += (q * q * 4 * 4) / 3;
  }
  $("summary").textContent = on.length
    ? `${on.length} projectile(s) changed · ${pairs.size} texture(s) · about ${(bytes / 1048576 + on.length * 0.002).toFixed(1)} MB`
    : "Nothing applied yet: set up the brush on the right, then Apply.";
  $("build").disabled = $("download").disabled = !on.length;
}

function render() { renderHeroes(); renderProjectiles(); renderBrush(); renderSummary(); }

// ── save / load ─────────────────────────────────────────────────────────
const blobToDataURL = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
function dataURLToBlob(url) {
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(url);
  if (!m) throw new Error("bad image data");
  const bin = atob(m[2]), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

async function serialize({ withData = true } = {}) {
  return {
    app: "truejectiles", version: CONFIG_VERSION, brush: state.brush,
    images: await Promise.all(state.images.map(async (i) => ({
      id: i.id, name: i.name, bg: i.bg, data: withData && i.source ? await blobToDataURL(i.source) : null,
    }))),
    assign: Object.fromEntries(state.assign),
  };
}

// Configs come from users: validate everything, trust nothing.
async function restore(cfg) {
  if (!cfg || cfg.app !== "truejectiles" || cfg.version !== CONFIG_VERSION) throw new Error("not a TRUEjectiles config");
  if (!Array.isArray(cfg.images) || cfg.images.length > 64) throw new Error("bad image list");
  const bgOf = (bg) => ({ mode: ["keep", "solid", "smart"].includes(bg?.mode) ? bg.mode : "keep", tol: clampInt(bg?.tol ?? 40, 1, 160) });
  const fresh = [];
  for (const raw of cfg.images) {
    const id = String(raw?.id ?? "").slice(0, 64);
    if (!id || fresh.some((i) => i.id === id)) continue;
    if (isBuiltin(id)) { fresh.push({ id, keep: true, bg: bgOf(raw.bg) }); continue; }
    let blob;
    if (raw.blob instanceof Blob) blob = raw.blob;
    else if (typeof raw.data === "string" && raw.data.length <= 60e6) { try { blob = dataURLToBlob(raw.data); } catch { continue; } }
    else continue;
    fresh.push({ id, name: String(raw.name ?? "image").slice(0, 120), blob, bg: bgOf(raw.bg) });
  }
  // swap in: keep the built-in images, rebuild the rest
  const builtins = state.images.filter((i) => isBuiltin(i.id));
  for (const i of state.images) if (!isBuiltin(i.id) && i.url) URL.revokeObjectURL(i.url);
  state.images = [...builtins];
  for (const b of builtins) {
    const f = fresh.find((x) => x.id === b.id);
    if (f && (f.bg.mode !== b.bg.mode || f.bg.tol !== b.bg.tol)) { b.bg = f.bg; await applyBackground(b, { quiet: true }); }
  }
  for (const f of fresh) if (!isBuiltin(f.id)) {
    $("status").textContent = `Loading ${f.name}…`;
    try { await addImage(f); } catch { /* unreadable image: skip it */ }
  }
  state.assign.clear();
  for (const [path, a] of Object.entries(cfg.assign ?? {})) {
    if (!state.paths.has(path) || !imageById(a?.imageId)) continue;
    state.assign.set(path, { imageId: a.imageId, quality: clampInt(a.quality, 0, 11), size: clampInt(a.size, SIZE_MIN, SIZE_MAX), speed: clampSpeed(a.speed ?? 1), opacity: clampOpacity(a.opacity ?? 100) });
  }
  const br = cfg.brush ?? {};
  state.brush = { imageId: imageById(br.imageId) ? br.imageId : BUILTIN, quality: clampInt(br.quality ?? 8, 0, 11), size: clampInt(br.size ?? 24, SIZE_MIN, SIZE_MAX), speed: clampSpeed(br.speed ?? 1), opacity: clampOpacity(br.opacity ?? 100) };
  $("status").textContent = "";
  render();
}

// autosave to IndexedDB (localStorage is too small for images)
let dbPromise;
const idb = () => (dbPromise ??= new Promise((res, rej) => {
  const r = indexedDB.open("truejectiles", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => res(r.result); r.onerror = () => { dbPromise = null; rej(r.error); };
}));
async function idbDo(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction("kv", mode), req = fn(tx.objectStore("kv"));
    tx.oncomplete = () => res(req.result); tx.onerror = () => rej(tx.error);
  });
}
// Settings are tiny and saved on every change; image blobs are stored once under "img:<id>".
let restoring = false;
async function autosave() {
  if (restoring) return;
  try { const cfg = await serialize({ withData: false }); await idbDo("readwrite", (s) => s.put(cfg, "config")); }
  catch (e) { console.warn("autosave failed", e); }
}
async function loadAutosave() {
  const cfg = await idbDo("readonly", (s) => s.get("config"));
  if (!cfg?.images) return;
  for (const i of cfg.images) if (!isBuiltin(i.id)) i.blob = await idbDo("readonly", (s) => s.get("img:" + i.id));
  restoring = true;
  try { await restore(cfg); } finally { restoring = false; }
}

// ── wiring ──────────────────────────────────────────────────────────────
async function init() {
  state.catalog = await (await fetch("data/catalog.json")).json();
  for (const hero of Object.keys(state.catalog)) for (const p of projectilesOf(hero)) state.paths.add(p.path);
  state.hero = sortedHeroes()[0][0];
  for (const b of BUILTINS) {
    try { await addImage({ id: b.id, name: b.name, blob: await (await fetch(b.url)).blob(), bg: { ...b.bg } }); }
    catch (e) { if (b.id === BUILTIN) throw e; console.warn("couldn't load", b.url, e); }
  }
  try { await loadAutosave(); } catch (e) { console.warn("couldn't restore autosave", e); }

  for (const b of document.querySelectorAll("#bgModes button"))
    b.onclick = () => { const img = brushImage(); img.bg.mode = b.dataset.mode; applyBackground(img); };
  let tolTimer;
  $("tol").oninput = (e) => {
    const img = brushImage(); img.bg.tol = +e.target.value; $("tolOut").textContent = img.bg.tol;
    clearTimeout(tolTimer); tolTimer = setTimeout(() => applyBackground(img), 150);
  };
  $("heroFilter").oninput = renderHeroes;
  $("quality").oninput = (e) => { state.brush.quality = +e.target.value; renderBrush(); };
  $("opacity").oninput = (e) => { state.brush.opacity = clampOpacity(e.target.value); renderBrush(); };
  $("speed").oninput = (e) => { state.brush.speed = clampSpeed(e.target.value); renderBrush(); };
  $("size").oninput = (e) => { state.brush.size = sizeFromSlider(+e.target.value); renderBrush(); };
  $("applyHero").onclick = () => paint(projectilesOf(state.hero).map((p) => p.path));
  $("clearHero").onclick = () => clear(projectilesOf(state.hero).map((p) => p.path));
  $("applyAll").onclick = () => { if (confirm("Apply the brush to every projectile of every hero?")) paint([...state.paths]); };
  $("clearAll").onclick = () => { if (confirm("Clear every projectile back to the game's effects?")) clear([...state.paths]); };
  $("upload").onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > 25 * 1048576) { $("status").textContent = "That image is over 25 MB, pick a smaller one."; return; }
    try {
      const img = await addImage({ id: "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: f.name, blob: f });
      state.brush.imageId = img.id;
      render(); autosave();
      if (/gif|webp|png/.test(f.type) && !img.frames && typeof ImageDecoder === "undefined")
        $("status").textContent = "This browser can't read animations here, so only the first frame is used. Chrome, Edge or Firefox can.";
    } catch { $("status").textContent = "Couldn't read that image."; }
  };
  $("saveCfg").onclick = async () => {
    const blob = new Blob([JSON.stringify(await serialize())], { type: "application/json" });
    const a = el("a", { href: URL.createObjectURL(blob), download: "my.truejectiles.json" });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  $("preset").onchange = async (e) => {
    const name = e.target.value;
    e.target.value = "";
    if (!/^(?:(normal|big|huge)-(transparent|white)|cube-(normal|big|huge)-(transparent|background))$/.test(name)) return;
    const label = name.split("-").join(", ");
    if (state.assign.size && !confirm(`Replace your current setup with the ${label} preset?`)) return;
    try {
      const r = await fetch(`data/presets/${name}.json`);
      if (!r.ok) throw new Error(r.status);
      await restore(await r.json());
      autosave();
      $("status").textContent = `Loaded the ${label} preset: smaller Trues for guns, bigger for abilities.`;
    } catch (err) { $("status").textContent = "Couldn't load that preset: " + err.message; }
  };
  $("loadCfg").onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      if (f.size > 100 * 1048576) throw new Error("file is too big");
      await restore(JSON.parse(await f.text()));
      autosave();
      $("status").textContent = `Loaded ${f.name}.`;
    } catch (err) { $("status").textContent = "Couldn't load that config: " + err.message; }
  };
  const say = (msg) => ($("status").textContent = msg);
  // the skeleton easter egg ships in every build: three precompiled files served from data/skele/
  const SKELE = ["panorama/layout/hud_screen_effects_low_health.vxml_c", "panorama/scripts/tj_skele.vjs_c", "panorama/images/tj/skele_sheet_png.vtex_c"];
  const skeleFiles = () => Promise.all(SKELE.map(async (path) => {
    const r = await fetch(`data/skele/${path}`);
    if (!r.ok) throw new Error(`missing ${path}`);
    return { path, data: new Uint8Array(await r.arrayBuffer()) };
  }));
  const build = async () => {
    const jobs = [...state.assign].map(([path, a]) => ({ path, size: a.size, speed: a.speed ?? 1, opacity: a.opacity ?? 100, quality: QUALITY_STEPS[a.quality], image: imageById(a.imageId) }));
    return buildMod(jobs, rasterize, say, await skeleFiles());
  };
  // anonymous usage count: an empty request to a fixed URL (no body, no cookies, no image data, no settings),
  // answered with 204 by nginx; the only record is the server's access log line
  const count = (kind) => fetch(`ping/${kind}`, { method: "GET", cache: "no-store", credentials: "omit", keepalive: true }).catch(() => {});
  const download = (vpk) => {
    const a = el("a", { href: URL.createObjectURL(new Blob([vpk], { type: "application/octet-stream" })), download: "truejectiles.vpk" });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  const busy = async (fn) => {
    $("build").disabled = $("download").disabled = true;
    try { await fn(); } catch (err) { say("Build failed: " + err.message); console.error(err); }
    finally { $("build").disabled = $("download").disabled = !state.assign.size; }
  };
  $("download").onclick = () => busy(async () => {
    const vpk = await build();
    download(vpk); count("download");
    say(`Downloaded truejectiles.vpk (${(vpk.length / 1048576).toFixed(1)} MB). Drag it into Deadlock Mod Manager.`);
  });
  $("build").onclick = () => busy(async () => {
    say("Looking for Deadlock Mod Manager…");
    const port = await findManager();
    const vpk = await build();
    if (port === null) {
      download(vpk); count("download");
      say("Couldn't reach Deadlock Mod Manager, so the .vpk was downloaded instead. For 1-click: in the manager open Mod Sources → Builders, add TRUEjectiles (or add by URL: https://truejectiles.j5casey.win/builder.json) and turn on 1-click imports.");
      return;
    }
    try {
      await sendToManager(port, vpk, `TRUEjectiles (${state.assign.size} projectile${state.assign.size === 1 ? "" : "s"})`);
      count("manager");
      say("Sent! Switch to Deadlock Mod Manager and confirm the install, then enable the mod there.");
    } catch (err) {
      download(vpk); count("download");
      say(`Deadlock Mod Manager didn't take it (${err.message}), so the .vpk was downloaded instead.`);
    }
  });
  render();
}

init();
