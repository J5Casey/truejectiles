import { buildMod } from "./build.js";
import { removeSolidBackground, capSize } from "./bg.js";

const $ = (id) => document.getElementById(id);
const QUALITY_STEPS = Array.from({ length: 12 }, (_, k) => 2 ** k); // 1px .. 2048px
const SIZE_MIN = 2, SIZE_MAX = 600; // game units (sprite radius)
const DEFAULTS = { on: true, imageId: "freeman", quality: 8, size: 24 }; // quality = index into QUALITY_STEPS
const HERO_HEIGHT = 80; // rough hero height in game units, for the preview scale

const sizeFromSlider = (v) => Math.round(SIZE_MIN * (SIZE_MAX / SIZE_MIN) ** (v / 1000));
const sliderFromSize = (s) => Math.round((1000 * Math.log(s / SIZE_MIN)) / Math.log(SIZE_MAX / SIZE_MIN));

const state = {
  catalog: null,
  hero: null,
  images: [], // {id, name, original, bitmap, url, bg: {mode, tol}}
  activeImage: "freeman",
  config: new Map(), // particle path -> {on, imageId, quality, size}
  selected: new Set(),
};

// Projectiles as flat rows: one per particle path (an ability can have several).
function projectilesOf(heroKey) {
  const rows = [];
  for (const [abKey, ab] of Object.entries(state.catalog[heroKey].abilities)) {
    ab.particles.forEach((path, i) => {
      const extra = ab.particles.length > 1 ? ` (${i + 1})` : "";
      rows.push({ path, label: ab.name + extra, file: path.split("/").pop().replace(".vpcf", "") , abKey });
    });
  }
  return rows;
}

async function loadImage(id, name, blob, bg = { mode: "keep", tol: 40 }) {
  const original = await capSize(await createImageBitmap(blob));
  const img = { id, name, original, bitmap: original, url: "", bg };
  state.images.push(img);
  await applyBackground(img);
}

const currentImage = () => state.images.find((i) => i.id === (firstSelectedConfig()?.imageId ?? state.activeImage));

// Re-derive an image's working bitmap from its original + background setting.
let bgJob = 0;
async function applyBackground(img) {
  const job = ++bgJob;
  const { mode, tol } = img.bg;
  try {
    if (mode === "solid") img.bitmap = await removeSolidBackground(img.original, tol);
    else if (mode === "smart") {
      $("bgStatus").textContent = "Loading the cut-out model (first time only)…";
      const { removeBackgroundSmart } = await import("./smartbg.js");
      const out = await removeBackgroundSmart(img.original, (m) => ($("bgStatus").textContent = m));
      if (job === bgJob) img.bitmap = out;
    } else img.bitmap = img.original;
    $("bgStatus").textContent = "";
  } catch (err) {
    console.error(err);
    img.bg.mode = "keep"; img.bitmap = img.original;
    $("bgStatus").textContent = "Smart removal isn't available: " + err.message;
  }
  const thumb = scaleImage(img.bitmap, 128);
  if (img.url) URL.revokeObjectURL(img.url);
  img.url = URL.createObjectURL(await thumb.convertToBlob());
  render();
}

function renderHeroes() {
  const filter = $("heroFilter").value.toLowerCase();
  const list = $("heroList");
  list.replaceChildren();
  const heroes = Object.entries(state.catalog).sort((a, b) => a[1].name.localeCompare(b[1].name));
  for (const [key, hero] of heroes) {
    if (filter && !hero.name.toLowerCase().includes(filter)) continue;
    const on = projectilesOf(key).filter((p) => state.config.get(p.path).on).length;
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = key === state.hero ? "active" : "";
    b.append(hero.name);
    if (on) { const s = document.createElement("span"); s.className = "badge"; s.textContent = on; b.append(s); }
    b.onclick = () => { state.hero = key; render(); };
    li.append(b);
    list.append(li);
  }
}

function renderProjectiles() {
  const list = $("projList");
  list.replaceChildren();
  if (!state.hero) return;
  $("heroName").textContent = "· " + state.catalog[state.hero].name;
  for (const p of projectilesOf(state.hero)) {
    const cfg = state.config.get(p.path);
    const li = document.createElement("li");
    li.className = cfg.on ? "on" : "";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = state.selected.has(p.path);
    cb.id = "cb-" + p.path;
    cb.onchange = () => { cb.checked ? state.selected.add(p.path) : state.selected.delete(p.path); renderSettings(); };
    const lab = document.createElement("label");
    lab.htmlFor = cb.id;
    lab.textContent = p.label;
    const sub = document.createElement("span"); sub.className = "sub"; sub.textContent = p.file;
    lab.append(sub);
    const st = document.createElement("span");
    st.className = "state";
    st.textContent = cfg.on ? `${QUALITY_STEPS[cfg.quality]}px · ${cfg.size}u` : "off";
    li.append(cb, lab, st);
    list.append(li);
  }
}

function renderImages() {
  const box = $("imageList");
  box.replaceChildren();
  const current = currentImage()?.id;
  for (const img of state.images) {
    const b = document.createElement("button");
    b.type = "button";
    b.title = img.name;
    b.className = img.id === current ? "active" : "";
    const el = document.createElement("img"); el.src = img.url; el.alt = img.name;
    b.append(el);
    b.onclick = () => { state.activeImage = img.id; applyToSelected({ imageId: img.id }); };
    box.append(b);
  }
}

