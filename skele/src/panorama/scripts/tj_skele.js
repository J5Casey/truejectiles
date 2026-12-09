"use strict";
// TRUEjectiles easter egg: every so often a skeleton runs across the screen.
// Click him (the cursor is free while the shop is open) to switch him off; while off he only shows up with the
// shop open, so he can be clicked back on. The choice is stored on the top UI panel, so it lasts until the game
// closes. Loaded by our copy of hud_screen_effects_low_health (a 9-line full-screen HUD layout).
(function () {
  const TEST = true;                          // test build: he comes by every few seconds
  const GAP_MIN = TEST ? 2 : 90;              // seconds, plus a random (exponential) extra on top
  const GAP_MEAN = TEST ? 5 : 360;
  const FRAME_TIME = 0.05, FRAMES = 14, COLS = 8, ROWS = 2;
  const W = 128, H = 256;                     // sprite cell, in UI pixels
  const SHEET = "s2r://panorama/images/tj/skele_sheet_png.vtex";

  let top = $.GetContextPanel();
  while (top.GetParent()) top = top.GetParent();
  if (top.FindChildTraverse("TjSkeleLayer")) return; // the HUD layout reloads; keep one runner

  const isOff = () => top.GetAttributeString("tj_skele", "on") === "off";

  const layer = $.CreatePanel("Panel", top, "TjSkeleLayer", { hittest: "false" });
  Object.assign(layer.style, { width: "100%", height: "100%", zIndex: "100" });
  $.CreatePanel("GlobalClassListener", layer, "", { classes: "gShopOpen" });   // lets us see if the shop is open

  const skele = $.CreatePanel("Panel", layer, "TjSkele", {});
  Object.assign(skele.style, {
    width: W + "px", height: H + "px", backgroundImage: `url("${SHEET}")`,
    backgroundSize: `${COLS * 100}% ${ROWS * 100}%`, backgroundRepeat: "no-repeat", visibility: "collapse",
  });
  const say = $.CreatePanel("Label", skele, "TjSkeleSay", { text: "" });
  Object.assign(say.style, {
    horizontalAlign: "center", y: "-34px", fontSize: "28px", fontWeight: "bold", color: "#ffffff",
    textShadow: "0px 0px 6px 4.0 #000000", visibility: "collapse",
  });
  skele.hittest = true;

  let running = false;
  skele.SetPanelEvent("onactivate", () => {
    const off = !isOff();
    top.SetAttributeString("tj_skele", off ? "off" : "on");
    say.text = off ? "skele off" : "skele on";
    say.style.visibility = "visible";
  });

  function run() {
    running = true;
    const sw = layer.actuallayoutwidth / (layer.actualuiscale_x || 1);
    const sh = layer.actuallayoutheight / (layer.actualuiscale_y || 1);
    const y = Math.round(sh * (0.45 + Math.random() * 0.3) - H);
    const speed = (sw + W * 2) / (2.2 + Math.random() * 1.2);      // crosses in 2.2 to 3.4 s
    let x = sw + 20, f = 0;
    say.style.visibility = "collapse";
    skele.style.visibility = "visible";
    const step = () => {
      x -= speed * FRAME_TIME;
      const c = f % COLS, r = Math.floor(f / COLS) % ROWS;
      skele.style.position = `${Math.round(x)}px ${y}px 0px`;
      skele.style.backgroundPosition = `${(c * 100) / (COLS - 1)}% ${(r * 100) / (ROWS - 1)}%`;
      f = (f + 1) % FRAMES;
      if (x > -W - 20) $.Schedule(FRAME_TIME, step);
      else { skele.style.visibility = "collapse"; running = false; later(); }
    };
    step();
  }

  function later() {
    const gap = GAP_MIN - Math.log(1 - Math.random()) * GAP_MEAN;   // random, not a fixed timer
    $.Schedule(gap, () => {
      if (!top.IsValid() || !layer.IsValid()) return;
      if (running) return;
      if (isOff() && !layer.BHasClass("gShopOpen")) { later(); return; }  // off: only appear in the shop
      run();
    });
  }
  later();
})();
