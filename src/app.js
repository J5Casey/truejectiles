import { findManager, sendToManager } from "./bridge.js";
import { buildMod } from "./build.js";
import { removeSolidBackground, capSize } from "./bg.js";

const $ = (id) => document.getElementById(id);
const QUALITY_STEPS = Array.from({ length: 12 }, (_, k) => 2 ** k); // 1px .. 2048px
const SIZE_MIN = 2, SIZE_MAX = 600; // game units (sprite radius)
const HERO_HEIGHT = 80; // rough hero height in game units, for the preview scale
const BUILTIN = "freeman";
const CONFIG_VERSION = 1;

const sizeFromSlider = (v) => Math.round(SIZE_MIN * (SIZE_MAX / SIZE_MIN) ** (v / 1000));
const sliderFromSize = (s) => Math.round((1000 * Math.log(s / SIZE_MIN)) / Math.log(SIZE_MAX / SIZE_MIN));
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));

const state = {
  catalog: null,
  hero: null,
  images: [], // {id, name, source: Blob (capped original, png), original, bitmap, url, bg: {mode, tol}}
  brush: { imageId: BUILTIN, quality: 8, size: 24 }, // quality = index into QUALITY_STEPS
  assign: new Map(), // particle path -> {imageId, quality, size}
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
  const original = await capSize(await createImageBitmap(blob));
  // keep a capped PNG copy so saved configs stay a sane size
  const c = new OffscreenCanvas(original.width, original.height);
  c.getContext("2d").drawImage(original, 0, 0);
  const source = id === BUILTIN ? null : await c.convertToBlob({ type: "image/png" });
  const img = { id, name, source, original, bitmap: original, url: "", bg: bg ?? { mode: "keep", tol: 40 } };
  state.images.push(img);
  await applyBackground(img, { quiet: true });
  if (source) idbDo("readwrite", (s) => s.put(source, "img:" + id)).catch(() => {});
  return img;
}

let bgJob = 0;
async function applyBackground(img, { quiet = false } = {}) {
  const job = ++bgJob;
  try {
    if (img.bg.mode === "solid") img.bitmap = await removeSolidBackground(img.original, img.bg.tol);
    else if (img.bg.mode === "smart") {
      $("bgStatus").textContent = "Loading the cut-out model (first time only)…";
      const { removeBackgroundSmart } = await import("./smartbg.js");
      const out = await removeBackgroundSmart(img.original, (m) => ($("bgStatus").textContent = m));
      if (job === bgJob || quiet) img.bitmap = out;
    } else img.bitmap = img.original;
    $("bgStatus").textContent = "";
  } catch (err) {
    console.error(err);
    img.bg.mode = "keep"; img.bitmap = img.original;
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

function rasterize(image, q) {
  const c = scaleImage(image.bitmap, q);
  return new Uint8Array(c.getContext("2d").getImageData(0, 0, q, q).data.buffer);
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
      el("span", { className: "sub", textContent: a ? `${img?.name ?? "?"} · ${QUALITY_STEPS[a.quality]}px · ${a.size} units` : "game default" }));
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
    if (i.id !== BUILTIN) wrap.append(el("button", { type: "button", className: "del", textContent: "×", title: "Remove image", onclick: () => removeImage(i) }));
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
  $("qualityOut").textContent = `${QUALITY_STEPS[b.quality]}×${QUALITY_STEPS[b.quality]} px`;
  $("size").value = sliderFromSize(b.size);
  $("sizeOut").textContent = `${b.size} units`;
  drawPreview();
}

function drawPreview() {
  const img = brushImage(), c = $("previewCanvas"), ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  if (!img) return;
  const small = scaleImage(img.bitmap, QUALITY_STEPS[state.brush.quality]);
  const px = Math.max(1, Math.min(160, ((state.brush.size * 2) / HERO_HEIGHT) * 160));
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, (c.width - px) / 2, c.height - px, px, px);
}

