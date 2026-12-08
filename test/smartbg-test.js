import { removeBackgroundSmart } from '../src/smartbg.js';
// window.run(url) -> { ms, png (data URL) }; used by the headless Playwright check
window.run = async (url, log) => {
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  const t = performance.now();
  const out = await removeBackgroundSmart(bmp, log);
  const ms = Math.round(performance.now() - t);
  const c = document.createElement('canvas'); c.width = out.width; c.height = out.height;
  c.getContext('2d').drawImage(out, 0, 0);
  return { ms, w: out.width, h: out.height, png: c.toDataURL('image/png') };
};
window.ready = true;
