"""Build the GameBanana preset VPKs by driving the live TRUEjectiles page (same code path users get)."""
import sys, pathlib
from playwright.sync_api import sync_playwright
OUT = pathlib.Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
URL = "https://truejectiles.j5casey.win/"
PRESETS = {"normal": 24, "big": 60, "huge": 160}
with sync_playwright() as p:
    b = p.chromium.launch()
    for name, size in PRESETS.items():
        ctx = b.new_context(accept_downloads=True); pg = ctx.new_page()
        pg.on("dialog", lambda d: d.accept())
        pg.goto(URL, wait_until="domcontentloaded"); pg.wait_for_selector("#heroList li")
        pg.wait_for_timeout(1500)
        pg.eval_on_selector("#quality", "e=>{e.value=8;e.dispatchEvent(new Event('input',{bubbles:true}))}")
        # size slider is log scale 0..1000; set by searching for the value that shows the target
        for v in range(0, 1001):
            pg.eval_on_selector("#size", f"e=>{{e.value={v};e.dispatchEvent(new Event('input',{{bubbles:true}}))}}")
            txt = pg.inner_text("#sizeOut")
            import re; m = re.search(r"\d+", txt)
            if m and int(m.group()) >= size: break
        print(name, "size label:", pg.inner_text("#sizeOut"), "quality:", pg.inner_text("#qualityOut"))
        pg.click("#applyAll")
        with pg.expect_download(timeout=180000) as dl: pg.click("#build")
        dl.value.save_as(OUT / f"truejectiles_{name}.vpk")
        print(" ", pg.inner_text("#summary"))
        ctx.close()
    b.close()
