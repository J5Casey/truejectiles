// Optional AI background removal, 100% client-side (images never leave the browser).
//
// Model:   ISNet "general use" (DIS, Xuebin Qin et al.), dynamic int8 ONNX, ~46 MB.
//          Weights/architecture Apache-2.0 (github.com/xuebinqin/DIS); ONNX export via rembg (MIT);
//          int8 build from huggingface.co/Ko033/isnet-general-use-onnx (Apache-2.0).
// Runtime: onnxruntime-web 1.22.0 WASM build, MIT (Microsoft). Vendored in truejectiles/vendor/ort/.
//          See truejectiles/vendor/LICENSES.md.
//
// CSP additions needed (everything else is 'self'):
//   script-src 'self' 'wasm-unsafe-eval'
// (WebAssembly.instantiate is blocked without it.) Workers load from 'self' so no worker-src
// change is needed. Multi-threading is only used when the page is cross-origin isolated
// (COOP/COEP headers); otherwise it runs single-threaded, which also works.
//
// API: removeBackgroundSmart(imageBitmap, onProgress?) -> Promise<ImageBitmap> (same size, alpha = mask)

const VENDOR = new URL('../vendor/', import.meta.url);
const MODEL_URL = new URL('isnet-general-use-q8.onnx', VENDOR).href;
const SIZE = 1024; // model input side

let sessionP = null;
let ortRef = null;

function mkCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
const ctx2d = (c, opts) => c.getContext('2d', opts);

async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`model download failed: ${res.status}`);
  const total = +res.headers.get('content-length') || 0;
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) onProgress?.(`Downloading AI model: ${Math.round((got / total) * 100)}%`);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

function getSession(onProgress) {
  if (!sessionP) {
    sessionP = (async () => {
      onProgress?.('Loading AI runtime...');
      const ort = await import(new URL('ort/ort.wasm.min.mjs', VENDOR).href);
      ort.env.wasm.wasmPaths = new URL('ort/', VENDOR).href;
      ort.env.wasm.proxy = false;
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
      const bytes = await fetchWithProgress(MODEL_URL, onProgress);
      onProgress?.('Starting AI model...');
      const s = await ort.InferenceSession.create(bytes, {
        executionProviders: ['wasm'], // int8 ConvInteger ops are CPU/WASM only
        graphOptimizationLevel: 'all',
      });
      ortRef = ort;
      return s;
    })().catch((e) => { sessionP = null; throw e; });
  }
  return sessionP;
}

export async function removeBackgroundSmart(bitmap, onProgress) {
  const W = bitmap.width, H = bitmap.height;
  const session = await getSession(onProgress);
  const ort = ortRef;

  onProgress?.('Preparing image...');
  const small = mkCanvas(SIZE, SIZE);
  const sctx = ctx2d(small, { willReadFrequently: true });
  // flatten transparency onto white so the model sees a normal picture
  sctx.fillStyle = '#fff';
  sctx.fillRect(0, 0, SIZE, SIZE);
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(bitmap, 0, 0, SIZE, SIZE);
  const px = sctx.getImageData(0, 0, SIZE, SIZE).data;
  const n = SIZE * SIZE;
  const input = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    input[i] = px[i * 4] / 255 - 0.5;
    input[n + i] = px[i * 4 + 1] / 255 - 0.5;
    input[2 * n + i] = px[i * 4 + 2] / 255 - 0.5;
  }

  onProgress?.('Detecting subject (this can take a few seconds)...');
  await new Promise((r) => setTimeout(r, 0)); // let the UI paint
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });
  const prob = out[session.outputNames[0]].data;

  // min-max normalise (as rembg does), then soft contrast curve to firm up the interior
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < n; i++) { const v = prob[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
  const rng = mx - mn || 1;
  const mimg = new ImageData(SIZE, SIZE);
  for (let i = 0; i < n; i++) {
    let a = (prob[i] - mn) / rng;
    a = a * a * (3 - 2 * a); // smoothstep: crisper edges, still soft
    const v = Math.round(a * 255);
    mimg.data[i * 4] = mimg.data[i * 4 + 1] = mimg.data[i * 4 + 2] = v;
    mimg.data[i * 4 + 3] = 255;
  }
  const mcan = mkCanvas(SIZE, SIZE);
  ctx2d(mcan).putImageData(mimg, 0, 0);

  onProgress?.('Applying mask...');
  // bilinear upscale of the mask to the original size gives smooth edges
  const big = mkCanvas(W, H);
  const bctx = ctx2d(big, { willReadFrequently: true });
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(mcan, 0, 0, W, H);
  const mask = bctx.getImageData(0, 0, W, H).data;

  bctx.clearRect(0, 0, W, H);
  bctx.drawImage(bitmap, 0, 0);
  const img = bctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < W * H; i++) d[i * 4 + 3] = Math.round((d[i * 4 + 3] * mask[i * 4]) / 255);
  bctx.putImageData(img, 0, 0);
  return createImageBitmap(big);
}
