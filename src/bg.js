// "Remove solid background": flood fill from the image border through pixels close to the dominant border colour.
// Pure pixel math, runs on an OffscreenCanvas, no network.

export function removeSolidBackground(bitmap, tolerance = 40) {
  const w = bitmap.width, h = bitmap.height;
  const c = new OffscreenCanvas(w, h), ctx = c.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  const img = ctx.getImageData(0, 0, w, h), px = img.data;

  // dominant border colour: mode of 4-bit-quantised border pixels, then the mean of that bin
  const bins = new Map();
  const border = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  for (const i of border) {
    const o = i * 4;
    if (px[o + 3] < 128) continue; // already transparent
    const k = ((px[o] >> 4) << 8) | ((px[o + 1] >> 4) << 4) | (px[o + 2] >> 4);
    const b = bins.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
    b.n++; b.r += px[o]; b.g += px[o + 1]; b.b += px[o + 2];
    bins.set(k, b);
  }
  if (!bins.size) return createImageBitmap(c);
  const best = [...bins.values()].reduce((a, b) => (b.n > a.n ? b : a));
  const br = best.r / best.n, bgc = best.g / best.n, bb = best.b / best.n;
  const dist = (i) => {
    const o = i * 4;
    return Math.max(Math.abs(px[o] - br), Math.abs(px[o + 1] - bgc), Math.abs(px[o + 2] - bb));
  };

  // BFS through near-background pixels connected to the border
  const bg = new Uint8Array(w * h), queue = new Int32Array(w * h);
  let head = 0, tail = 0;
  for (const i of border) if (!bg[i] && dist(i) <= tolerance) { bg[i] = 1; queue[tail++] = i; }
  while (head < tail) {
    const i = queue[head++], x = i % w;
    const n = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
    for (const j of n) {
      if (j < 0 || j >= w * h || bg[j]) continue;
      if (dist(j) <= tolerance) { bg[j] = 1; queue[tail++] = j; }
    }
  }

  // clear background; soften the 1px rim next to it based on how close it is to the bg colour
  for (let i = 0; i < w * h; i++) {
    if (bg[i]) { px[i * 4 + 3] = 0; continue; }
    const x = i % w;
    const touches = (x > 0 && bg[i - 1]) || (x < w - 1 && bg[i + 1]) || (i >= w && bg[i - w]) || (i + w < w * h && bg[i + w]);
    if (touches) px[i * 4 + 3] = Math.round(px[i * 4 + 3] * Math.min(1, dist(i) / (tolerance * 2 + 1)));
  }
  ctx.putImageData(img, 0, 0);
  return createImageBitmap(c);
}

// Cap working resolution: projectiles never need more than 2048px.
export async function capSize(bitmap, max = 2048) {
  const s = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  if (s === 1) return bitmap;
  return createImageBitmap(bitmap, { resizeWidth: Math.round(bitmap.width * s), resizeHeight: Math.round(bitmap.height * s), resizeQuality: "high" });
}