function firstSelectedConfig() {
  const first = state.selected.values().next().value;
  return first ? state.config.get(first) : null;
}

function renderSettings() {
  const cfg = firstSelectedConfig() ?? DEFAULTS;
  const n = state.selected.size;
  $("selCount").textContent = n ? `· ${n} ticked` : "· tick projectiles to edit";
  for (const id of ["quality", "size", "enableSel", "disableSel"]) $(id).disabled = !n;
  $("quality").value = cfg.quality;
  $("qualityOut").textContent = `${QUALITY_STEPS[cfg.quality]}×${QUALITY_STEPS[cfg.quality]} px`;
  $("size").value = sliderFromSize(cfg.size);
  $("sizeOut").textContent = `${cfg.size} units`;
  renderImages();
  renderBackground();
  drawPreview(cfg);
}

function renderBackground() {
  const img = currentImage();
  if (!img) return;
  $("bgLabel").textContent = img.name;
  for (const b of document.querySelectorAll("#bgModes button")) b.className = b.dataset.mode === img.bg.mode ? "active" : "";
  $("tolField").hidden = img.bg.mode !== "solid";
  $("tol").value = img.bg.tol;
  $("tolOut").textContent = img.bg.tol;
}

function drawPreview(cfg) {
  const img = state.images.find((i) => i.id === cfg.imageId);
  const c = $("previewCanvas"), ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  if (!img) return;
  const q = QUALITY_STEPS[cfg.quality];
  const small = scaleImage(img.bitmap, q);
  // preview at true scale against a 160px-tall "hero" bar
  const px = Math.max(1, Math.min(160, (cfg.size * 2 / HERO_HEIGHT) * 160));
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, (c.width - px) / 2, c.height - px, px, px);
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

function applyToSelected(patch) {
  for (const p of state.selected) Object.assign(state.config.get(p), patch);
  render();
}

function renderSummary() {
  const on = [...state.config.values()].filter((c) => c.on);
  const pairs = new Set(on.map((c) => c.imageId + "@" + c.quality));
  let bytes = 0;
  for (const k of pairs) { const q = QUALITY_STEPS[+k.split("@")[1]]; bytes += q * q * 4 * 4 / 3; }
  $("summary").textContent = `${on.length} projectiles on · ${pairs.size} texture(s) · about ${(bytes / 1048576 + on.length * 0.002).toFixed(1)} MB`;
}

function render() { renderHeroes(); renderProjectiles(); renderSettings(); renderSummary(); }

async function init() {
  state.catalog = await (await fetch("data/catalog.json")).json();
  for (const hero of Object.keys(state.catalog))
    for (const p of projectilesOf(hero)) state.config.set(p.path, { ...DEFAULTS });
  state.hero = Object.entries(state.catalog).sort((a, b) => a[1].name.localeCompare(b[1].name))[0][0];
  await loadImage("freeman", "True...", await (await fetch("data/true.png")).blob(), { mode: "solid", tol: 40 });
  for (const b of document.querySelectorAll("#bgModes button"))
    b.onclick = () => { const img = currentImage(); img.bg.mode = b.dataset.mode; applyBackground(img); };
  let tolTimer;
  $("tol").oninput = (e) => {
    const img = currentImage(); img.bg.tol = +e.target.value; $("tolOut").textContent = img.bg.tol;
    clearTimeout(tolTimer); tolTimer = setTimeout(() => applyBackground(img), 150);
  };

  $("heroFilter").oninput = renderHeroes;
  $("selAllHero").onclick = () => { projectilesOf(state.hero).forEach((p) => state.selected.add(p.path)); render(); };
  $("selNone").onclick = () => { state.selected.clear(); render(); };
  $("quality").oninput = (e) => applyToSelected({ quality: +e.target.value });
  $("size").oninput = (e) => applyToSelected({ size: sizeFromSlider(+e.target.value) });
  $("allOn").onclick = () => { state.config.forEach((c) => (c.on = true)); render(); };
  $("allOff").onclick = () => { state.config.forEach((c) => (c.on = false)); render(); };
  $("enableSel").onclick = () => applyToSelected({ on: true });
  $("disableSel").onclick = () => applyToSelected({ on: false });
  $("upload").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 25 * 1048576) { $("status").textContent = "That image is over 25 MB, pick a smaller one."; return; }
    try {
      const id = "img" + state.images.length;
      await loadImage(id, f.name, f);
      state.activeImage = id;
      if (state.selected.size) applyToSelected({ imageId: id });
    } catch { $("status").textContent = "Couldn't read that image."; }
    e.target.value = "";
  };
  $("build").onclick = async () => {
    const btn = $("build");
    btn.disabled = true;
    try {
      const jobs = [...state.config].filter(([, c]) => c.on).map(([path, c]) => ({
        path, size: c.size, quality: QUALITY_STEPS[c.quality], image: state.images.find((i) => i.id === c.imageId),
      }));
      if (!jobs.length) throw new Error("No projectiles are turned on.");
      const vpk = await buildMod(jobs, rasterize, (msg) => ($("status").textContent = msg));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([vpk], { type: "application/octet-stream" }));
      a.download = "deadlock-image.vpk";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      $("status").textContent = `Built deadlock-image.vpk (${(vpk.length / 1048576).toFixed(1)} MB).`;
    } catch (err) {
      $("status").textContent = "Build failed: " + err.message;
      console.error(err);
    } finally { btn.disabled = false; }
  };
  render();
}

init();
