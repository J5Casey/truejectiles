"use strict";
// TRUEjectiles easter egg: every so often a skeleton runs across the screen, nearly full height.
// The on/off switch is a little skeleton in a corner of the shop (the cursor is only free there); it dims while
// he's off. Clicks cycle on -> "skele off" -> "skele fast" (every few seconds) -> "skele on". The choice is stored on the top UI panel, so it
// lasts until the game closes. Loaded by our copy of hud_screen_effects_low_health (a 9-line full-screen layout).
(function () {
 const TEST = false;   // true: he comes by every few seconds and errors show on screen
 try {
  const GAP_MIN = TEST ? 2 : 300;             // seconds: a random gap between GAP_MIN and GAP_MAX
  const GAP_MAX = TEST ? 8 : 600;
  const FAST_MIN = 2, FAST_MAX = 6;           // seconds between runs in fast mode
  const FRAME_TIME = 0.016, FRAMES = 14, COLS = 8, ROWS = 2;
  const SHEET = "s2r://panorama/images/tj/skele_sheet_png.vtex";
  const SWITCH_W = 40, SWITCH_H = 80;         // the shop switch, in UI pixels

  let top = $.GetContextPanel();
  while (top.GetParent()) top = top.GetParent();
  // The HUD (and this script's timers) is rebuilt every match, but a layer on the top panel would outlive it:
  // replace any layer left by a previous HUD instead of trusting it. The on/off choice is an attribute on top.
  // (a panel's id is read-only, so each layer gets a fresh id and old ones are found by prefix)
  for (const c of top.Children()) if (c && c.IsValid() && String(c.id).startsWith("TjSkeleLayer")) c.DeleteAsync(0);

  const mode = () => top.GetAttributeString("tj_skele", "on");   // "on", "off" or "fast"
  const isOff = () => mode() === "off";
  const NEXT = { on: "off", off: "fast", fast: "on" };
  const frame = (p, f) => {
    const c = f % COLS, r = Math.floor(f / COLS) % ROWS;
    p.style.backgroundPosition = `${(c * 100) / (COLS - 1)}% ${(r * 100) / (ROWS - 1)}%`;
  };
  const sprite = (parent, id) => {
    const p = $.CreatePanel("Panel", parent, id, { hittest: "false" });
    Object.assign(p.style, { backgroundImage: `url("${SHEET}")`, backgroundSize: `${COLS * 100}% ${ROWS * 100}%`, backgroundRepeat: "no-repeat" });
    frame(p, 0);
    return p;
  };

  const layer = $.CreatePanel("Panel", top, "TjSkeleLayer" + Date.now(), { hittest: "false" });
  Object.assign(layer.style, { width: "100%", height: "100%", zIndex: "100" });
  $.CreatePanel("GlobalClassListener", layer, "", { classes: "gShopOpen" });   // lets us see if the shop is open

  // the runner
  const skele = sprite(layer, "TjSkele");
  skele.style.visibility = "collapse";

  // the shop switch: bottom-left corner
  const sw = sprite(layer, "TjSkeleSwitch");
  Object.assign(sw.style, { width: SWITCH_W + "px", height: SWITCH_H + "px", horizontalAlign: "left", verticalAlign: "bottom",
    margin: "0px 0px 12px 12px", visibility: "collapse" });
  sw.hittest = true;
  const say = $.CreatePanel("Label", layer, "TjSkeleSay", { text: "" });
  Object.assign(say.style, { horizontalAlign: "left", verticalAlign: "bottom", margin: `0px 0px ${SWITCH_H + 18}px 12px`,
    fontSize: "22px", fontWeight: "bold", color: "#ffffff", textShadow: "0px 0px 4px 3.0 #000000", visibility: "collapse" });
  let sayToken = 0;
  sw.SetPanelEvent("onactivate", () => {
    const m = NEXT[mode()] || "on", off = m === "off";
    top.SetAttributeString("tj_skele", m);
    say.text = "skele " + m;
    say.style.visibility = "visible";
    const t = ++sayToken;
    $.Schedule(1.5, () => { if (say.IsValid() && t === sayToken) say.style.visibility = "collapse"; });
    sw.style.opacity = off ? "0.35" : "1.0";
    if (!off) { if (running) return; run(); }   // switched to fast or back on: he runs across right away,
                                                 // and the next gap follows the new mode
  });
  sw.style.opacity = isOff() ? "0.35" : "1.0";
  (function watchShop() {   // show the switch only while the shop is open
    if (!layer.IsValid()) return;
    const open = layer.BHasClass("gShopOpen");
    sw.style.visibility = open ? "visible" : "collapse";
    if (!open) say.style.visibility = "collapse";
    $.Schedule(0.25, watchShop);
  })();

  let running = false;
  function run() {
    running = true;
    const scrW = layer.actuallayoutwidth / (layer.actualuiscale_x || 1);
    const scrH = layer.actuallayoutheight / (layer.actualuiscale_y || 1);
    const H = Math.round(scrH * (0.85 + Math.random() * 0.1)), W = Math.round(H / 2);   // nearly full height
    const y = scrH - H;
    const speed = (scrW + W * 2) / (0.3 + Math.random() * 0.15);   // crosses in 0.3 to 0.45 s: barely there
    let x = scrW + 20, f = 0;
    Object.assign(skele.style, { width: W + "px", height: H + "px", visibility: "visible" });
    const step = () => {
      if (!skele.IsValid()) return;
      x -= speed * FRAME_TIME;
      skele.style.position = `${Math.round(x)}px ${y}px 0px`;
      frame(skele, f); f = (f + 1) % FRAMES;
      if (x > -W - 20) $.Schedule(FRAME_TIME, step);
      else { skele.style.visibility = "collapse"; running = false; later(); }
    };
    step();
  }

  let timer = 0;   // only the newest scheduled appearance counts, so an extra run never doubles the timers
  function later() {
    const gap = mode() === "fast" ? FAST_MIN + Math.random() * (FAST_MAX - FAST_MIN)   // fast: every few seconds
      : GAP_MIN + Math.random() * (GAP_MAX - GAP_MIN);   // every 5 to 10 minutes, never on a beat
    const t = ++timer;
    $.Schedule(gap, () => {
      if (t !== timer || !top.IsValid() || !layer.IsValid() || running) return;
      if (isOff()) { later(); return; }
      run();
    });
  }
  later();
 } catch (err) {
  $.Msg("tj_skele: " + err);
  if (TEST) {
   let t = $.GetContextPanel(); while (t.GetParent()) t = t.GetParent();
   const l = $.CreatePanel("Label", t, "TjSkeleError" + Date.now(), { text: "skele error: " + err + " " + (err && err.stack || "") });
   Object.assign(l.style, { color: "#ff3030", fontSize: "20px", margin: "40px", zIndex: "200" });
  }
 }
})();
