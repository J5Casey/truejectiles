// Animated images (GIF, animated WebP/PNG) → frames, using the browser's own decoder
// (WebCodecs ImageDecoder). Returns null for still images, or where the browser can't
// decode animation, so the caller falls back to a still image.

export const MAX_FRAMES = 64;
const ATLAS_MAX = 2048;

// [{image: ImageBitmap, delay: ms}] or null
export async function decodeFrames(blob) {
  if (typeof ImageDecoder === "undefined" || !/^image\/(gif|webp|png|apng)$/.test(blob.type)) return null;
  if (!(await ImageDecoder.isTypeSupported(blob.type).catch(() => false))) return null;
  const dec = new ImageDecoder({ data: await blob.arrayBuffer(), type: blob.type });
  try {
    await dec.tracks.ready;
    const track = dec.tracks.selectedTrack;
    if (!track?.animated) return null;
    await dec.completed;
    const n = track.frameCount;
    if (n < 2) return null;
    // keep at most MAX_FRAMES, evenly spread; a kept frame lasts until the next kept one
    const m = Math.min(n, MAX_FRAMES), keep = new Set(Array.from({ length: m }, (_, k) => Math.floor((k * n) / m)));
    const frames = [];
    for (let i = 0; i < n; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      // browsers show GIF delays of 10 ms or less as 100 ms
      const ms = (image.duration ?? 0) / 1000;
      const delay = ms > 10 ? ms : 100;
      if (keep.has(i)) frames.push({ image: await createImageBitmap(image), delay });
      else frames[frames.length - 1].delay += delay;
      image.close();
    }
    return frames;
  } finally { dec.close(); }
}

// Grid for n frames of q×q: power-of-two sides (the texture writer needs them), at most
// ATLAS_MAX, shrinking frames to fit.
export function atlasLayout(n, q) {
  const pow2 = (v) => 2 ** Math.ceil(Math.log2(Math.max(1, v)));
  const cols = pow2(Math.ceil(Math.sqrt(n))), rows = pow2(Math.ceil(n / cols));
  let fq = q;
  while (fq > 1 && (cols * fq > ATLAS_MAX || rows * fq > ATLAS_MAX)) fq /= 2;
  return { cols, rows, fq, width: cols * fq, height: rows * fq };
}