function renderSummary() {
  const on = [...state.assign.values()];
  const pairs = new Set(on.map((a) => a.imageId + "@" + a.quality));
  let bytes = 0;
  for (const k of pairs) { const q = QUALITY_STEPS[+k.split("@")[1]]; bytes += (q * q * 4 * 4) / 3; }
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
    if (id === BUILTIN) { fresh.push({ id, keep: true, bg: bgOf(raw.bg) }); continue; }
    let blob;
    if (raw.blob instanceof Blob) blob = raw.blob;
    else if (typeof raw.data === "string" && raw.data.length <= 60e6) { try { blob = dataURLToBlob(raw.data); } catch { continue; } }
    else continue;
    fresh.push({ id, name: String(raw.name ?? "image").slice(0, 120), blob, bg: bgOf(raw.bg) });
  }
  // swap in: keep the builtin bitmap, rebuild the rest
  const builtin = imageById(BUILTIN);
  for (const i of state.images) if (i !== builtin && i.url) URL.revokeObjectURL(i.url);
  state.images = [builtin];
  const b = fresh.find((f) => f.id === BUILTIN);
  if (b && (b.bg.mode !== builtin.bg.mode || b.bg.tol !== builtin.bg.tol)) { builtin.bg = b.bg; await applyBackground(builtin, { quiet: true }); }
  for (const f of fresh) if (f.id !== BUILTIN) {
    $("status").textContent = `Loading ${f.name}…`;
    try { await addImage(f); } catch { /* unreadable image: skip it */ }
  }
  state.assign.clear();
  for (const [path, a] of Object.entries(cfg.assign ?? {})) {
    if (!state.paths.has(path) || !imageById(a?.imageId)) continue;
    state.assign.set(path, { imageId: a.imageId, quality: clampInt(a.quality, 0, 11), size: clampInt(a.size, SIZE_MIN, SIZE_MAX) });
  }
  const br = cfg.brush ?? {};
  state.brush = { imageId: imageById(br.imageId) ? br.imageId : BUILTIN, quality: clampInt(br.quality ?? 8, 0, 11), size: clampInt(br.size ?? 24, SIZE_MIN, SIZE_MAX) };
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
  for (const i of cfg.images) if (i.id !== BUILTIN) i.blob = await idbDo("readonly", (s) => s.get("img:" + i.id));
  restoring = true;
  try { await restore(cfg); } finally { restoring = false; }
}

// ── wiring ──────────────────────────────────────────────────────────────
async function init() {
  state.catalog = await (await fetch("data/catalog.json")).json();
  for (const hero of Object.keys(state.catalog)) for (const p of projectilesOf(hero)) state.paths.add(p.path);
  state.hero = sortedHeroes()[0][0];
  await addImage({ id: BUILTIN, name: "True...", blob: await (await fetch("data/true.png")).blob(), bg: { mode: "solid", tol: 40 } });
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
    if (!/^(normal|big|huge)-(transparent|white)$/.test(name)) return;
    const label = name.replace("-", ", ");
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
  const build = () => {
    const jobs = [...state.assign].map(([path, a]) => ({ path, size: a.size, quality: QUALITY_STEPS[a.quality], image: imageById(a.imageId) }));
    return buildMod(jobs, rasterize, say);
  };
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
    download(vpk);
    say(`Downloaded truejectiles.vpk (${(vpk.length / 1048576).toFixed(1)} MB). Drag it into Deadlock Mod Manager.`);
  });
  $("build").onclick = () => busy(async () => {
    say("Looking for Deadlock Mod Manager…");
    const port = await findManager();
    const vpk = await build();
    if (port === null) {
      download(vpk);
      say("Couldn't reach Deadlock Mod Manager, so the .vpk was downloaded instead. For 1-click: open the manager and turn on Settings → 1-click installs from mod builder sites (needs a manager version that supports TRUEjectiles).");
      return;
    }
    try {
      await sendToManager(port, vpk, `TRUEjectiles (${state.assign.size} projectile${state.assign.size === 1 ? "" : "s"})`);
      say("Sent! Switch to Deadlock Mod Manager and confirm the install, then enable the mod there.");
    } catch (err) {
      download(vpk);
      say(`Deadlock Mod Manager didn't take it (${err.message}), so the .vpk was downloaded instead.`);
    }
  });
  render();
}

init();
